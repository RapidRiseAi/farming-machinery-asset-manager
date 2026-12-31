import Link from "next/link";
import type { ReactNode } from "react";
import { saveManualActivity } from "@/app/(app)/driver/activity/actions";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { lowestReading } from "@/components/machine/log-reading";
import { GoToLinks } from "@/components/ui/action-bar";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { ChecklistIcon, ChevronRightIcon, FaultsIcon, FuelIcon, GaugeIcon, PlayIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { keepWords } from "@/components/ui/keep-words";
import { RowList } from "@/components/ui/link-row";
import { MachineTypeIcon } from "@/components/ui/machine-icons";
import { Photo } from "@/components/ui/photo";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { activityLabel, fuelActivitiesFor } from "@/lib/fuel";
import { lastReadingLine, meterUnit } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { typeLabel } from "@/lib/machine-options";
import { withTab } from "@/components/ui/tabs-url";
import { submitFuel, submitReading } from "./actions";
import { QrFaultForm } from "./qr-fault";
import { sentHref } from "./remembered-name";

export type QrVehicle = {
  id: string;
  farm_id: string;
  name: string;
  type: string;
  reg_no: string | null;
  meter_type: string;
  current_reading: number | null;
  current_reading_date: string | null;
};

/** What this person may do here, decided by the page. */
export type QrCan = {
  /** The fuel plan and switch, and a vehicle that takes fuel. */
  fuel: boolean;
  /** What it cost is asked only of somebody who is shown it (as on the fuel page). */
  cost: boolean;
  /** They may open the vehicle's own pages (a driver only those of the vehicles given to them). */
  open: boolean;
  /** There is a checklist for this kind of vehicle, and they may open it. */
  checklist: boolean;
  drive: boolean;
};

const ROW = "focus-ring flex min-h-[76px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-surface-hover active:bg-surface-hover";

function Task({ icon, title, hint, urgent = false }: { icon: ReactNode; title: string; hint: string; urgent?: boolean }) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "grid size-12 shrink-0 place-items-center rounded-xl text-2xl",
          urgent ? "bg-callout-danger-bg text-status-overdue" : "bg-brand-tint text-brand-ink",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold leading-snug text-ink">{title}</span>
        <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{keepWords(hint)}</span>
      </span>
      <ChevronRightIcon aria-hidden className="shrink-0 text-xl text-ink-subtle" />
    </>
  );
}

/**
 * The vehicle a member of the business scanned, and what they can do with it (29 Dec 2026, open request 48).
 *
 * Was five filled green buttons under three tiles, a name box that could not be typed in, and "You don't need to log
 * in" to somebody who had. Now one list, one tap each; every form opens over the page and says which vehicle it is
 * about, a refused save opens it again with what was typed (`DialogForm`), and the driver's own language is used,
 * not the phone's.
 */
export function QrMember({ token, vehicle, photo, can, driving, driveHref, mapOn, person, locale, error }: {
  token: string;
  vehicle: QrVehicle;
  photo: string | null;
  can: QrCan;
  /** The drive this person has open, on this vehicle or another. */
  driving: { vehicle: string; since: string } | null;
  /** Where their driving card is, with the route recorder on it. */
  driveHref: string;
  mapOn: boolean;
  person: { id: string; name: string } | null;
  locale: Lang;
  error: string | null;
}) {
  const metered = vehicle.meter_type !== "none";
  const unit = meterUnit(vehicle.meter_type, locale);
  const last = metered ? lastReadingLine(vehicle.current_reading, vehicle.meter_type, vehicle.current_reading_date, locale) : null;
  const readingTitle = t(vehicle.meter_type === "km" ? "qr.tileKm" : "qr.tileHours", locale);
  const close = t("ui.close", locale);
  const cancel = t("common.cancel", locale);
  /** The database writes the signed-in person's own name; the phone remembers it for the next scan. */
  const who = <input type="hidden" name="name" value={person?.name ?? ""} />;

  return (
    <>
      <Flash tone="error" message={error} />

      {/* What was scanned, photo first, so a sticker on the wrong vehicle is caught at once. */}
      <section className="flex items-center gap-3.5 rounded-2xl border border-sand-200 bg-surface p-3.5 shadow-card">
        <Photo
          src={photo}
          alt=""
          size="detail"
          priority
          className="size-[88px] shrink-0 rounded-xl ring-1 ring-sand-200"
          placeholder={<MachineTypeIcon type={vehicle.type} className="text-3xl" />}
        />
        <div className="min-w-0">
          <p className="text-sm text-ink-muted">{t("qr.thisIsMachine", locale)}</p>
          <h1 className="mt-0.5 break-words text-xl font-bold leading-tight text-ink">{vehicle.name}</h1>
          <p className="mt-0.5 break-words text-sm text-ink-muted">
            {keepWords([typeLabel(vehicle.type, locale), vehicle.reg_no].filter(Boolean).join(" · "))}
          </p>
        </div>
      </section>

      {driving ? (
        <section aria-labelledby="qr-driving" className="flex flex-col gap-3 rounded-2xl border-2 border-brand-600 bg-surface p-4 shadow-card">
          <div className="flex items-start gap-3">
            <span aria-hidden className="relative mt-1.5 flex size-3 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" />
              <span className="relative inline-flex size-3 rounded-full bg-status-ok" />
            </span>
            <div className="min-w-0">
              <h2 id="qr-driving" className="break-words text-lg font-bold leading-tight text-ink">
                {t("driveHub.drivingTitle", locale).replace("{vehicle}", driving.vehicle || t("qr.anotherVehicle", locale))}
              </h2>
              <p className="mt-0.5 text-sm text-ink-muted">{t("driveHub.since", locale).replace("{time}", driving.since)}</p>
            </div>
          </div>
          <Link href={driveHref} className={buttonVariants({ variant: "primary", fullWidth: true })}>
            {t("road.yourDriving", locale)} <ChevronRightIcon aria-hidden />
          </Link>
        </section>
      ) : null}

      <section aria-labelledby="qr-do">
        <h2 id="qr-do" className="section-mark text-lg font-bold tracking-tight text-ink">{t("qr.whatDoYouWant", locale)}</h2>
        <RowList className="mt-3">
          <li>
            <DialogForm
              triggerLook="bare"
              triggerClassName={ROW}
              trigger={<Task urgent icon={<FaultsIcon />} title={t("qr.tileProblem", locale)} hint={t("qr.tileProblemHint", locale)} />}
              title={t("qr.tileProblem", locale)}
              description={vehicle.name}
              closeLabel={close}
              size="md"
            >
              <QrFaultForm token={token} vehicle={{ id: vehicle.id, name: vehicle.name }} redirectTo={sentHref(token, "fault")} locale={locale} />
            </DialogForm>
          </li>
          {can.drive && person ? (
            <li>
              <DialogForm
                triggerLook="bare"
                triggerClassName={ROW}
                trigger={<Task icon={<PlayIcon />} title={t("road.startDriving", locale)} hint={t("qr.tileDriveHint", locale)} />}
                title={t("road.startDriving", locale)}
                description={vehicle.name}
                closeLabel={close}
                size="md"
              >
                <ManualDriveForm
                  context={{ farm: vehicle.farm_id, kind: "start", session: null }}
                  user={person.id}
                  locale={locale}
                  // Whoever scanned it is driving it; a manager writes down somebody else's drive on Driver activity.
                  manage={false}
                  vehicles={[{ id: vehicle.id, name: vehicle.name, meter_type: vehicle.meter_type, current_reading: vehicle.current_reading, current_reading_date: vehicle.current_reading_date }]}
                  drivers={[person]}
                  mapOn={mapOn}
                  save={saveManualActivity}
                  initial={{ machine: vehicle.id, driver: person.id }}
                  fixedVehicle
                  doneHref={driveHref}
                />
              </DialogForm>
            </li>
          ) : null}
          {metered ? (
            <li>
              <DialogForm
                triggerLook="bare"
                triggerClassName={ROW}
                trigger={<Task icon={<GaugeIcon />} title={readingTitle} hint={last ?? t("qr.tileHoursNoneHint", locale)} />}
                title={readingTitle}
                description={vehicle.name}
                closeLabel={close}
                size="md"
              >
                <form action={submitReading}>
                  <RequestIdInput action="qr:reading" />
                  <input type="hidden" name="token" value={token} />
                  {who}
                  <DialogFields columns={1}>
                    <Field label={`${t("qr.newReadingLabel", locale)} (${unit})`} htmlFor="qr-reading" hint={last ?? undefined} required>
                      <Input
                        id="qr-reading"
                        name="reading"
                        type="number"
                        inputMode="decimal"
                        min={lowestReading(vehicle.current_reading)}
                        max="99999999999.9"
                        step="0.1"
                        required
                      />
                    </Field>
                  </DialogFields>
                  <DialogActions cancelLabel={cancel}>
                    <SubmitButton>{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            </li>
          ) : null}
          {can.fuel ? (
            <li>
              <DialogForm
                triggerLook="bare"
                triggerClassName={ROW}
                trigger={<Task icon={<FuelIcon />} title={t("qr.tileFuel", locale)} hint={t("qr.tileFuelHint", locale)} />}
                title={t("qr.tileFuel", locale)}
                description={vehicle.name}
                closeLabel={close}
                size="md"
              >
                <form action={submitFuel}>
                  <RequestIdInput action="qr:fuel" />
                  <input type="hidden" name="token" value={token} />
                  {who}
                  <DialogFields>
                    <Field label={t("qr.fuelLitresLabel", locale)} htmlFor="qr-litres" required>
                      <Input id="qr-litres" name="litres" type="number" inputMode="decimal" min="0.1" max="99999999999.9" step="0.1" required />
                    </Field>
                    {metered ? (
                      <Field label={`${t("qr.fuelReadingLabel", locale)} (${unit})`} htmlFor="qr-fuel-reading" hint={last ?? undefined}>
                        <Input id="qr-fuel-reading" name="reading" type="number" inputMode="decimal" min="0" max="99999999999.9" step="0.1" />
                      </Field>
                    ) : null}
                    {can.cost ? (
                      <Field label={t("qr.fuelCostLabel", locale)} htmlFor="qr-cost" hint={t("qr.fuelCostHint", locale)}>
                        <Input id="qr-cost" name="cost" inputMode="decimal" placeholder="R" />
                      </Field>
                    ) : null}
                    <Field label={t("qr.fuelActivityLabel", locale)} htmlFor="qr-activity">
                      <Select id="qr-activity" name="activity" defaultValue="">
                        <option value="">{t("qr.fuelActivityNone", locale)}</option>
                        {fuelActivitiesFor(locale).map((a) => (
                          <option key={a} value={a}>{activityLabel(a, locale)}</option>
                        ))}
                      </Select>
                    </Field>
                  </DialogFields>
                  <DialogActions cancelLabel={cancel}>
                    <SubmitButton>{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            </li>
          ) : null}
          {can.checklist ? (
            <li>
              <Link href={`/machines/${vehicle.id}/checklists/new`} className={ROW}>
                <Task icon={<ChecklistIcon />} title={t("goTo.fillChecklist", locale)} hint={t("qr.tileChecklistHint", locale)} />
              </Link>
            </li>
          ) : null}
        </RowList>
      </section>

      {can.open ? (
        <GoToLinks
          label={t("goTo.label", locale)}
          links={[
            { href: `/machines/${vehicle.id}`, label: t("qr.allAbout", locale) },
            { href: withTab(`/machines/${vehicle.id}`, "servicing"), label: t("machine.tabServicing", locale) },
            { href: withTab(`/machines/${vehicle.id}`, "papers"), label: t("machine.tabPapers", locale) },
          ]}
        />
      ) : null}

      {/* On a phone two people share, whose name goes on what is saved is worth saying, and changing it is a button. */}
      {person ? (
        <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm text-ink-muted">
          <span className="min-w-0 break-words">{t("qr.signedInAs", locale).replace("{name}", person.name)}</span>
          <Link href="/account" className={buttonVariants({ variant: "ghost", size: "sm" })}>{t("account.title", locale)}</Link>
        </p>
      ) : null}
    </>
  );
}
