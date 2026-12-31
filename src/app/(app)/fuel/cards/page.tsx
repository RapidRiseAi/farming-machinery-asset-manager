import { checkEntitlement, requireRole } from "@/lib/auth";
import { isMonth, shiftMonth } from "@/lib/days";
import { errorMessage } from "@/lib/errors";
import { countLabel, dateTime, localDay, monthLabel, num, shortDate, todayLocal, minutesText } from "@/lib/format";
import { fill } from "@/lib/fill";
import { fillKey, flagReasons, groupUnknown } from "@/lib/fuel-cards";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { SHEET_ACCEPT } from "@/lib/sheet-chosen";
import { PeriodChips } from "@/components/books/period-chips";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DialogRow } from "@/components/ui/dialog-row";
import { EmptyState } from "@/components/ui/empty-state";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { FileInput } from "@/components/ui/file-input";
import { Flash } from "@/components/ui/flash";
import { FuelIcon } from "@/components/ui/icons";
import { ListHeading, RowBody, RowList, ROW_LINE, ROW_SURFACE } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { ShowMore } from "@/components/ui/show-more";
import { Stat, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit-button";
import { assignFill, importStatement, markFillChecked } from "./actions";

/**
 * Fuel card statements, checked against the fleet. Owners and managers only.
 *
 * What still needs a person comes first, whatever month it is of: a registration nobody knows is ONE question however many
 * fills are on it, and its answer is remembered for the next statement. Below it, one month at a time, every other fill.
 */
export const dynamic = "force-dynamic";

type Fill = {
  id: string;
  occurred_at: string;
  card_ref: string;
  vehicle_ref: string | null;
  machine_id: string | null;
  driver_ref: string | null;
  merchant: string | null;
  litres: number;
  amount_cents: number;
  odometer: number | null;
  flags: string[];
  checked_at: string | null;
};
type Vehicle = {
  id: string; name: string; reg_no: string | null; status: string; profile: string | null;
  fuel_tank_litres: number | null; meter_type: string; current_reading: number | null; current_reading_date: string | null;
};
/** How far back a fill is held against the ones before it, as on the way in (actions.ts). */
const LOOK_BACK_DAYS = 60;
type PastRow = { machine_id: string; occurred_at: string; odometer: number | null; flags: string[] };
const FILL = "id, occurred_at, card_ref, vehicle_ref, machine_id, driver_ref, merchant, litres, amount_cents, odometer, flags, checked_at";

/** The first moment of a month, South African time. */
const starts = (month: string) => new Date(`${month}-01T00:00:00+02:00`).toISOString();

export default async function FuelCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; added?: string; skipped?: string; matched?: string; saved?: string; month?: string }>;
}) {
  const profile = await requireRole(["owner", "manager"]);
  const sp = await searchParams;
  const locale = profile.lang;
  const farmId = profile.farm_id ?? "";
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  const gate = await checkEntitlement("fuel");
  if (!gate.allowed) {
    return (
      <PageContainer>
        <PageHeader title={t("fuelCards.title", locale)} />
        <UpgradeNotice feature="fuel" requiredPlan={gate.requiredPlan} currentPlan={gate.plan} locale={locale} canUpgrade={profile.role === "owner"} />
      </PageContainer>
    );
  }

  const supabase = await createClient();
  const edge = (ascending: boolean) => supabase.from("fuel_card_transactions").select("occurred_at").eq("farm_id", farmId).order("occurred_at", { ascending }).limit(1);
  const results = await Promise.all([
    edge(false),
    edge(true),
    readAll<Fill>(() => supabase.from("fuel_card_transactions").select(FILL).eq("farm_id", farmId).neq("flags", "{}").is("checked_at", null).order("occurred_at", { ascending: false })),
    readAll<Vehicle>(() => supabase.from("machines").select("id, name, reg_no, status, profile, fuel_tank_litres, meter_type, current_reading, current_reading_date").eq("farm_id", farmId).is("deleted_at", null).order("name")),
  ]);
  mustAll(results, "fuel-cards:page");
  const newest = (results[0].data as { occurred_at: string }[] | null)?.[0]?.occurred_at;
  const oldest = (results[1].data as { occurred_at: string }[] | null)?.[0]?.occurred_at;
  const toCheck = results[2].data ?? [];
  const vehicles = results[3].data ?? [];

  // The months there are fills in, newest first, and the one shown.
  const months: string[] = [];
  if (newest && oldest) for (let m = localDay(newest).slice(0, 7); m >= localDay(oldest).slice(0, 7); m = shiftMonth(m, -1)) months.push(m);
  const month = isMonth(sp.month) && months.includes(sp.month) ? sp.month : (months[0] ?? todayLocal().slice(0, 7));
  const inMonth = months.length > 0
    ? must(
        await readAll<Fill>(() => supabase.from("fuel_card_transactions").select(FILL).eq("farm_id", farmId)
          .gte("occurred_at", starts(month)).lt("occurred_at", starts(shiftMonth(month, 1))).order("occurred_at", { ascending: false })),
        "fuel-cards:month",
      ) ?? []
    : [];
  const waiting = new Set(toCheck.map((f) => f.id));
  const others = inMonth.filter((f) => !waiting.has(f.id));
  // Why each flagged one was flagged: the tank, the fill before it, the last odometer that made sense.
  const flagged = [...toCheck, ...others].filter((f) => f.machine_id && f.flags.length > 0);
  const since = flagged.map((f) => f.occurred_at).sort()[0];
  const beforeThem = since
    ? (soft(
        await readAll<PastRow>(() => supabase.from("fuel_card_transactions").select("id, machine_id, occurred_at, odometer, flags").eq("farm_id", farmId)
          .gte("occurred_at", new Date(Date.parse(since) - LOOK_BACK_DAYS * 24 * 60 * 60 * 1000).toISOString()).not("machine_id", "is", null)),
        "fuel-cards:before",
      ) ?? []).map((p) => ({ machineId: p.machine_id, occurredAt: p.occurred_at, odometer: p.odometer == null ? null : Number(p.odometer), flags: p.flags }))
    : [];
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const names = await addVehiclesOnRecord(farmId, new Map(vehicles.map((v) => [v.id, v.name])), [...toCheck, ...others].flatMap((f) => f.machine_id ?? []));

  const L = t("fuel.litresShort", locale);
  const litres = (n: number) => `${num(n)} ${L}`;
  const sum = (list: Fill[], of: (f: Fill) => number) => list.reduce((total, f) => total + Number(of(f)), 0);
  /** What the statement calls it, for a fill nobody has said the vehicle of. */
  const calledOn = (f: Fill) => f.vehicle_ref || (f.card_ref ? t("fuelCards.cardNo", locale).replace("{n}", () => f.card_ref) : t("fuelCards.noRef", locale));
  const vehicle = (f: Fill) => (f.machine_id ? names.get(f.machine_id) : null) ?? calledOn(f);
  const facts = (f: Fill) => [shortDate(f.occurred_at, locale), litres(Number(f.litres)), f.merchant].filter(Boolean).join(" · ");

  const spent = sum(inMonth, (f) => f.amount_cents), filled = sum(inMonth, (f) => f.litres);
  const unknown = groupUnknown(toCheck.filter((f) => !f.machine_id));
  const odd = toCheck.filter((f) => f.machine_id);

  // One list of vehicles, used by every pop-up on the page: React sends it to the phone once.
  const vehicleOptions = vehicles
    .filter((v) => v.profile !== "equipment")
    .sort((a, b) => Number(["retired", "sold"].includes(a.status)) - Number(["retired", "sold"].includes(b.status)))
    .map((v) => <option key={v.id} value={v.id}>{v.reg_no ? `${v.name} (${v.reg_no})` : v.name}</option>);

  /** The form that says which vehicle it was, for one fill or for every one the statement calls the same. */
  const vehicleForm = (f: Fill, details: React.ReactNode, all: number) => {
    const current = f.machine_id && vehicles.some((v) => v.id === f.machine_id) ? f.machine_id : "";
    const same = fillKey({ vehicleRef: f.vehicle_ref, cardRef: f.card_ref }) !== "";
    return (
      <form action={assignFill}>
        <input type="hidden" name="id" value={f.id} />
        <input type="hidden" name="month" value={month} />
        {all > 0 ? <input type="hidden" name="same" value="1" /> : null}
        {details}
        <div className="mt-4">
          <DialogFields columns={1}>
            <Field label={t("fuel.machine", locale)} htmlFor={`fc_v_${f.id}`} required hint={all > 0 && same ? t("fuelCards.chooseHint", locale) : undefined}>
              <Select id={`fc_v_${f.id}`} name="machine_id" required defaultValue={current}>
                <option value="" disabled>{t("fuel.selectMachine", locale)}</option>
                {vehicleOptions}
              </Select>
            </Field>
            {all === 0 && same ? (
              <Checkbox name="same" value="1" defaultChecked={!f.machine_id} label={t(f.vehicle_ref ? "fuelCards.sameReg" : "fuelCards.sameCard", locale)} />
            ) : null}
          </DialogFields>
        </div>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton>{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    );
  };

  /** Everything the statement says about one fill. */
  const fillFacts = (f: Fill) => (
    <FactList>
      <Fact label={t("fuel.litres", locale)} value={litres(Number(f.litres))}
        hint={Number(f.litres) > 0 ? t("fuelCards.aLitre", locale).replace("{price}", rands(Math.round(Number(f.amount_cents) / Number(f.litres)))) : undefined} />
      <Fact label={t("fuelCards.amount", locale)} value={rands(Number(f.amount_cents))} />
      {f.merchant ? <Fact label={t("fuelCards.garage", locale)} value={f.merchant} /> : null}
      {f.driver_ref ? <Fact label={t("fuel.driver", locale)} value={f.driver_ref} /> : null}
      {f.odometer != null ? <Fact label={t("fuelCards.odometer", locale)} value={`${num(Number(f.odometer))} km`} /> : null}
      {f.vehicle_ref ? <Fact label={t("fuelCards.reg", locale)} value={f.vehicle_ref} /> : null}
      {f.card_ref ? <Fact label={t("fuelCards.card", locale)} value={f.card_ref} /> : null}
    </FactList>
  );

  const why = (f: Fill): string[] => {
    const v = f.machine_id && f.flags.length > 0 ? vehicleById.get(f.machine_id) : undefined;
    if (!v) return [];
    const known = { id: v.id, regKey: "", tankLitres: v.fuel_tank_litres, ...(v.meter_type === "km" ? { km: v.current_reading, kmDay: v.current_reading_date } : {}) };
    return flagReasons({ occurredAt: f.occurred_at, odometer: f.odometer == null ? null : Number(f.odometer), flags: f.flags, litres: Number(f.litres) }, known, beforeThem).map((r) => fill(
      t(`fuelCards.why.${r.flag}`, locale),
      r.flag === "over_tank" ? { tank: litres(r.tank) }
        : r.flag === "too_soon" ? { time: minutesText(r.minutes, locale) }
          : { km: `${num(r.km)} km`, more: `${num(Math.abs(r.more))} km`, date: shortDate(r.at, locale) },
    ));
  };
  const flagBadges = (f: Fill) => f.flags.map((flag) => <Badge key={flag} tone="warning" wrap>{t(`fuelCards.flag.${flag}`, locale)}</Badge>);
  const checkForm = (f: Fill, label: string, same: boolean) => (
    <form action={markFillChecked}>
      <input type="hidden" name="id" value={f.id} />
      <input type="hidden" name="month" value={month} />
      {same ? <input type="hidden" name="same" value="1" /> : null}
      <SubmitButton variant="ghost" size="sm">{label}</SubmitButton>
    </form>
  );
  const fillRow = (f: Fill, footer?: React.ReactNode) => (
    <DialogRow
      key={f.id}
      title={vehicle(f)}
      figure={rands(Number(f.amount_cents))}
      sub={facts(f)}
      meta={waiting.has(f.id) ? why(f).join(" ") || undefined : undefined}
      badges={waiting.has(f.id) ? flagBadges(f)
        : !f.machine_id ? <Badge tone="neutral">{t("fuelCards.notVehicle", locale)}</Badge>
        // Something looked wrong and somebody has been over it: said once, not flag by flag.
        : f.flags.length > 0 ? <Badge tone="neutral">{t("fuelCards.checked", locale)}</Badge> : undefined}
      dialogTitle={vehicle(f)}
      description={dateTime(f.occurred_at, locale)}
      closeLabel={closeLabel}
      footer={footer}
    >
      {vehicleForm(f, (
        <>
          {f.flags.length > 0 && f.machine_id ? (
            <div className="mb-4 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-callout-warn-ink">
              <p className="font-semibold">{f.flags.map((flag) => t(`fuelCards.flag.${flag}`, locale)).join(" · ")}</p>
              {why(f).map((line) => <p key={line} className="mt-0.5">{line}</p>)}
            </div>
          ) : null}
          {fillFacts(f)}
        </>
      ), 0)}
    </DialogRow>
  );

  const bringIn = (
    <DialogForm trigger={t("fuelCards.bringIn", locale)} triggerVariant="primary" title={t("fuelCards.bringIn", locale)}
      description={t("fuelCards.bringInHint", locale)} closeLabel={closeLabel} size="md">
      <form action={importStatement}>
        <DialogFields columns={1}>
          <Field label={t("fuelCards.file", locale)} htmlFor="fc_file" required>
            <FileInput id="fc_file" name="file" chooseLabel={t("upload.chooseFile", locale)} accept={SHEET_ACCEPT} required />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton>{t("fuelCards.import", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  const count = (raw: string | undefined) => (raw != null && /^\d{1,6}$/.test(raw) ? Number(raw) : null);
  const added = count(sp.added);
  const skipped = count(sp.skipped);
  const matched = count(sp.matched);
  const brought = added == null ? undefined : [
    added === 0 ? t("fuelCards.addedNone", locale) : countLabel(added, "fuelCards.addedOne", "fuelCards.addedMany", locale),
    skipped ? countLabel(skipped, "fuelCards.skippedOne", "fuelCards.skippedMany", locale) : "",
  ].filter(Boolean).join(" ");

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("fuelCards.title", locale)}
        lead={t("fuelCards.lead", locale)}
        back={{ href: "/fuel", label: t("fuelCards.back", locale) }}
        actions={months.length > 0 ? bringIn : undefined}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash inline tone={skipped ? "warning" : "success"} message={brought} />
      <Flash tone="success" message={matched ? countLabel(matched, "fuelCards.matchedOne", "fuelCards.matchedMany", locale) : sp.saved ? t("ui.saved", locale) : undefined} />

      {months.length === 0 ? (
        <EmptyState icon={<FuelIcon />} title={t("fuelCards.emptyTitle", locale)} hint={t("fuelCards.emptyHint", locale)} action={bringIn} />
      ) : (
        <>
          {toCheck.length > 0 ? (
            <section className="flex flex-col gap-3">
              <ListHeading count={unknown.length + odd.length}>{t("fuelCards.statCheck", locale)}</ListHeading>
              <RowList>
                {unknown.map(({ key, fills: [first, ...rest] }) => {
                  const all = [first, ...rest];
                  const oldestDay = localDay(all.at(-1)!.occurred_at);
                  const few = (values: (string | null)[]) => [...new Set(values.filter(Boolean))].slice(0, 3).join(", ");
                  return (
                    <li key={key}>
                      <div className={ROW_LINE}>
                        <RowBody
                          title={calledOn(first)}
                          figure={rands(sum(all, (f) => f.amount_cents))}
                          sub={rest.length === 0 ? facts(first) : [
                            countLabel(all.length, "fuelCards.fillOne", "fuelCards.fillMany", locale),
                            litres(sum(all, (f) => f.litres)),
                            `${shortDate(oldestDay, locale)} - ${shortDate(first.occurred_at, locale)}`,
                          ].join(" · ")}
                          badges={flagBadges(first)}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2 px-4 pb-3.5 sm:px-5">
                        <DialogForm trigger={t("fuelCards.choose", locale)} triggerVariant="secondary" triggerSize="sm" title={t("fuelCards.choose", locale)}
                          description={calledOn(first)} closeLabel={closeLabel} size="md">
                          {vehicleForm(first, (
                            // Who filled it up, and where, is usually how somebody knows which one it was.
                            <FactList>
                              <Fact label={t("fuelCards.statFills", locale)} value={num(all.length)} hint={litres(sum(all, (f) => f.litres))} />
                              {few(all.map((f) => f.driver_ref)) ? <Fact label={t("fuel.driver", locale)} value={few(all.map((f) => f.driver_ref))} /> : null}
                              {few(all.map((f) => f.merchant)) ? <Fact label={t("fuelCards.garage", locale)} value={few(all.map((f) => f.merchant))} /> : null}
                              {first.odometer != null ? <Fact label={t("fuelCards.odometer", locale)} value={`${num(Number(first.odometer))} km`} /> : null}
                              {first.vehicle_ref && first.card_ref ? <Fact label={t("fuelCards.card", locale)} value={few(all.map((f) => f.card_ref))} /> : null}
                            </FactList>
                          ), all.length)}
                        </DialogForm>
                        {checkForm(first, t("fuelCards.notVehicle", locale), true)}
                      </div>
                    </li>
                  );
                })}
                {odd.map((f) => fillRow(f, checkForm(f, t("fuelCards.markChecked", locale), false)))}
              </RowList>
            </section>
          ) : null}

          <section className="flex flex-col gap-3">
            <PeriodChips
              label={t("fuelCards.month", locale)}
              items={months.map((m) => ({ key: m, href: `/fuel/cards?month=${m}`, label: monthLabel(`${m}-15`, locale), active: m === month }))}
            />
            {/* Two boxes, not three: the number of fills had a box of its own, alone across the phone. */}
            <StatGrid columns={2}>
              <Stat label={t("fuelCards.statSpent", locale)} value={rands(spent)} size="md" delta={countLabel(inMonth.length, "fuelCards.fillOne", "fuelCards.fillMany", locale)} />
              <Stat label={t("fuel.litres", locale)} value={litres(filled)} size="md" delta={filled > 0 ? fill(t("fuelCards.aLitre", locale), { price: rands(Math.round(spent / filled)) }) : undefined} />
            </StatGrid>
            {others.length > 0 ? (
              <>
                <ListHeading>{t(others.length < inMonth.length ? "fuelCards.others" : "fuelCards.statFills", locale)}</ListHeading>
                <ShowMore
                  more={others.length > 5}
                  label={t("fuelCards.showAll", locale).replace("{n}", num(others.length))}
                  region={t("fuelCards.statFills", locale)}
                  className={ROW_SURFACE}
                >
                  {others.map((f) => fillRow(f))}
                </ShowMore>
              </>
            ) : null}
          </section>
        </>
      )}
    </PageContainer>
  );
}
