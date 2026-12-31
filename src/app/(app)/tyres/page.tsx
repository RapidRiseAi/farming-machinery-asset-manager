import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { AddTyresDialog } from "@/components/tyres/tyre-forms";
import { TyreRow, VehicleTyres } from "@/components/tyres/vehicle-tyres";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { FilteredEmpty, GetStarted } from "@/components/ui/empty-state";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState, hrefWithParams, type FilterGroup } from "@/components/ui/filter-state";
import { Flash } from "@/components/ui/flash";
import { PlusIcon } from "@/components/ui/icons";
import { RowList } from "@/components/ui/link-row";
import { Pager } from "@/components/ui/pager";
import { Stat, StatGrid } from "@/components/ui/stat";
import { currentFarmId, requireProfileHere } from "@/lib/auth";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { errorMessage } from "@/lib/errors";
import { num } from "@/lib/format";
import { t } from "@/lib/i18n";
import { statusLabel } from "@/lib/machine-options";
import { rands } from "@/lib/money";
import { pageNumber } from "@/lib/paging";
import { createClient } from "@/lib/supabase/server";
import { readTyres, tyreVehicles, vehicleGone } from "@/lib/tyre-read";
import { tyreSaved, tyreTitle } from "@/lib/tyre-words";
import { groupByMachine, statusLook, TYRE_SHOWS, tyreShown, tyreSize, tyreTotals, type TyreLifeRow, type TyreShow } from "@/lib/tyres";

export const dynamic = "force-dynamic";

/** Vehicles on one page of the list. */
const VEHICLES = 20;

const SHOW_KEY: Record<TyreShow, string> = {
  replace: "tyres.statReplace", watch: "tyres.treadWatch", unknown: "tyres.statUnchecked", on: "tyres.showOn", off: "tyres.storeTitle", scrapped: "tyres.statusScrapped",
};

/**
 * Every tyre, vehicle by vehicle, in the order somebody walks round it (30 Dec 2026, open request 48).
 *
 * == What is left, not what is worn ==========================================
 * The bar stands for the tread that is LEFT, and a tyre that is fine gets no badge: the two that need somebody stand out
 * of a list of forty. One nobody has measured is not fine, and says so.
 *
 * == Every tyre opens ========================================================
 * Where it has been, every measurement of it and what it cost were kept and shown on no screen. A row now opens the
 * tyre's own page; what is done to a whole vehicle at once (check them, swap them) is on its card.
 *
 * == Not the whole history at once ===========================================
 * A scrapped tyre is asked for (it stood here for good, and as "replace now"); one on a sold vehicle is found by searching.
 */
export default async function TyresPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; q?: string; show?: string; page?: string }> }) {
  const profile = await requireProfileHere();
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = await currentFarmId(profile);
  const canManage = ["owner", "manager", "mechanic"].includes(profile.role);

  const supabase = await createClient();
  const [data, seesCosts] = await Promise.all([
    farmId ? readTyres(supabase, farmId, { all: canManage }) : { rows: [], machines: [] },
    canViewFarmCosts(supabase, farmId),
  ]);
  const machineById = new Map(data.machines.map((m) => [m.id, m]));
  const machineOf = (r: TyreLifeRow) => (r.machine_id ? machineById.get(r.machine_id) : undefined);

  const show = TYRE_SHOWS.find((s) => s === sp.show);
  const q = (sp.q ?? "").trim();
  const said = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // "265 65r17" finds 265/65R17: how a size is written differs from one invoice to the next.
  const words = said(q).split(" ").filter(Boolean);
  const matches = (r: TyreLifeRow) => {
    const all = said([r.brand, r.pattern, r.size, r.serial_no, r.machine_name].filter(Boolean).join(" "));
    return words.every((w) => all.includes(w));
  };
  const here = data.rows.filter((r) => machineOf(r)?.status !== "sold");
  // One on a vehicle that is out of use still hangs there, and is no job.
  const working = here.filter((r) => !vehicleGone(machineOf(r)));
  const totals = tyreTotals(working);
  const inShow = (r: TyreLifeRow, s: TyreShow | undefined) => tyreShown(r, s) && (!s || !["replace", "watch", "unknown"].includes(s) || !vehicleGone(machineOf(r)));
  const rows = (words.length > 0 ? data.rows : here).filter((r) => inShow(r, show) && matches(r));

  const onVehicle = new Map(groupByMachine(data.rows).machines.map((m) => [m.id, m.tyres]));
  const { machines: grouped, unfitted } = groupByMachine(rows);
  // Vehicles out of use come last.
  const byVehicle = [...grouped].sort((a, b) => Number(vehicleGone(machineById.get(a.id))) - Number(vehicleGone(machineById.get(b.id))));
  const page = Math.min(pageNumber(sp.page), Math.max(1, Math.ceil(byVehicle.length / VEHICLES)));
  const vehiclesHere = byVehicle.slice((page - 1) * VEHICLES, page * VEHICLES);
  const more = byVehicle.length > page * VEHICLES;

  const count = (s: TyreShow) => here.filter((r) => inShow(r, s)).length;
  const groups: FilterGroup[] = [{
    paramName: "show", label: t("tyres.show", locale), current: show,
    options: [{ value: "", label: t("filters.all", locale) }, ...TYRE_SHOWS.map((s) => ({ value: s, label: t(SHOW_KEY[s], locale), count: count(s) }))],
  }];
  const search = new URLSearchParams({ ...(q ? { q } : {}), ...(show ? { show } : {}) }).toString();
  const filtered = filterState("/tyres", search, groups, { searchParam: "q", pageParam: "page" });

  const addTyres = canManage && farmId ? (
    <AddTyresDialog {...tyreVehicles(data, locale)} seesCosts={seesCosts} locale={locale} from="/tyres" triggerIcon={<PlusIcon />} />
  ) : undefined;
  const empty = <GetStarted title={t("tyres.emptyTitle", locale)} hint={t("tyres.emptyBody", locale)} action={addTyres} />;

  return (
    <PageContainer>
      <PageHeader title={t("tyres.title", locale)} lead={t("tyres.lead", locale)} infoKey="tyres" locale={locale} actions={data.rows.length > 0 ? addTyres : undefined} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={tyreSaved(sp.saved, locale)} />

      {data.rows.length === 0 ? empty : (
        <>
          <StatGrid columns={seesCosts ? 4 : 3}>
            <Stat label={t("tyres.statFitted", locale)} value={num(totals.fitted)} />
            <Stat label={t("tyres.statReplace", locale)} value={num(totals.replace)} tone={totals.replace > 0 ? "overdue" : "default"} href={totals.replace > 0 ? "/tyres?show=replace" : undefined} />
            <Stat label={t("tyres.statUnchecked", locale)} value={num(totals.unknown)} tone={totals.unknown > 0 ? "due" : "default"} href={totals.unknown > 0 ? "/tyres?show=unknown" : undefined} />
            {seesCosts ? <Stat label={t("tyres.statSpend", locale)} value={rands(tyreTotals(data.rows).spendCents)} /> : null}
          </StatGrid>
          <FilterBar
            path="/tyres" search={search} groups={groups} filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clear", locale)}
            searchField={{ label: t("tyres.searchLabel", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("tyres.searchHint", locale) }}
          />
          {rows.length === 0 ? (
            <FilteredEmpty
              filtered={filtered.active} clearHref={filtered.clearHref} title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)}
              clearLabel={t("empty.clearFilters", locale)}
            >
              {empty}
            </FilteredEmpty>
          ) : null}
          {vehiclesHere.map((m) => {
            const machine = machineById.get(m.id);
            return (
              <VehicleTyres
                key={m.id} data-span="half" name={m.name} machine={machine} tyres={onVehicle.get(m.id) ?? m.tyres} shown={m.tyres} canManage={canManage} locale={locale} from="/tyres"
                badge={machine && vehicleGone(machine) ? <Badge tone="neutral">{statusLabel(machine.status, locale)}</Badge> : undefined}
              />
            );
          })}
          {unfitted.length > 0 && !more ? (
            <Card flush>
              <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader><CardTitle>{t("tyres.storeTitle", locale)}</CardTitle></CardHeader></div>
              <RowList bare className="border-t border-edge-soft">
                {unfitted.map((r) => (
                  <TyreRow
                    key={r.tyre_id} row={r} title={tyreTitle(r, locale)} named={[tyreSize(r), r.serial_no].filter(Boolean).join(" · ")} locale={locale}
                    badges={<Badge tone={statusLook(r.status).tone}>{t(statusLook(r.status).labelKey, locale)}</Badge>}
                  />
                ))}
              </RowList>
            </Card>
          ) : null}
          <Pager
            page={page} hasOlder={more} href={(n) => hrefWithParams("/tyres", search, { page: n > 1 ? String(n) : "" })}
            label={t("ui.pages", locale)} newerLabel={t("ui.pageBefore", locale)} olderLabel={t("ui.pageNext", locale)}
          />
        </>
      )}
    </PageContainer>
  );
}
