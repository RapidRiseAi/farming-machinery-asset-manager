import type { ReactNode } from "react";
import { addTyre, correctTyrePlace, fitTyre, recordTyreCheck, removeTyre, swapTyres, updateTyre } from "@/app/(app)/tyres/actions";
import { TyrePlaceFields, type TyrePlaces, type TyreVehicle } from "@/components/tyres/tyre-place-fields";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/cn";
import { DialogActions, DialogFields, DialogForm, DialogPair, DialogSection } from "@/components/ui/dialog-form";
import { Field, SelectField, TextField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { lastReadingLine, todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { kilopascal, millimetres, placeKey, placeText, samePlace, tyrePlace, tyreTitle } from "@/lib/tyre-words";
import type { TyreMachine } from "@/lib/tyre-read";
import { treadLeftPct, treadVerdict, TYRE_AXLES, wheelPlaces, type TyreFitment, type TyreLifeRow, type TreadVerdict } from "@/lib/tyres";

type Trigger = Partial<Pick<Parameters<typeof DialogForm>[0], "triggerLook" | "triggerVariant" | "triggerSize" | "triggerIcon" | "triggerTone" | "triggerFullWidth" | "triggerLabel">>;
type Common = { locale: Lang; /** The page the form is on, which its save comes back to. */ from: string } & Trigger;

const FILL: Record<TreadVerdict, string> = { replace: "bg-status-overdue", watch: "bg-status-due", ok: "bg-status-ok", unknown: "bg-status-ok" };

/** What is left of the tread, as a small bar; nothing when it cannot be known. */
export function TreadBar({ row, locale, className }: { row: Pick<TyreLifeRow, "new_tread_mm" | "latest_tread_mm">; locale: Lang; className?: string }) {
  const left = treadLeftPct(row);
  if (left == null) return null;
  return (
    <span role="img" aria-label={t("tyres.treadLeft", locale).replace("{pct}", String(left))} className={cn("block overflow-hidden rounded-full bg-surface-sunken", className)}>
      <span className={cn("block h-full rounded-full", FILL[treadVerdict(row)])} style={{ width: `${Math.max(4, left)}%` }} />
    </span>
  );
}

function placeWords(locale: Lang, several: boolean) {
  return {
    where: t(several ? "tyres.pickWhere" : "tyres.pickWhereOne", locale), pick: t("tyres.replacedPick", locale), store: t("tyres.intoStore", locale),
    howMany: t("tyres.howMany", locale), place: t(several ? "tyres.placeMany" : "tyres.placeOne", locale), other: t("tyres.placeOther", locale),
    typed: t("tyres.placeTyped", locale), typedHint: t(several ? "tyres.placesTypedHint" : "tyres.placeTypedHint", locale), axle: t("tyres.fieldAxle", locale),
    taken: t("tyres.taken", locale), replaced: t("tyres.replaced", locale), replacedPick: t("tyres.replacedPick", locale), keep: t("tyres.replacedKeep", locale),
    scrap: t("tyres.replacedScrap", locale), stay: t("tyres.replacedStay", locale), on: t("tyres.fieldFittedOn", locale), reading: t("tyres.fieldReading", locale),
    readingHint: t("tyres.fieldReadingHint", locale),
  };
}
const axleOptions = (locale: Lang) => TYRE_AXLES.map((a) => ({ value: a, label: t(`tyreAxle.${a}`, locale) }));

/** What a tyre is and where it was bought: the same boxes to add one and to correct one. */
function TyreDetails({ prefix, tyre, seesCosts, locale }: {
  prefix: string;
  tyre?: { brand: string | null; pattern: string | null; size: string | null; new_tread_mm: number | null; serial_no: string | null; purchase_date: string | null; purchase_cost_cents: number | null; supplier: string | null; notes: string | null };
  seesCosts: boolean;
  locale: Lang;
}) {
  return (
    <>
      <DialogPair>
        <TextField id={`${prefix}-brand`} name="brand" label={t("tyres.fieldBrand", locale)} maxLength={40} defaultValue={tyre?.brand ?? undefined} autoComplete="off" />
        <TextField id={`${prefix}-pattern`} name="pattern" label={t("tyres.fieldPattern", locale)} maxLength={40} defaultValue={tyre?.pattern ?? undefined} autoComplete="off" />
      </DialogPair>
      <DialogPair>
        <TextField id={`${prefix}-size`} name="size" label={t("tyres.fieldSize", locale)} maxLength={30} defaultValue={tyre?.size ?? undefined} autoComplete="off" />
        <TextField id={`${prefix}-new`} name="new_tread_mm" label={t("tyres.fieldNewTread", locale)} inputMode="decimal" step="0.1" defaultValue={tyre?.new_tread_mm ?? undefined} />
      </DialogPair>
      <div className="sm:order-last sm:col-span-2">
        <DialogSection title={t("tyres.sectionPurchase", locale)}>
          <DialogPair>
            <TextField id={`${prefix}-bought`} name="purchase_date" type="date" label={t("tyres.fieldPurchaseDate", locale)} max={todayLocal()} defaultValue={tyre ? tyre.purchase_date ?? undefined : todayLocal()} />
            <TextField id={`${prefix}-from`} name="supplier" label={t("tyres.fieldSupplier", locale)} maxLength={60} defaultValue={tyre?.supplier ?? undefined} />
          </DialogPair>
          {seesCosts ? (
            <TextField
              id={`${prefix}-cost`} name="purchase_cost_cents" inputMode="decimal" step="0.01"
              label={t(tyre ? "tyres.cost" : "tyres.fieldCost", locale)} hint={tyre ? t("tyres.moneyNote", locale) : undefined}
              defaultValue={tyre?.purchase_cost_cents != null ? tyre.purchase_cost_cents / 100 : undefined}
            />
          ) : null}
          <TextField id={`${prefix}-serial`} name="serial_no" label={t("tyres.fieldSerial", locale)} hint={tyre ? undefined : t("tyres.fieldSerialSet", locale)} maxLength={tyre ? 40 : 400} defaultValue={tyre?.serial_no ?? undefined} autoComplete="off" />
          <TextField id={`${prefix}-notes`} name="notes" label={t("tyres.fieldNotes", locale)} maxLength={200} defaultValue={tyre?.notes ?? undefined} />
        </DialogSection>
      </div>
    </>
  );
}

/** New tyres: what they are, then where they go. A set of four is one form. */
export function AddTyresDialog({ vehicles, places, vehicleId, seesCosts, locale, from, ...trigger }: Common & { vehicles: TyreVehicle[]; places: TyrePlaces; vehicleId?: string; seesCosts: boolean }) {
  return (
    <DialogForm trigger={t("tyres.add", locale)} title={t("tyres.addTitle", locale)} closeLabel={t("ui.close", locale)} {...trigger}>
      <form action={addTyre}>
        <RequestIdInput action="tyres:add" />
        <input type="hidden" name="redirect_to" value={from} />
        <DialogFields>
          <TyreDetails prefix="ty" seesCosts={seesCosts} locale={locale} />
          <TyrePlaceFields
            prefix="ty" several vehicles={vehicles} places={places} vehicleId={vehicleId} axles={axleOptions(locale)} today={todayLocal()} words={placeWords(locale, true)}
          />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("tyres.add", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** One tyre onto a vehicle, or from where it is to another place. */
export function FitTyreDialog({ tyre, vehicles, places, locale, from, ...trigger }: Common & { tyre: TyreLifeRow; vehicles: TyreVehicle[]; places: TyrePlaces }) {
  const moving = tyre.status === "fitted" && tyre.machine_id != null;
  return (
    <DialogForm
      trigger={t(moving ? "tyres.move" : "tyres.fit", locale)} title={t(moving ? "tyres.moveTitle" : "tyres.fitTitle", locale)}
      description={tyreTitle(tyre, locale)} closeLabel={t("ui.close", locale)} {...trigger}
    >
      <form action={fitTyre}>
        <RequestIdInput action="tyres:fit" />
        <input type="hidden" name="redirect_to" value={from} />
        <input type="hidden" name="tyre_id" value={tyre.tyre_id} />
        <DialogFields>
          <TyrePlaceFields
            prefix="fit" vehicles={vehicles} places={places} vehicleId={moving ? tyre.machine_id! : undefined} axles={axleOptions(locale)}
            today={todayLocal()} after={tyre.status === "fitted" ? tyre.fitted_on : null} words={placeWords(locale, false)}
          />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t(moving ? "tyres.move" : "tyres.fit", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** The reading of the vehicle a check or a change was made on, with the last one known under it. */
function ReadingField({ id, name, machine, locale }: { id: string; name: string; machine: TyreMachine | undefined; locale: Lang }) {
  if (!machine || machine.meter_type === "none") return null;
  return (
    <Field label={t("tyres.fieldReading", locale)} htmlFor={id} hint={lastReadingLine(machine.current_reading, machine.meter_type, machine.current_reading_date, locale) ?? undefined}>
      <Input id={id} name={name} inputMode="decimal" step="0.1" />
    </Field>
  );
}

export function TakeOffDialog({ tyre, machine, locale, from, ...trigger }: Common & { tyre: TyreLifeRow; machine: TyreMachine | undefined }) {
  return (
    <DialogForm trigger={t("tyres.remove", locale)} title={t("tyres.removeTitle", locale)} description={tyreTitle(tyre, locale)} closeLabel={t("ui.close", locale)} size="md" {...trigger}>
      <form action={removeTyre}>
        <input type="hidden" name="redirect_to" value={from} />
        <input type="hidden" name="tyre_id" value={tyre.tyre_id} />
        <DialogFields>
          <DialogPair>
            <TextField id="off-on" name="removed_on" type="date" label={t("tyres.fieldRemovedOn", locale)} defaultValue={todayLocal()} min={tyre.fitted_on ?? undefined} max={todayLocal()} />
            <ReadingField id="off-reading" name="removed_reading" machine={machine} locale={locale} />
          </DialogPair>
          <TextField id="off-why" name="removal_reason" label={t("tyres.fieldReason", locale)} hint={t("tyres.fieldReasonHint", locale)} maxLength={80} fieldClassName="sm:col-span-2" />
          <Checkbox name="scrap" label={t("tyres.fieldScrap", locale)} className="sm:col-span-2" />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("tyres.remove", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/**
 * The tread and the pressure of every tyre on one vehicle, walked round in one go (30 Dec 2026, open request 48). It was
 * one form a tyre, and a pressure on its own could not be saved at all.
 */
export function CheckTyresDialog({ tyres, machine, locale, from, ...trigger }: Common & { tyres: readonly TyreLifeRow[]; machine: TyreMachine | undefined }) {
  const one = tyres.length === 1;
  return (
    <DialogForm
      trigger={t(one ? "tyres.checkOne" : "tyres.checkAll", locale)} title={t(one ? "tyres.checkOne" : "tyres.checkTitle", locale)}
      description={one ? tyreTitle(tyres[0], locale) : machine?.name} closeLabel={t("ui.close", locale)} size="md" {...trigger}
    >
      <form action={recordTyreCheck}>
        <RequestIdInput action="tyres:check" />
        <input type="hidden" name="redirect_to" value={from} />
        {one ? null : <p className="mb-3 text-sm text-ink-muted">{t("tyres.checkLead", locale)}</p>}
        <div className="grid grid-cols-[minmax(0,1fr)_5.25rem_5.25rem] gap-x-3 text-xs font-medium text-ink-muted" aria-hidden>
          <span className="col-start-2">{t("tyres.fieldTread", locale)}</span>
          <span>{t("tyres.fieldPressure", locale)}</span>
        </div>
        <ul className="divide-y divide-edge-soft">
          {tyres.map((r) => {
            const place = r.machine_id ? tyrePlace(r, locale) : tyreTitle(r, locale);
            const last = [r.latest_tread_mm != null ? millimetres(r.latest_tread_mm) : null, r.latest_pressure_kpa != null ? kilopascal(r.latest_pressure_kpa) : null].filter(Boolean).join(", ");
            return (
              <li key={r.tyre_id} className="grid grid-cols-[minmax(0,1fr)_5.25rem_5.25rem] items-start gap-x-3 py-2.5">
                <span className="min-w-0 self-center">
                  <span className="block break-words text-sm font-semibold text-ink">{place}</span>
                  {last ? <span className="block text-xs text-ink-muted">{t("tyres.lastTime", locale).replace("{what}", () => last)}</span> : null}
                </span>
                <Field><Input name={`tread_${r.tyre_id}`} inputMode="decimal" step="0.1" min={0} max={100} aria-label={`${place}: ${t("tyres.fieldTread", locale)}`} /></Field>
                <Field><Input name={`kpa_${r.tyre_id}`} type="number" inputMode="numeric" step="1" min={0} max={2000} aria-label={`${place}: ${t("tyres.fieldPressure", locale)}`} /></Field>
              </li>
            );
          })}
        </ul>
        <DialogFields className="border-t border-edge-soft pt-3">
          <DialogPair>
            <TextField id="check-on" name="checked_on" type="date" label={t("tyres.fieldCheckedOn", locale)} defaultValue={todayLocal()} max={todayLocal()} />
            <ReadingField id="check-reading" name="reading" machine={machine} locale={locale} />
          </DialogPair>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** Tyres that change places on one vehicle, in one save: a rotation was one form for each of them. */
export function SwapTyresDialog({ tyres, machine, locale, from, ...trigger }: Common & { tyres: readonly TyreLifeRow[]; machine: TyreMachine }) {
  // The places this kind of vehicle has, and the ones somebody named for this one.
  const places = wheelPlaces(machine.type).map((p) => t(`tyrePlace.${p.key}`, locale));
  for (const r of tyres) {
    const own = placeText(r.position_label, locale);
    if (own && !places.some((p) => samePlace(p, own))) places.push(own);
  }
  return (
    <DialogForm trigger={t("tyres.rotate", locale)} title={t("tyres.rotateTitle", locale)} description={machine.name} closeLabel={t("ui.close", locale)} size="md" {...trigger}>
      <form action={swapTyres}>
        <RequestIdInput action="tyres:swap" />
        <input type="hidden" name="redirect_to" value={from} />
        <input type="hidden" name="machine_id" value={machine.id} />
        <p className="mb-1 text-sm text-ink-muted">{t("tyres.rotateLead", locale)}</p>
        <ul className="divide-y divide-edge-soft">
          {tyres.map((r) => (
            <li key={r.tyre_id} className="grid grid-cols-2 items-center gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-ink">{tyrePlace(r, locale)}</span>
                <span className="block break-words text-xs text-ink-muted">{tyreTitle(r, locale)}</span>
              </span>
              <SelectField name={`to_${r.tyre_id}`} id={`to-${r.tyre_id}`} label={<span className="sr-only">{`${tyrePlace(r, locale)}: ${t("tyres.goesTo", locale)}`}</span>} defaultValue={placeText(r.position_label, locale) ?? ""}>
                {placeText(r.position_label, locale) ? null : <option value="">{tyrePlace(r, locale)}</option>}
                {places.map((p) => <option key={p} value={p}>{p}</option>)}
              </SelectField>
            </li>
          ))}
        </ul>
        <DialogFields className="border-t border-edge-soft pt-3">
          <DialogPair>
            <TextField id="swap-on" name="fitted_on" type="date" label={t("tyres.movedOn", locale)} defaultValue={todayLocal()} max={todayLocal()} />
            <ReadingField id="swap-reading" name="fitted_reading" machine={machine} locale={locale} />
          </DialogPair>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("tyres.rotateSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

export function EditTyreDialog({ tyre, seesCosts, locale, from, ...trigger }: Common & {
  tyre: NonNullable<Parameters<typeof TyreDetails>[0]["tyre"]> & { id: string }; seesCosts: boolean;
}) {
  return (
    <DialogForm trigger={t("tyres.edit", locale)} title={t("tyres.editTitle", locale)} closeLabel={t("ui.close", locale)} {...trigger}>
      <form action={updateTyre}>
        <input type="hidden" name="redirect_to" value={from} />
        <input type="hidden" name="tyre_id" value={tyre.id} />
        <DialogFields><TyreDetails prefix="edit" tyre={tyre} seesCosts={seesCosts} locale={locale} /></DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** The boxes to correct one stretch on a vehicle: a reading typed wrong made every kilometre after it wrong. */
export function CorrectPlaceForm({ fitment, kind, locale, from, children }: { fitment: TyreFitment; kind: string | null; locale: Lang; from: string; children?: ReactNode }) {
  const known = wheelPlaces(kind).map((p) => t(`tyrePlace.${p.key}`, locale));
  const own = placeText(fitment.position_label, locale);
  const places = own && !placeKey(own) ? [own, ...known] : known;
  const id = (name: string) => `fix-${fitment.id}-${name}`;
  return (
    <form action={correctTyrePlace}>
      <input type="hidden" name="redirect_to" value={from} />
      <input type="hidden" name="fitment_id" value={fitment.id} />
      <DialogFields>
        <TextField id={id("place")} name="position_label" label={t("tyres.placeOne", locale)} defaultValue={own ?? undefined} maxLength={40} list={id("places")} autoComplete="off" fieldClassName="sm:col-span-2" />
        <datalist id={id("places")}>{places.map((p) => <option key={p} value={p} />)}</datalist>
        <DialogPair>
          <TextField id={id("on")} name="fitted_on" type="date" label={t("tyres.fieldFittedOn", locale)} defaultValue={fitment.fitted_on} max={todayLocal()} required />
          <TextField id={id("ron")} name="fitted_reading" label={t("tyres.readingOn", locale)} inputMode="decimal" step="0.1" defaultValue={fitment.fitted_reading ?? undefined} />
        </DialogPair>
        {fitment.removed_on ? (
          <DialogPair>
            <TextField id={id("off")} name="removed_on" type="date" label={t("tyres.fieldRemovedOn", locale)} defaultValue={fitment.removed_on} max={todayLocal()} required />
            <TextField id={id("roff")} name="removed_reading" label={t("tyres.readingOff", locale)} inputMode="decimal" step="0.1" defaultValue={fitment.removed_reading ?? undefined} />
          </DialogPair>
        ) : null}
      </DialogFields>
      {children}
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
