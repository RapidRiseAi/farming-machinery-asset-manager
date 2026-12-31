import { shownNumber, type DocLineKind, type DocStatus } from "@/lib/partner-docs";
import { errorMessage } from "@/lib/errors";
import { notFound, redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { shortDate, vatPercent } from "@/lib/format";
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
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { TrashIcon, PauseIcon, PlayIcon } from "@/components/ui/icons";
import {
  updateSchedule, addScheduleLine, updateScheduleLine, removeScheduleLine,
  toggleSchedule, runScheduleNow, deleteSchedule,
} from "../actions";
import { must, mustAll } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";
import { qtyText } from "@/lib/num";
import { LineMenu } from "@/components/documents/line-menu";
import { AddLines } from "@/components/documents/add-lines";
import { ActionMenu } from "@/components/ui/action-menu";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { keepWords } from "@/components/ui/keep-words";
import { Sum, SumRow } from "@/components/ui/sum";
import { amountBox } from "@/lib/typed-number";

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
      .select("id, sort_order, kind, part_no, description, qty, unit_price_cents, discount_cents")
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
    // Who it bills, by name: the page said what and when, never to whom.
    schedule.farm_id
      ? supabase.from("farms").select("name").eq("id", schedule.farm_id).maybeSingle()
      : schedule.partner_client_id
        ? supabase.from("partner_clients").select("name").eq("id", schedule.partner_client_id).maybeSingle()
        : Promise.resolve({ data: { name: schedule.bill_to_name }, error: null }),
  ]);
  // The lines are what each invoice bills, and the raised document is the proof the schedule
  // works: a failed read of either is the error screen, not "no lines" or "never raised".
  mustAll(results, "recurring:detail-parts");
  const [{ data: lineData }, { data: raisedData }, { data: vehicleData }, { data: whoData }] = results;
  const who = (whoData as { name: string | null } | null)?.name ?? null;
  type Vehicle = { id: string; name: string; reg_no: string | null; deleted_at: string | null };
  const clientVehicles = (vehicleData ?? []) as Vehicle[];
  // Offer the vehicles still on the client's record, and keep the one the schedule names.
  const vehicleChoices = clientVehicles.filter((v) => !v.deleted_at || v.id === schedule.partner_client_vehicle_id);
  const namedVehicle = clientVehicles.find((v) => v.id === schedule.partner_client_vehicle_id) ?? null;
  const vehicleLabel = (v: Vehicle) => (v.reg_no ? `${v.name} · ${v.reg_no}` : v.name);

  type Line = ScheduleLine & { kind: DocLineKind; part_no: string | null };
  const lines = (lineData ?? []) as Line[];
  const netCents = scheduleNetCents(lines, schedule.discount_cents);
  const totalCents = scheduleTotalCents(lines, schedule.vat_rate_bps, schedule.discount_cents);
  const live = isLive(schedule);

  // Only the document this schedule last raised (`last_document_id`).
  const raised = (raisedData ?? []) as { id: string; number: string; status: DocStatus; issue_date: string; total_cents: number }[];

  const owner = { name: "schedule_id" as const, id: schedule.id };
  const scheduleId = <input type="hidden" name="schedule_id" value={schedule.id} />;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  return (
    <PageContainer>
      <PageHeader
        title={schedule.name}
        back={{ href: backHref(sp.from, "/recurring"), label: t("recurring.title", locale) }}
        badge={
          !live ? <Badge tone="warning">{t("recurring.pausedBadge", locale)}</Badge>
          : schedule.auto_send ? <Badge tone="info">{t("recurring.autoSendBadge", locale)}</Badge>
          : undefined
        }
        meta={[who, t(`cadence.${schedule.cadence}`, locale)].filter(Boolean).join(" · ")}
        menu={
          <ActionMenu title={schedule.name} label={t("nav.more", locale)} closeLabel={closeLabel}>
            <form action={toggleSchedule}>
              {scheduleId}
              <input type="hidden" name="active" value={schedule.active ? "0" : "1"} />
              <SubmitButton look="menuItem" leftIcon={schedule.active ? <PauseIcon /> : <PlayIcon />}>{t(schedule.active ? "recurring.pause" : "recurring.resume", locale)}</SubmitButton>
            </form>
            <ConfirmDialog
              action={deleteSchedule}
              triggerLook="menuItem"
              triggerLabel={t("common.remove", locale)}
              triggerIcon={<TrashIcon />}
              title={t("recurring.deleteTitle", locale)}
              intro={schedule.name}
              consequences={[t("recurring.deleteConsequence", locale)]}
              confirmLabel={t("common.remove", locale)}
              cancelLabel={cancelLabel}
              closeLabel={closeLabel}
            >
              {scheduleId}
            </ConfirmDialog>
          </ActionMenu>
        }
        actions={lines.length > 0 ? (
          <ConfirmDialog
            action={runScheduleNow}
            triggerLabel={t("recurring.runNow", locale)}
            triggerVariant="primary"
            tone="brand"
            title={t("recurring.runNowTitle", locale)}
            intro={t("recurring.runNowBody", locale)}
            facts={[{ label: t("recurring.eachTime", locale), value: rands(totalCents) }]}
            consequences={[
              schedule.auto_send ? t("recurring.runNowSends", locale) : t("recurring.runNowDrafts", locale),
              t("recurring.runNowIdempotent", locale),
            ]}
            confirmLabel={t("recurring.runNow", locale)}
            cancelLabel={cancelLabel}
            closeLabel={closeLabel}
          >
            {scheduleId}
          </ConfirmDialog>
        ) : undefined}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved || sp.added ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.raised ? t("recurring.raisedFlash", locale) : undefined} />
      <Flash tone="info" message={sp.nothing ? t("recurring.nothingFlash", locale) : undefined} />

      <Card>
        <CardHeader><CardTitle>{t("recurring.whatItBills", locale)}</CardTitle></CardHeader>

        {lines.length === 0 ? (
          <p className="mb-4 text-sm text-ink-muted">{t("recurring.noLines", locale)}</p>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-edge-soft">
              {lines.map((l) => (
                <li key={l.id} className="flex items-start gap-3 py-3 text-sm first:pt-0">
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium text-ink">{keepWords(l.description)}</p>
                    <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                      {keepWords([`${qtyText(l.qty)} × ${rands(l.unit_price_cents)}`, l.part_no].filter(Boolean).join(" · "))}
                    </p>
                  </div>
                  <p className="shrink-0 font-medium tabular-nums text-ink">{rands(scheduleNetCents([l]))}</p>
                  <LineMenu line={l} owner={owner} update={updateScheduleLine} remove={removeScheduleLine} vat={schedule.vat_rate_bps > 0} locale={locale} />
                </li>
              ))}
            </ul>
            <Sum className="mb-4 ml-auto border-t border-sand-200 pt-3 sm:max-w-xs">
              {schedule.vat_rate_bps > 0 || schedule.discount_cents > 0 ? (
                <SumRow label={t(schedule.vat_rate_bps > 0 ? "doc.subtotal" : "doc.subtotalNoVat", locale)}>{rands(scheduleNetCents(lines))}</SumRow>
              ) : null}
              {schedule.discount_cents > 0 ? <SumRow label={t("doc.discount", locale)}>{lessRands(schedule.discount_cents)}</SumRow> : null}
              {schedule.vat_rate_bps > 0 ? (
                <SumRow label={`${t("doc.vat", locale)} (${vatPercent(schedule.vat_rate_bps)})`}>{rands(totalCents - netCents)}</SumRow>
              ) : null}
              <SumRow total={schedule.vat_rate_bps > 0 || schedule.discount_cents > 0} strong label={t("recurring.eachTime", locale)}>{rands(totalCents)}</SumRow>
            </Sum>
          </>
        )}
        <AddLines owner={owner} action={addScheduleLine} requestAction="recurring:add-line" vatRateBps={schedule.vat_rate_bps} first={lines.length === 0} locale={locale} />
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
              title={t("recurring.editTitle", locale)}
              closeLabel={closeLabel}
              size="md"
            >
              <form action={updateSchedule}>
                {scheduleId}
                <DialogFields columns={1}>
                  <TextField name="name" label={t("recurring.name", locale)} defaultValue={schedule.name} required />
                  <TextField name="subject" label={t("recurring.subject", locale)} defaultValue={schedule.subject ?? ""} />
                  <SelectField name="cadence" label={t("recurring.howOften", locale)} defaultValue={schedule.cadence}>
                    {CADENCES.map((c) => (
                      <option key={c} value={c}>{t(`cadence.${c}`, locale)}</option>
                    ))}
                  </SelectField>
                  <DialogPair>
                    <TextField name="next_issue_date" type="date" label={t("recurring.nextIssue", locale)} defaultValue={schedule.next_issue_date} />
                    <TextField name="ends_on" type="date" label={t("recurring.endsOn", locale)} defaultValue={schedule.ends_on ?? ""} />
                  </DialogPair>
                  <TextField
                    name="discount" inputMode="decimal" label={t("recurring.discount", locale)}
                    defaultValue={schedule.discount_cents > 0 ? amountBox(schedule.discount_cents) : ""}
                  />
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
                <DialogActions cancelLabel={cancelLabel}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("recurring.whenTitle", locale)}</CardTitle>
        </CardHeader>
        <FactList>
          <Fact
            label={t("recurring.nextIssue", locale)}
            value={live ? shortDate(schedule.next_issue_date, locale) : t("recurring.stopped", locale)}
            hint={live ? t("recurring.thenDate", locale).replace("{date}", shortDate(advanceByCadence(schedule.next_issue_date, schedule.cadence), locale)) : undefined}
            wide
          />
          {schedule.ends_on ? <Fact label={t("recurring.endsOn", locale)} value={shortDate(schedule.ends_on, locale)} /> : null}
          <Fact label={t("recurring.autoSend", locale)} value={t(schedule.auto_send ? "common.yes" : "common.no", locale)} />
          {schedule.partner_client_id ? (
            <Fact
              label={t("doc.forVehicle", locale)}
              value={namedVehicle ? vehicleLabel(namedVehicle) : t("doc.noVehicle", locale)}
              muted={!namedVehicle}
            />
          ) : null}
          {schedule.notes ? <Fact label={t("doc.notes", locale)} value={schedule.notes} wide /> : null}
        </FactList>
      </Card>

      {raised.length > 0 ? (
        <section data-span="full" className="flex flex-col gap-3">
          <ListHeading>{t("recurring.raisedTitle", locale)}</ListHeading>
          <RowList>
            {raised.map((d) => (
              <LinkRow
                key={d.id}
                href={`/documents/${d.id}?from=/recurring/${schedule.id}`}
                title={shownNumber(d.number, t("doc.unnumberedShort", locale))}
                figure={rands(d.total_cents)}
                badges={<DocStatusBadge value={d.status} locale={locale} />}
                meta={shortDate(d.issue_date, locale)}
              />
            ))}
          </RowList>
        </section>
      ) : null}
    </PageContainer>
  );
}
