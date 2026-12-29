import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { effectiveFarmRole, farmAllows, homePathFor, requireProfile } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { mapsAvailable } from "@/lib/features";
import { dateTime, num } from "@/lib/format";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { must, soft } from "@/lib/supabase/must";
import { googleMapsLink, googleMapsToPlace, type Stop } from "@/lib/routing/links";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { EXPENSE_KINDS, TRIP_STATUS_TONE, tripDistance, tripFields, tripResultCents } from "@/lib/trips";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Input } from "@/components/ui/input";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { SignaturePad } from "@/components/trips/signature-pad";
import { RouteLine } from "@/components/trips/route-line";
import { buttonVariants } from "@/components/ui/button";
import { CloseIcon, PinIcon, NavigateIcon } from "@/components/ui/icons";
import { RowFacts, RowHead } from "@/components/ui/row-head";
import {
  addTripExpense,
  addTripJob,
  cancelTrip,
  deliverTripJob,
  finishTrip,
  saveTripIncome,
  startTrip,
} from "../actions";
import { TripRouteCard } from "./route-card";
import { TripSavedTracking } from "./saved-tracking";
import { UploadField } from "@/components/upload/upload-field";

export const dynamic = "force-dynamic";

type Job = {
  id: string;
  customer: string;
  reference: string | null;
  description: string | null;
  weight_kg: number | null;
  passengers: number | null;
  seal_no: string | null;
  pickup: string | null;
  dropoff: string | null;
  status: string;
  delivered_at: string | null;
  received_by: string | null;
  pod_note: string | null;
  pod_photo_path: string | null;
  pod_signature_path: string | null;
};

export default async function TripPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile();
  if (profile.role === "workshop" || profile.role === "rr_admin") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const close = t("ui.close", locale);
  const cancel = t("common.cancel", locale);

  const supabase = await createClient();
  const trip = must(
    await supabase
      .from("trips")
      .select("id, farm_id, number, status, machine_id, trailer_id, second_trailer_id, driver_id, driving_session_id, origin, destination, planned_start, started_at, ended_at, opening_reading, closing_reading, notes")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "trip:row",
  ) as {
    id: string; farm_id: string; number: number; status: string; machine_id: string; trailer_id: string | null;
    second_trailer_id: string | null; driver_id: string | null; driving_session_id: string | null;
    origin: string | null; destination: string | null;
    planned_start: string | null; started_at: string | null; ended_at: string | null;
    opening_reading: number | null; closing_reading: number | null; notes: string | null;
  } | null;
  if (!trip) notFound();

  const role = await effectiveFarmRole(trip.farm_id, profile);
  const manager = role === "owner" || role === "manager";
  const canWork = manager || trip.driver_id === profile.id;
  // Trip work is Professional and up (decision 16). Below it, a saved trip is a record to
  // read (decision 37): only a trip already underway may be finished, with its deliveries,
  // and a planned one cancelled. The database holds the same line (20261119090000).
  const tripsOn = await farmAllows(trip.farm_id, "trips", profile);
  const canDeliver = canWork && (tripsOn ? trip.status !== "cancelled" : trip.status === "underway");

  const [jobs, machines, driver, income, expenses] = await Promise.all([
    supabase.from("trip_jobs").select("id, customer, reference, description, weight_kg, passengers, seal_no, pickup, dropoff, status, delivered_at, received_by, pod_note, pod_photo_path, pod_signature_path").eq("trip_id", id).is("deleted_at", null).order("created_at"),
    supabase.from("machines").select("id, name, meter_type, current_reading").in("id", [trip.machine_id, trip.trailer_id, trip.second_trailer_id].filter(Boolean) as string[]),
    trip.driver_id ? supabase.from("users").select("name").eq("id", trip.driver_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    manager ? supabase.from("trip_income").select("amount_cents, invoice_ref").eq("trip_id", id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    manager ? supabase.from("trip_expenses").select("id, kind, amount_cents, note").eq("trip_id", id).order("created_at") : Promise.resolve({ data: [], error: null }),
  ]);
  const jobRows = (must(jobs, "trip:jobs") ?? []) as Job[];
  const machineRows = (must(machines, "trip:machines") ?? []) as { id: string; name: string; meter_type: string | null; current_reading: number | null }[];
  const names = new Map(machineRows.map((m) => [m.id, m.name]));
  // A driver sees only the vehicles assigned to them, so the trailer they are told to hitch
  // read as "-" (6 Dec 2026). The trip itself was read under their own access above, so its
  // trailers' NAMES, and nothing else, are read here for whoever may open the trip.
  const unnamed = [trip.trailer_id, trip.second_trailer_id].filter((m): m is string => !!m && !names.has(m));
  if (unnamed.length > 0) {
    const { data: trailerNames, error: trailerError } = await createServiceClient()
      .from("machines").select("id, name").in("id", unnamed).eq("farm_id", trip.farm_id);
    if (!trailerError) for (const m of (trailerNames ?? []) as { id: string; name: string }[]) names.set(m.id, m.name);
  }
  const vehicleReading = machineRows.find((m) => m.id === trip.machine_id)?.current_reading ?? null;
  // An hour meter says nothing about distance, so only a km reading is held against the plan.
  const kmMeter = machineRows.find((m) => m.id === trip.machine_id)?.meter_type === "km";
  const mapOn = await mapsAvailable(trip.farm_id, profile);
  const driverName = (must(driver, "trip:driver") as { name?: string } | null)?.name ?? null;
  const incomeRow = must(income, "trip:income") as { amount_cents: number; invoice_ref: string | null } | null;
  const expenseRows = (must(expenses, "trip:expenses") ?? []) as { id: string; kind: string; amount_cents: number; note: string | null }[];

  // Proof of delivery is signed for the moment it is read, and never stored as a public link.
  const svc = createServiceClient();
  const paths = jobRows.flatMap((j) => [j.pod_photo_path, j.pod_signature_path].filter(Boolean) as string[]);
  // One request for every photo and signature; one that will not sign is left without a link.
  const signed = (await signedUrlsByPath(svc, "jobcard-photos", paths, 3600)).urls;

  const fields = tripFields(locale);
  // Loads not yet signed off, named in the finish dialog: finishing does not stop anyone
  // signing them off afterwards, but nobody should end a trip without knowing.
  const waiting = jobRows.filter((j) => j.status === "pending");
  const km = tripDistance(trip);
  const expenseTotal = expenseRows.reduce((sum, e) => sum + Number(e.amount_cents), 0);
  const result = tripResultCents(incomeRow ? Number(incomeRow.amount_cents) : null, expenseTotal);
  const label = t("trips.titleOne", locale).replace("{n}", String(trip.number));
  // Directions for a trip still to drive: its planned route when it has one, else its destination.
  const open = trip.status === "planned" || trip.status === "underway";
  const plannedStops = open && mapOn
    ? ((soft(await supabase.from("trip_routes").select("waypoints").eq("trip_id", id).maybeSingle(), "trip:waypoints") as { waypoints: Stop[] } | null)?.waypoints ?? [])
    : [];
  const directions = open ? (googleMapsLink(plannedStops) ?? googleMapsToPlace(trip.destination)) : null;
  const fromTo = (a: string | null, b: string | null) =>
    a && b ? t("trips.routeFromTo", locale).replace("{from}", () => a).replace("{to}", () => b) : (a ?? b);

  return (
    <PageContainer>
      <PageHeader
        back={{ href: mapOn ? `/map/trips/${trip.id}` : "/trips", label: t(mapOn ? "road.backToMap" : "trips.back", locale) }}
        title={label}
        badge={<Badge tone={TRIP_STATUS_TONE[trip.status] ?? "neutral"}>{t(`trips.statusName.${trip.status}`, locale)}</Badge>}
        menu={manager && trip.status === "planned" ? (
          <ActionMenu title={label} label={t("common.actions", locale)} closeLabel={close}>
            <ConfirmDialog
              action={cancelTrip}
              triggerLook="menuItem"
              triggerIcon={<CloseIcon />}
              triggerLabel={t("trips.cancelTrip", locale)}
              title={t("trips.cancelTitle", locale).replace("{n}", String(trip.number))}
              intro={t("trips.cancelIntro", locale)}
              confirmLabel={t("trips.cancelTrip", locale)}
              cancelLabel={t("confirm.keepIt", locale)}
              closeLabel={close}
            >
              <input type="hidden" name="id" value={trip.id} />
            </ConfirmDialog>
          </ActionMenu>
        ) : undefined}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved === "route" ? t("routes.savedFlash", locale) : undefined} />
      {!tripsOn ? (
        <p role="status" className="rounded-xl border border-sand-200 bg-callout-warn-bg p-3 text-sm text-callout-warn-ink">
          {t("trips.historyNotice", locale)}
        </p>
      ) : null}

      <Card>
        <RouteLine from={trip.origin} to={trip.destination} size="lg" labels={{ from: t("trips.from", locale), to: t("trips.to", locale) }} className="mb-4" />
        <FactList>
          <Fact label={t("trips.vehicle", locale)} value={names.get(trip.machine_id) ?? "-"} />
          {trip.trailer_id ? <Fact label={t("trips.trailer", locale)} value={names.get(trip.trailer_id) ?? "-"} /> : null}
          {trip.second_trailer_id ? <Fact label={t("trips.secondTrailer", locale)} value={names.get(trip.second_trailer_id) ?? "-"} /> : null}
          <Fact label={t("trips.driver", locale)} value={driverName ?? "-"} />
          {!trip.origin && !trip.destination ? <Fact label={t("trips.route", locale)} value="-" /> : null}
          {trip.started_at ? <Fact label={t("trips.started", locale)} value={dateTime(trip.started_at, locale)} /> : null}
          {trip.ended_at ? <Fact label={t("trips.ended", locale)} value={dateTime(trip.ended_at, locale)} /> : null}
          {km != null ? <Fact label={t("trips.distance", locale)} value={`${num(km)} ${t(kmMeter ? "machine.kmShort" : "machine.hrs", locale)}`} /> : null}
          {trip.notes ? <Fact label={t("trips.notes", locale)} value={trip.notes} /> : null}
        </FactList>

        {/* Start and finish are dialogs (6 Dec 2026). They sat on the card as a box and a
            button, so one tap, even one that landed there while the page was still arriving,
            ended a trip with no closing reading and its loads still waiting. */}
        <div className="mt-4 flex flex-wrap gap-2 empty:hidden max-sm:[&>a]:flex-1">
        {canWork && tripsOn && trip.status === "planned" ? (
          <div className="max-sm:basis-full">
            <DialogForm trigger={t("trips.start", locale)} triggerVariant="primary" triggerFullWidth title={t("trips.start", locale)} description={label} closeLabel={close} size="md">
              <form action={startTrip}>
                <input type="hidden" name="id" value={trip.id} />
                <DialogFields columns={1}>
                  <Field label={t("trips.openingReading", locale)} htmlFor="t_open" hint={vehicleReading != null ? t("trips.openingReadingHint", locale) : undefined}>
                    <Input id="t_open" name="reading" inputMode="decimal" defaultValue={vehicleReading ?? ""} />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancel}>
                  <SubmitButton variant="primary">{t("trips.start", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          </div>
        ) : null}
        {canWork && trip.status === "underway" ? (
          <div className="max-sm:basis-full">
            <DialogForm trigger={t("trips.finish", locale)} triggerVariant="primary" triggerFullWidth title={t("trips.finish", locale)} description={label} closeLabel={close} size="md">
              <form action={finishTrip}>
                <input type="hidden" name="id" value={trip.id} />
                <DialogFields columns={1}>
                  {waiting.length > 0 ? (
                    <p role="status" className="rounded-xl border border-sand-200 bg-callout-warn-bg p-3 text-sm text-callout-warn-ink">
                      {t("trips.finishWaiting", locale).replace("{loads}", waiting.map((j) => j.customer).join(", "))}
                    </p>
                  ) : null}
                  <Field label={t("trips.closingReading", locale)} htmlFor="t_close" required={trip.opening_reading != null} hint={t("trips.closingReadingHint", locale)}>
                    <Input id="t_close" name="reading" inputMode="decimal" required={trip.opening_reading != null} />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancel}>
                  <SubmitButton variant="primary">{t("trips.finish", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          </div>
        ) : null}
        {directions && canWork ? (
          <a href={directions} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary" })}>
            <NavigateIcon aria-hidden className="text-base" /> {t("driveHub.directions", locale)}
          </a>
        ) : null}
        {mapOn && open ? (
          <Link href={`/map/trips/${trip.id}`} className={buttonVariants({ variant: "secondary" })}>
            <PinIcon aria-hidden className="text-base" /> {t("driveHub.seeRouteShort", locale)}
          </Link>
        ) : null}
        </div>
      </Card>

      {mapOn
        ? <TripRouteCard trip={trip} viewerId={profile.id} manager={manager} kmMeter={kmMeter} locale={locale} directionsAbove={!!directions && canWork} />
        : <TripSavedTracking trip={trip} locale={locale} />}

      <Card>
        <CardHeader
          action={
            manager && tripsOn && trip.status !== "completed" && trip.status !== "cancelled" ? (
              <DialogForm trigger={t("trips.addLoad", locale)} triggerVariant="secondary" title={t("trips.addLoad", locale)} closeLabel={close}>
                <form action={addTripJob}>
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <DialogFields>
                    <Field label={t("trips.customer", locale)} htmlFor="j_customer" required>
                      <Input id="j_customer" name="customer" required maxLength={200} />
                    </Field>
                    <Field label={t("trips.reference", locale)} htmlFor="j_ref">
                      <Input id="j_ref" name="reference" maxLength={100} />
                    </Field>
                    <Field label={t("trips.pickup", locale)} htmlFor="j_pick">
                      <Input id="j_pick" name="pickup" maxLength={200} />
                    </Field>
                    <Field label={t("trips.dropoff", locale)} htmlFor="j_drop">
                      <Input id="j_drop" name="dropoff" maxLength={200} />
                    </Field>
                    {fields.goods ? (
                      <DialogPair>
                        <Field label={t("trips.weight", locale)} htmlFor="j_weight">
                          <Input id="j_weight" name="weight_kg" inputMode="decimal" />
                        </Field>
                        <Field label={t("trips.seal", locale)} htmlFor="j_seal">
                          <Input id="j_seal" name="seal_no" maxLength={100} />
                        </Field>
                      </DialogPair>
                    ) : null}
                    {fields.passengers ? (
                      <Field label={t("trips.passengers", locale)} htmlFor="j_pax">
                        <Input id="j_pax" name="passengers" inputMode="numeric" />
                      </Field>
                    ) : null}
                    <div className="sm:col-span-2">
                      <Field label={t("trips.description", locale)} htmlFor="j_desc">
                        <Textarea id="j_desc" name="description" rows={2} maxLength={1000} />
                      </Field>
                    </div>
                  </DialogFields>
                  <DialogActions cancelLabel={cancel}>
                    <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            ) : undefined
          }
        >
          <CardTitle>{t("trips.loads", locale)}</CardTitle>
        </CardHeader>

        {jobRows.length === 0 ? <p className="text-sm text-sand-500">{t("trips.noLoads", locale)}</p> : null}
        <ul className="flex flex-col divide-y divide-edge-soft">
          {jobRows.map((j) => (
            <li key={j.id} className="py-4 first:pt-1 last:pb-0">
              <RowHead
                badges={
                  <Badge tone={j.status === "delivered" ? "ok" : j.status === "failed" ? "danger" : "neutral"}>
                    {t(`trips.jobStatus.${j.status}`, locale)}
                  </Badge>
                }
              >
                <p className="break-words font-semibold text-ink">{j.customer}</p>
                {fromTo(j.pickup, j.dropoff) ? <p className="mt-0.5 break-words text-sm text-ink-muted">{fromTo(j.pickup, j.dropoff)}</p> : null}
              </RowHead>
              <RowFacts items={[
                { label: t("trips.reference", locale), value: j.reference },
                { label: t("trips.weightShort", locale), value: j.weight_kg != null ? `${num(Number(j.weight_kg))} kg` : null },
                { label: t("trips.passengers", locale), value: j.passengers != null ? num(j.passengers) : null },
                { label: t("trips.seal", locale), value: j.seal_no },
              ]} />
              {j.description ? <p className="mt-2 break-words text-sm text-ink-muted">{j.description}</p> : null}

              {j.status !== "pending" ? (
                <div className="mt-2 text-sm text-sand-700">
                  <p>
                    {j.received_by ? t("trips.receivedBy", locale).replace("{name}", () => j.received_by ?? "") : null}{" "}
                    {j.delivered_at ? dateTime(j.delivered_at, locale) : null}
                  </p>
                  {j.pod_note ? <p className="break-words">{j.pod_note}</p> : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[j.pod_photo_path, j.pod_signature_path].map((path) =>
                      path && signed.get(path) ? (
                        <a key={path} href={signed.get(path)} target="_blank" rel="noopener noreferrer">
                          <Image src={signed.get(path) as string} alt={t("trips.proof", locale)} width={160} height={110} unoptimized className="h-24 w-auto rounded-lg border border-sand-200" />
                        </a>
                      ) : null,
                    )}
                  </div>
                </div>
              ) : canDeliver ? (
                <div className="mt-3">
                <DialogForm trigger={t("trips.signOff", locale)} triggerVariant={trip.status === "underway" ? "secondary" : "primary"} triggerFullWidth title={t("trips.signOff", locale)} description={j.customer} closeLabel={close} size="md">
                  <form action={deliverTripJob}>
                    <input type="hidden" name="job_id" value={j.id} />
                    <input type="hidden" name="trip_id" value={trip.id} />
                    <input type="hidden" name="farm_id" value={trip.farm_id} />
                    <DialogFields columns={1}>
                      <Field label={t("trips.outcome", locale)} htmlFor={`o_${j.id}`}>
                        <Select id={`o_${j.id}`} name="outcome" defaultValue="delivered">
                          <option value="delivered">{t("trips.jobStatus.delivered", locale)}</option>
                          <option value="failed">{t("trips.jobStatus.failed", locale)}</option>
                        </Select>
                      </Field>
                      <Field label={t("trips.receiverName", locale)} htmlFor={`r_${j.id}`}>
                        <Input id={`r_${j.id}`} name="received_by" maxLength={200} />
                      </Field>
                      <Field label={t("trips.photo", locale)} htmlFor={`p_${j.id}`}>
                        {/* Straight to Storage (reduced unless kept); the form sends its upload id. */}
                        <UploadField
                          locale={locale}
                          accept="photo"
                          capture
                          uploadLabel="pod"
                          finish="caller"
                          scope={`trip-pod:${j.id}`}
                          target={{ kind: "trip_job", id: j.id, farmId: trip.farm_id }}
                        />
                      </Field>
                      <SignaturePad name="signature" clearLabel={t("trips.signatureClear", locale)} hint={t("trips.signatureHint", locale)} />
                      <Field label={t("trips.note", locale)} htmlFor={`n_${j.id}`}>
                        <Textarea id={`n_${j.id}`} name="note" rows={2} maxLength={1000} />
                      </Field>
                    </DialogFields>
                    <DialogActions cancelLabel={cancel}>
                      <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {manager ? (
        <Card>
          <CardHeader><CardTitle>{t("trips.money", locale)}</CardTitle></CardHeader>
          <FactList>
            <Fact label={t("trips.income", locale)} value={incomeRow ? rands(Number(incomeRow.amount_cents)) : "-"} />
            {incomeRow?.invoice_ref ? <Fact label={t("trips.invoiceRef", locale)} value={incomeRow.invoice_ref} /> : null}
            <Fact label={t("trips.expenses", locale)} value={rands(expenseTotal)} />
            {/* The result is the plan's trip finance (decision 16): not shown on a lower plan. */}
            {tripsOn ? (
              <Fact
                label={t("trips.result", locale)}
                value={result == null ? t("trips.resultUnknown", locale) : rands(result)}
              />
            ) : null}
          </FactList>
          {expenseRows.length > 0 ? (
            <ul className="mt-3 flex flex-col divide-y divide-edge-soft border-t border-edge-soft">
              {expenseRows.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{t(`trips.expenseKind.${e.kind}`, locale)}</span>
                    {e.note ? <span className="block break-words text-xs text-ink-muted">{e.note}</span> : null}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums text-ink">{rands(Number(e.amount_cents))}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {tripsOn ? (
          <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:flex-1">
            <DialogForm trigger={t("trips.setIncome", locale)} triggerVariant="secondary" title={t("trips.setIncome", locale)} closeLabel={close} size="md">
              <form action={saveTripIncome}>
                <input type="hidden" name="trip_id" value={trip.id} />
                <DialogFields columns={1}>
                  <Field label={t("trips.amount", locale)} htmlFor="i_amount" required>
                    <Input id="i_amount" name="amount" inputMode="decimal" required defaultValue={incomeRow ? String(Number(incomeRow.amount_cents) / 100) : ""} />
                  </Field>
                  <Field label={t("trips.invoiceRef", locale)} htmlFor="i_ref">
                    <Input id="i_ref" name="invoice_ref" maxLength={100} defaultValue={incomeRow?.invoice_ref ?? ""} />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancel}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
            <DialogForm trigger={t("trips.addExpense", locale)} triggerVariant="secondary" title={t("trips.addExpense", locale)} closeLabel={close} size="md">
              <form action={addTripExpense}>
                <input type="hidden" name="trip_id" value={trip.id} />
                <DialogFields columns={1}>
                  <Field label={t("trips.expenseType", locale)} htmlFor="e_kind">
                    <Select id="e_kind" name="kind" defaultValue="toll">
                      {EXPENSE_KINDS.map((k) => (
                        <option key={k} value={k}>{t(`trips.expenseKind.${k}`, locale)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("trips.amount", locale)} htmlFor="e_amount" required>
                    <Input id="e_amount" name="amount" inputMode="decimal" required />
                  </Field>
                  <Field label={t("trips.note", locale)} htmlFor="e_note">
                    <Input id="e_note" name="note" maxLength={500} />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancel}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          </div>
          ) : null}
        </Card>
      ) : null}
    </PageContainer>
  );
}
