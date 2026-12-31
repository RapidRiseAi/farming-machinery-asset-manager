import { notFound } from "next/navigation";
import Link from "next/link";
import { CheckTyresDialog, CorrectPlaceForm, EditTyreDialog, FitTyreDialog, TakeOffDialog, TreadBar } from "@/components/tyres/tyre-forms";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogRow } from "@/components/ui/dialog-row";
import { EmptyState } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { Flash } from "@/components/ui/flash";
import { CloseIcon, EditIcon, RulerIcon, SwapIcon, TrashIcon } from "@/components/ui/icons";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RowHead } from "@/components/ui/row-head";
import { currentFarmId, requireProfile, roleOn } from "@/lib/auth";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { errorMessage } from "@/lib/errors";
import { meterReading, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { rands } from "@/lib/money";
import { addPeopleOnRecord } from "@/lib/people";
import { createClient } from "@/lib/supabase/server";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { readTyre, readTyres, tyreVehicles, type TyreCheckRow } from "@/lib/tyre-read";
import { kilopascal, millimetres, placeText, removalText, tyrePlace, tyreSaved, tyreTitle } from "@/lib/tyre-words";
import { ratePhrase, statusLook, treadForecast, treadLook, treadVerdict, tyreSize, type TyreFitment } from "@/lib/tyres";
import { deleteTyre, removeTyreCheck } from "../actions";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";

/**
 * One tyre (30 Dec 2026, open requests 47 and 48: "all data that can be presented is presented"). Its measurements, its
 * pressures and every place it has been were written down and shown on no screen, and what was typed wrong stayed wrong.
 *
 * What somebody opens it for stands first: how much is left and how far that goes. Then where it is, then its history.
 */
export default async function TyrePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }> }) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const supabase = await createClient();
  const found = await readTyre(supabase, id);
  if (!found) notFound();
  const { tyre, life, checks, fitments } = found;

  // Another of somebody's businesses: to be read here, changed where it is the current one.
  const staff = ["owner", "manager", "mechanic"].includes((await roleOn(tyre.farm_id, profile)) ?? "");
  const canManage = staff && (await currentFarmId(profile)) === tyre.farm_id;
  // On a vehicle this driver may not see: not theirs to look at either.
  if (!staff && life.status === "fitted" && !life.machine_id) notFound();

  const [seesCosts, all] = await Promise.all([canViewFarmCosts(supabase, tyre.farm_id), canManage ? readTyres(supabase, tyre.farm_id, { all: true }) : null]);
  const vehicles = new Map((all?.machines ?? []).map((m) => [m.id, m]));
  const names = await addVehiclesOnRecord(tyre.farm_id, new Map((all?.machines ?? []).map((m) => [m.id, m.name])), fitments.map((f) => f.machine_id));
  const people = await addPeopleOnRecord(supabase, new Map(), checks.map((c) => c.checked_by));

  const from = `/tyres/${id}`;
  const title = tyreTitle(life, locale);
  const size = tyreSize(life);
  const verdict = treadVerdict(life);
  const look = treadLook(verdict);
  const machine = life.machine_id ? vehicles.get(life.machine_id) : undefined;
  const now = fitments.find((f) => !f.removed_on);
  const meter = machine?.meter_type ?? life.meter_type;

  // How it has worn on the vehicle it is on now. New rubber starts it, when this is the first place it has been.
  const worn = now && now.axle !== "spare" ? [
    ...(fitments.length === 1 ? [{ reading: now.fitted_reading, tread: tyre.new_tread_mm }] : []),
    ...[...checks].reverse().filter((c) => c.checked_on >= now.fitted_on),
  ].map((c) => ("tread" in c ? c : { reading: c.reading, tread: c.tread_mm })) : [];
  const left = treadForecast(worn, machine?.current_reading ?? null);
  // To the nearest hundred, or ten when there is not much: it is a rule of three over a few measurements.
  const about = left == null ? null : left >= 1000 ? Math.round(left / 100) * 100 : Math.round(left / 10) * 10;
  const rate = ratePhrase(life);
  const status = statusLook(life.status);
  const places = all ? tyreVehicles(all, locale, id) : { vehicles: [], places: {} };

  const facts = [
    life.machine_id ? (
      <Fact
        key="where" label={t("tyres.whereNow", locale)} hint={tyrePlace(life, locale)}
        value={<Link href={`/machines/${life.machine_id}`} className="focus-ring rounded font-semibold text-brand-ink underline underline-offset-2">{life.machine_name}</Link>}
      />
    ) : null,
    life.fitted_on ? <Fact key="since" label={t("tyres.since", locale)} value={shortDate(life.fitted_on, locale)} /> : null,
    life.latest_pressure_kpa != null ? <Fact key="pressure" label={t("tyres.pressure", locale)} value={life.latest_pressure_kpa === 0 ? <StatusBadge label={t("tyres.flat", locale)} tone="danger" shape="square" /> : kilopascal(life.latest_pressure_kpa)} /> : null,
    life.meter_type && life.units_run != null ? (
      <Fact key="ran" label={t("tyres.ran", locale)} value={life.units_run > 0 ? meterReading(Math.round(life.units_run), life.meter_type, locale) : t("tyres.neverRun", locale)} />
    ) : null,
    life.purchase_cost_cents != null ? <Fact key="cost" label={t("tyres.cost", locale)} value={rands(life.purchase_cost_cents)} /> : null,
    rate ? <Fact key="rate" label={t(life.meter_type === "km" ? "tyres.costPerKm" : "tyres.costPerHour", locale)} value={rands(rate.cents)} /> : null,
    tyre.purchase_date || tyre.supplier ? (
      <Fact key="bought" label={t("tyres.bought", locale)} value={tyre.purchase_date ? shortDate(tyre.purchase_date, locale) : tyre.supplier} hint={tyre.purchase_date ? tyre.supplier : undefined} />
    ) : null,
    tyre.notes ? <Fact key="notes" wide label={t("tyres.fieldNotes", locale)} value={tyre.notes} /> : null,
  ].filter(Boolean);

  return (
    <PageContainer>
      <PageHeader
        title={title}
        meta={[size, tyre.serial_no].filter(Boolean).join(" · ") || undefined}
        badge={life.machine_id ? undefined : <Badge tone={status.tone}>{t(status.labelKey, locale)}</Badge>}
        back={{ href: "/tyres", label: t("tyres.back", locale) }}
        menu={canManage ? (
          <ActionMenu title={title} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
            <EditTyreDialog
              tyre={{ ...tyre, purchase_cost_cents: life.purchase_cost_cents }} seesCosts={seesCosts} locale={locale} from={from} triggerLook="menuItem" triggerIcon={<EditIcon />}
            />
            {now ? <TakeOffDialog tyre={life} machine={machine} locale={locale} from={from} triggerLook="menuItem" triggerIcon={<CloseIcon />} /> : null}
            <ConfirmDialog
              action={deleteTyre} triggerLook="menuItem" triggerIcon={<TrashIcon />} triggerLabel={t("tyres.deleteLabel", locale)}
              title={t("tyres.deleteTitle", locale).replace("{tyre}", () => title)} consequences={[t("tyres.deleteGone", locale)]} footnote={t("tyres.deleteNote", locale)}
              confirmLabel={t("tyres.deleteYes", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="tyre_id" value={id} />
            </ConfirmDialog>
          </ActionMenu>
        ) : undefined}
        actions={canManage && life.status !== "scrapped" ? (
          <>
            <CheckTyresDialog tyres={[life]} machine={machine} locale={locale} from={from} triggerVariant="primary" triggerIcon={<RulerIcon />} />
            <FitTyreDialog tyre={life} {...places} locale={locale} from={from} triggerVariant="secondary" triggerIcon={<SwapIcon />} />
          </>
        ) : undefined}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={tyreSaved(sp.saved, locale)} />

      <Card>
        <CardHeader action={verdict === "unknown" ? undefined : <StatusBadge label={t(look.labelKey, locale)} tone={look.tone} shape={look.shape} />}>
          <CardTitle>{t("tyres.tread", locale)}</CardTitle>
        </CardHeader>
        {life.latest_tread_mm != null ? (
          <>
            <p className="text-3xl font-bold tabular-nums tracking-tight text-ink">{millimetres(life.latest_tread_mm)}</p>
            <p className="mt-0.5 text-sm text-ink-muted">
              {keepWords([
                tyre.new_tread_mm != null ? t("tyres.ofNew", locale).replace("{new}", millimetres(tyre.new_tread_mm)) : null,
                life.latest_checked_on ? t("tyres.measuredOn", locale).replace("{date}", shortDate(life.latest_checked_on, locale)) : null,
              ].filter(Boolean).join(" · "))}
            </p>
            <TreadBar row={life} locale={locale} className="mt-3 h-3" />
            {about ? (
              <p className="mt-3 text-sm text-ink">{t("tyres.goesAnother", locale).replace("{n}", () => meterReading(about, meter, locale))}</p>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-ink-muted">{t("tyres.treadUnknown", locale)}</p>
        )}
      </Card>

      {facts.length > 0 ? (
        <Card>
          <FactList>{facts}</FactList>
          {life.meter_type == null && (life.units_run ?? 0) > 0 ? <p className="mt-3 text-sm text-ink-muted">{t("tyres.mixedUnits", locale)}</p> : null}
        </Card>
      ) : null}

      <Card>
        <CardHeader><CardTitle>{t("tyres.checksTitle", locale)}</CardTitle></CardHeader>
        {checks.length === 0 ? <EmptyState title={t("tyres.noChecks", locale)} /> : (
          <RowList bleed>
            {checks.map((c) => (
              <li key={c.id} className="px-4 py-3.5 sm:px-5">
                <RowHead
                  menu={canManage ? (
                    <ActionMenu title={shortDate(c.checked_on, locale)} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
                      <ConfirmDialog
                        action={removeTyreCheck} triggerLook="menuItem" triggerIcon={<TrashIcon />} triggerLabel={t("tyres.takeBack", locale)} title={t("tyres.takeBackTitle", locale)}
                        intro={[shortDate(c.checked_on, locale), measured(c)].join(": ")} consequences={[t("tyres.takeBackEffect", locale)]}
                        confirmLabel={t("tyres.deleteYes", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={t("ui.close", locale)}
                      >
                        <input type="hidden" name="redirect_to" value={from} />
                        <input type="hidden" name="check_id" value={c.id} />
                      </ConfirmDialog>
                    </ActionMenu>
                  ) : undefined}
                >
                  <p className="font-semibold tabular-nums text-ink">{measured(c)}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {keepWords([
                      shortDate(c.checked_on, locale),
                      c.reading != null ? t("tyres.checkAt", locale).replace("{reading}", () => meterReading(c.reading!, unitAt(c.checked_on), locale)) : null,
                      c.checked_by && people.get(c.checked_by) ? t("tyres.checkedBy", locale).replace("{name}", () => people.get(c.checked_by!)!) : null,
                    ].filter(Boolean).join(" · "))}
                  </p>
                  {c.notes ? <p className="mt-0.5 text-sm text-ink-muted">{c.notes}</p> : null}
                </RowHead>
              </li>
            ))}
          </RowList>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("tyres.placesTitle", locale)}</CardTitle></CardHeader>
        {fitments.length === 0 ? <EmptyState title={t("tyres.noPlaces", locale)} /> : (
          <RowList bleed>
            {fitments.map((f) => {
              const vehicle = vehicles.get(f.machine_id);
              const unit = vehicle?.meter_type ?? meter;
              const parts = {
                title: names.get(f.machine_id) ?? t("fines.unknownVehicle", locale),
                sub: placeText(f.position_label, locale) ?? t(`tyreAxle.${f.axle}`, locale),
                figure: distance(f) != null ? meterReading(distance(f)!, unit, locale) : undefined,
                badges: f.removed_on ? undefined : <Badge tone="brand">{t("tyres.nowOn", locale)}</Badge>,
                meta: [
                  t(f.removed_on ? "tyres.fromTo" : "tyres.untilNow", locale).replace("{from}", shortDate(f.fitted_on, locale)).replace("{to}", f.removed_on ? shortDate(f.removed_on, locale) : ""),
                  removalText(f.removal_reason, locale),
                ].filter(Boolean).join(" · "),
              };
              return canManage ? (
                <DialogRow key={f.id} {...parts} dialogTitle={t("tyres.correctTitle", locale)} description={parts.title} closeLabel={t("ui.close", locale)}>
                  <CorrectPlaceForm fitment={f} kind={vehicle?.type ?? null} locale={locale} from={from} />
                </DialogRow>
              ) : <LinkRow key={f.id} {...parts} />;
            })}
          </RowList>
        )}
      </Card>
    </PageContainer>
  );

  /** "7,4 mm · 240 kPa". */
  function measured(c: TyreCheckRow): string {
    return [c.tread_mm != null ? millimetres(c.tread_mm) : null, c.pressure_kpa != null ? kilopascal(c.pressure_kpa) : null].filter(Boolean).join(" · ");
  }

  /** How far it went there; nothing while a spare, or when a reading is missing or a meter was replaced under it. */
  function distance(f: TyreFitment): number | null {
    const end = f.removed_on ? f.removed_reading : vehicles.get(f.machine_id)?.current_reading ?? null;
    if (f.axle === "spare" || f.fitted_reading == null || end == null || end < f.fitted_reading) return null;
    return Math.round(end - f.fitted_reading);
  }

  /** Hours or kilometres: that of the vehicle it was on that day. */
  function unitAt(day: string): string | null {
    const f = fitments.find((x) => x.fitted_on <= day && (!x.removed_on || day <= x.removed_on));
    return (f && vehicles.get(f.machine_id)?.meter_type) ?? meter;
  }
}
