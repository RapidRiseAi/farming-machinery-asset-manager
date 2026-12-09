import Link from "next/link";
import { shownNumber } from "@/lib/partner-docs";
import { errorMessage } from "@/lib/errors";
import { notFound, redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import {
  CADENCES, advanceByCadence, scheduleNetCents, scheduleTotalCents, isLive,
  type Schedule, type ScheduleLine,
} from "@/lib/recurring";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { TextField, SelectField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Fact, FactList } from "@/components/ui/facts";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { TrashIcon } from "@/components/ui/icons";
import { RequestIdInput } from "@/components/ui/request-id-input";
import {
  updateSchedule, addScheduleLine, removeScheduleLine,
  toggleSchedule, runScheduleNow, deleteSchedule,
} from "../actions";
import { must, mustAll } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";

export const dynamic = "force-dynamic";

/** One standing invoice: what it bills, who it bills, and when it next goes out. */
export default async function SchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect("/documents");
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  const supabase = await createClient();
  const data = must(
    await supabase.from("recurring_invoices").select("*").eq("id", id).is("deleted_at", null).maybeSingle(),
    "recurring:detail",
  );
  const schedule = data as Schedule | null;
  if (!schedule) notFound();

  const results = await Promise.all([
    supabase
      .from("recurring_invoice_lines")
      .select("id, sort_order, description, qty, unit_price_cents, discount_cents")
      .eq("recurring_id", id)
      .is("deleted_at", null)
      .order("sort_order"),
    // What this schedule has actually produced. The proof that it is working, and the
    // first place to look when a partner thinks it is not. Only the one document
    // `last_document_id` names: this read the workshop's latest 200 documents to keep one.
    schedule.last_document_id
      ? supabase
          .from("partner_documents")
          .select("id, number, status, issue_date, total_cents")
          .eq("workshop_id", workshop.id)
          .eq("id", schedule.last_document_id)
          .is("deleted_at", null)
      : Promise.resolve({ data: [], error: null }),
    // The client's vehicles, so the schedule can name the one it bills for (20261209190000).
    schedule.partner_client_id
      ? supabase
          .from("partner_client_vehicles")
          .select("id, name, reg_no, deleted_at")
          .eq("client_id", schedule.partner_client_id)
          .order("name")
      : Promise.resolve({ data: [], error: null }),
  ]);
  // The lines are what each invoice bills, and the raised document is the proof the schedule
  // works: a failed read of either is the error screen, not "no lines" or "never raised".
  mustAll(results, "recurring:detail-parts");
  const [{ data: lineData }, { data: raisedData }, { data: vehicleData }] = results;
  type Vehicle = { id: string; name: string; reg_no: string | null; deleted_at: string | null };
  const clientVehicles = (vehicleData ?? []) as Vehicle[];
  // Offer the vehicles still on the client's record, and keep the one the schedule names.
  const vehicleChoices = clientVehicles.filter((v) => !v.deleted_at || v.id === schedule.partner_client_vehicle_id);
  const namedVehicle = clientVehicles.find((v) => v.id === schedule.partner_client_vehicle_id) ?? null;
  const vehicleLabel = (v: Vehicle) => (v.reg_no ? `${v.name} · ${v.reg_no}` : v.name);

  const lines = (lineData ?? []) as ScheduleLine[];
  const netCents = scheduleNetCents(lines);
  const totalCents = scheduleTotalCents(lines, schedule.vat_rate_bps);
  const live = isLive(schedule);

  // Only the document this schedule last raised (`last_document_id`).
  const raised = (raisedData ?? []) as { id: string; number: string; status: string; issue_date: string; total_cents: number }[];

  return (
    <PageContainer>
      <PageHeader
        title={schedule.name}
        back={{ href: backHref(sp.from, "/recurring"), label: t("recurring.title", locale) }}
        badge={
          <>
            <Badge tone="neutral">{t(`cadence.${schedule.cadence}`, locale)}</Badge>
            {schedule.auto_send ? <Badge tone="info">{t("recurring.autoSendBadge", locale)}</Badge> : null}
            {!live ? <Badge tone="warning">{t("recurring.pausedBadge", locale)}</Badge> : null}
          </>
        }
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved || sp.added ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.raised ? t("recurring.raisedFlash", locale) : undefined} />
      <Flash tone="info" message={sp.nothing ? t("recurring.nothingFlash", locale) : undefined} />

      <Card>
        <CardHeader><CardTitle>{t("recurring.whatItBills", locale)}</CardTitle></CardHeader>

        {lines.length === 0 ? (
          <p className="mb-3 text-sm text-status-due">{t("recurring.noLines", locale)}</p>
        ) : (
          <ul className="mb-3 flex flex-col divide-y divide-sand-100 text-sm">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="text-sand-900">{l.description}</span>
                <span className="text-sand-500">× {l.qty}</span>
                <span className="ml-auto tabular-nums text-sand-800">{rands(l.unit_price_cents)}</span>
                <ConfirmDialog
                  action={removeScheduleLine}
                  triggerLabel={t("common.remove", locale)}
                  triggerIcon={<TrashIcon />}
                  triggerVariant="ghost"
                  triggerSize="sm"
                  title={t("recurring.removeLineTitle", locale)}
                  intro={l.description}
                  confirmLabel={t("common.remove", locale)}
                  cancelLabel={t("common.cancel", locale)}
                  closeLabel={t("ui.close", locale)}
                >
                  <input type="hidden" name="schedule_id" value={schedule.id} />
                  <input type="hidden" name="line_id" value={l.id} />
                </ConfirmDialog>
              </li>
            ))}
          </ul>
        )}

        <dl className="mb-3 grid grid-cols-2 gap-x-6 gap-y-1 border-t border-sand-200 pt-2 text-sm sm:max-w-xs">
          <dt className="text-sand-600">{t("doc.subtotal", locale)}</dt>
          <dd className="text-right tabular-nums text-sand-900">{rands(netCents)}</dd>
          <dt className="font-medium text-sand-800">{t("recurring.eachTime", locale)}</dt>
          <dd className="text-right font-semibold tabular-nums text-sand-900">{rands(totalCents)}</dd>
        </dl>

        <form action={addScheduleLine} className="flex flex-col gap-3 border-t border-sand-100 pt-3">
          <RequestIdInput action="recurring:add-line" />
          <input type="hidden" name="schedule_id" value={schedule.id} />
          <input type="hidden" name="sort_order" value={lines.length} />
          <div className="grid gap-3 sm:grid-cols-3">
            <TextField name="description" label={t("recurring.lineDescription", locale)} required className="sm:col-span-2" />
            <TextField name="unit_price" inputMode="decimal" label={t("recurring.linePrice", locale)} required />
          </div>
          <Checkbox name="incl_vat" defaultChecked label={t("recurring.priceInclVat", locale)} />
          <SubmitButton variant="secondary" className="self-start">{t("recurring.addLine", locale)}</SubmitButton>
        </form>
      </Card>

      <Card>
        <CardHeader
          action={
            /* The schedule's own settings were eight controls open on a card whose
               heading is a sentence about when the next invoice goes out. That sentence
               is the answer somebody came for; changing the cadence is the rare act. */
            <DialogForm
              trigger={t("common.edit", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("recurring.whenTitle", locale)}
              description={schedule.name}
              closeLabel={t("ui.close", locale)}
              size="md"
            >
              <form action={updateSchedule}>
                <input type="hidden" name="schedule_id" value={schedule.id} />
                <DialogFields columns={1}>
                  <TextField name="name" label={t("recurring.name", locale)} defaultValue={schedule.name} required />
                  <TextField name="subject" label={t("recurring.subject", locale)} defaultValue={schedule.subject ?? ""} />
                  <SelectField name="cadence" label={t("recurring.howOften", locale)} defaultValue={schedule.cadence}>
                    {CADENCES.map((c) => (
                      <option key={c} value={c}>{t(`cadence.${c}`, locale)}</option>
                    ))}
                  </SelectField>
                  <TextField name="next_issue_date" type="date" label={t("recurring.nextIssue", locale)} defaultValue={schedule.next_issue_date} />
                  <TextField name="ends_on" type="date" label={t("recurring.endsOn", locale)} defaultValue={schedule.ends_on ?? ""} />
                  {schedule.partner_client_id ? (
                    <SelectField name="partner_client_vehicle_id" label={t("doc.forVehicle", locale)} defaultValue={schedule.partner_client_vehicle_id ?? ""}>
                      <option value="">{t("doc.noVehicle", locale)}</option>
                      {vehicleChoices.map((v) => (
                        <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>
                      ))}
                    </SelectField>
                  ) : null}
                  <TextareaField name="notes" rows={2} label={t("recurring.notes", locale)} defaultValue={schedule.notes ?? ""} />
                  <Checkbox
                    name="auto_send"
                    defaultChecked={schedule.auto_send}
                    label={t("recurring.autoSend", locale)}
                    hint={t("recurring.autoSendHint", locale)}
                  />
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("recurring.whenTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="text-sm text-sand-600">
          {live
            ? `${t("recurring.nextOn", locale)} ${shortDate(schedule.next_issue_date, locale)} · ${t("recurring.thenPreview", locale)} ${shortDate(advanceByCadence(schedule.next_issue_date, schedule.cadence), locale)}`
            : t("recurring.stopped", locale)}
        </p>
        <FactList className="mt-3">
          <Fact label={t("recurring.howOften", locale)} value={t(`cadence.${schedule.cadence}`, locale)} />
          <Fact label={t("recurring.nextIssue", locale)} value={shortDate(schedule.next_issue_date, locale)} />
          <Fact
            label={t("recurring.endsOn", locale)}
            value={schedule.ends_on ? shortDate(schedule.ends_on, locale) : t("settings.notSet", locale)}
            muted={!schedule.ends_on}
          />
          <Fact label={t("recurring.autoSend", locale)} value={t(schedule.auto_send ? "common.yes" : "common.no", locale)} />
          {schedule.partner_client_id ? (
            <Fact
              label={t("doc.forVehicle", locale)}
              value={namedVehicle ? vehicleLabel(namedVehicle) : t("doc.noVehicle", locale)}
              muted={!namedVehicle}
            />
          ) : null}
        </FactList>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("recurring.controlsTitle", locale)}</CardTitle></CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          {lines.length > 0 ? (
            <ConfirmDialog
              action={runScheduleNow}
              triggerLabel={t("recurring.runNow", locale)}
              triggerVariant="primary"
              triggerSize="sm"
              tone="brand"
              title={t("recurring.runNowTitle", locale)}
              intro={t("recurring.runNowBody", locale)}
              facts={[{ label: t("recurring.eachTime", locale), value: rands(totalCents) }]}
              consequences={[
                schedule.auto_send ? t("recurring.runNowSends", locale) : t("recurring.runNowDrafts", locale),
                t("recurring.runNowIdempotent", locale),
              ]}
              confirmLabel={t("recurring.runNow", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="schedule_id" value={schedule.id} />
            </ConfirmDialog>
          ) : null}

          <form action={toggleSchedule}>
            <input type="hidden" name="schedule_id" value={schedule.id} />
            <input type="hidden" name="active" value={schedule.active ? "0" : "1"} />
            <SubmitButton variant="secondary" size="sm">
              {schedule.active ? t("recurring.pause", locale) : t("recurring.resume", locale)}
            </SubmitButton>
          </form>

          <ConfirmDialog
            action={deleteSchedule}
            triggerLabel={t("common.remove", locale)}
            triggerIcon={<TrashIcon />}
            triggerVariant="ghost"
            triggerSize="sm"
            title={t("recurring.deleteTitle", locale)}
            intro={schedule.name}
            consequences={[t("recurring.deleteConsequence", locale)]}
            confirmLabel={t("common.remove", locale)}
            cancelLabel={t("common.cancel", locale)}
            closeLabel={t("ui.close", locale)}
          >
            <input type="hidden" name="schedule_id" value={schedule.id} />
          </ConfirmDialog>
        </div>
      </Card>

      {raised.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("recurring.raisedTitle", locale)}</CardTitle></CardHeader>
          <ul className="flex flex-col divide-y divide-sand-100 text-sm">
            {raised.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                <Link href={`/documents/${d.id}`} className="focus-ring rounded font-medium text-brand-ink underline-offset-2 hover:underline">
                  {shownNumber(d.number, t("doc.unnumberedShort", locale))}
                </Link>
                <span className="text-sand-500">{shortDate(d.issue_date, locale)}</span>
                <span className="ml-auto tabular-nums text-sand-900">{rands(d.total_cents)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </PageContainer>
  );
}
