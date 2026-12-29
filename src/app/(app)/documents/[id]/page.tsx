import Link from "next/link";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { Photo } from "@/components/ui/photo";
import { notFound, redirect } from "next/navigation";
import { requireProfile, currentWorkshop, homePathFor } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { CorrectionPanel, type CreditNoteRef } from "@/components/documents/correction-panel";
import { EmailDocument, type EmailAttempt } from "@/components/documents/email-document";
import { ReviseDocument } from "@/components/documents/revise-document";
import { RevisionHistory, type Revision } from "@/components/documents/revision-history";
import { num, shortDate, todayLocal, vatPercent } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { brandingFrom, brandingOf, onBrand } from "@/lib/branding";
import { signedBrandingUrl, signedDocUrl } from "@/lib/partner-media";
import { resolveLayout, documentTitle, cellPadding } from "@/lib/doc-layout";
import { invoiceInCreditCents, invoiceOwedCents, isUnnumbered, outstandingCents, shownNumber, isEditable, type BillTo, type DocKind, type DocStatus, type DocSource, type DocLine } from "@/lib/partner-docs";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, TextField, TextareaField, SelectField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { Badge } from "@/components/ui/badge";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TrashIcon, DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { Fact, FactList } from "@/components/ui/facts";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import {
  addDocumentLine, removeDocumentLine, updateDocumentLine, updateDocument, sendDocument,
  convertQuoteToInvoice, acceptDocument, declineDocument, recordPayment,
  removePayment, deleteDraft, recordRefund,
} from "../actions";
import { DeclineQuote } from "@/components/partner/decline-quote";
import { BillInStages, type QuoteBilling } from "@/components/documents/bill-in-stages";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { errorMessage } from "@/lib/errors";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";
import { RowHead } from "@/components/ui/row-head";
import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * One quote or invoice, as both sides see it (F14c/F14d).
 *
 * The document itself renders identically for the partner and the farmer, same
 * letterhead, same lines, same totals, because a disagreement about what was sent is
 * the one thing a system like this must never cause. What differs is the row of actions
 * beneath it: the partner edits a draft, sends, converts and cancels; the farmer accepts,
 * declines and pays.
 *
 * RLS decides visibility; this page only decides what to offer.
 */

/** What the send button says, per kind (a credit note's used to say "Send the invoice"). */
const SEND_KEY: Record<DocKind, string> = {
  quote: "doc.sendQuote",
  invoice: "doc.sendInvoice",
  credit_note: "doc.sendCreditNote",
  debit_note: "doc.sendDebitNote",
};

type Doc = BillTo & {
  id: string; farm_id: string | null; partner_client_id: string | null;
  corrects_document_id: string | null; void_reason: string | null; revision: number;
  written_off_reason: string | null;
  billing_stage: "deposit" | "progress" | "final" | null; stage_label: string | null;
  workshop_id: string; machine_id: string | null; partner_client_vehicle_id: string | null;
  work_request_id: string | null; quote_id: string | null;
  kind: DocKind; status: DocStatus; source: DocSource; number: string; subject: string | null;
  issue_date: string; due_date: string | null;
  subtotal_cents: number; discount_cents: number; vat_cents: number; total_cents: number;
  vat_rate_bps: number; amount_paid_cents: number;
  notes: string | null; terms: string | null; declined_reason: string | null;
  upload_path: string | null; issuer_snapshot: Record<string, unknown> | null;
  sent_at: string | null;
};

type Payment = {
  id: string; amount_cents: number; paid_on: string; method: string | null;
  reference: string | null; note: string | null; is_refund: boolean;
};

/**
 * The codes the server actions redirect with, said as sentences. Anything else, a raw
 * Postgres message from a trigger, still comes through, because a partner seeing the
 * database's own words beats a screen that says nothing happened when something did.
 */
const DOC_ERRORS: Record<string, string> = {
  upgrade: "doc.upgradeNeeded",
  "refund-too-big": "doc.refundTooBig",
  "writeoff-reason": "correct.writeOffReasonMissing",
  "revise-reason": "revise.reasonMissing",
  "revise-empty": "revise.emptyDocument",
  "need-amount": "doc.needAmount",
};

function docError(code: string | undefined, locale: Lang): string | undefined {
  if (!code) return undefined;
  // Anything else through the shared table, never the raw code on screen.
  return DOC_ERRORS[code] ? t(DOC_ERRORS[code], locale) : errorMessage(code, locale);
}

/** How the money came, in words ("eft" stood on the page as the database has it). */
const METHOD_KEYS: Record<string, string> = { eft: "doc.methodEft", cash: "doc.methodCash", card: "doc.methodCard", other: "doc.methodOther" };
function methodLabel(method: string, locale: Lang): string {
  return METHOD_KEYS[method] ? t(METHOD_KEYS[method], locale) : method;
}

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role === "operator") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;

  const supabase = await createClient();
  const data = must(
    await supabase
      .from("partner_documents")
      .select("*")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "documents:detail",
  );
  const doc = data as Doc | null;
  if (!doc) notFound();

  const results = await Promise.all([
      supabase
        .from("partner_document_lines")
        .select("id, sort_order, kind, part_no, description, qty, unit_price_cents, discount_cents, line_total_cents")
        .eq("document_id", id)
        .is("deleted_at", null)
        .order("sort_order"),
      supabase
        .from("partner_payments")
        .select("id, amount_cents, paid_on, method, reference, note, is_refund")
        .eq("document_id", id)
        .is("deleted_at", null)
        .order("paid_on", { ascending: false }),
      doc.farm_id
        ? supabase.from("farms").select("id, name").eq("id", doc.farm_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase.from("workshops").select("id, name, trading_name, phone, whatsapp, email").eq("id", doc.workshop_id).maybeSingle(),
      doc.machine_id
        ? supabase.from("machines").select("id, name, reg_no").eq("id", doc.machine_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // The client's own vehicles (20261209130000): the one this document names, and the
      // choice a draft offers. Only the partner can read a client book; anyone else gets none.
      doc.partner_client_id
        ? supabase.from("partner_client_vehicles").select("id, name, reg_no, deleted_at")
            .eq("client_id", doc.partner_client_id).order("name")
        : Promise.resolve({ data: null, error: null }),
      // Credit notes raised against this invoice, and what we have emailed. Both read
      // through RLS, so a farmer sees the corrections to their own invoice and a partner
      // sees theirs.
      supabase
        .from("partner_documents")
        .select("id, kind, number, total_cents, status")
        .eq("corrects_document_id", id)
        .is("deleted_at", null)
        .order("issue_date"),
      supabase
        .from("document_emails")
        .select("id, to_email, status, error, created_at")
        .eq("document_id", id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(10),
      // Every earlier version. Read through RLS, so the customer sees how an invoice they
      // were sent has changed, which is the other half of allowing it to change at all.
      supabase
        .from("partner_document_revisions")
        .select("id, version, reason, total_cents_before, total_cents_after, edited_at, snapshot, edited_by")
        .eq("document_id", id)
        .order("version", { ascending: false }),
    ]);
  // Lines, payments, credits and history are what the totals, the balance and the buttons
  // are worked out from: a failed read is the error screen, not an empty invoice.
  mustAll(results, "documents:detail-parts");
  const [
    { data: lineData }, { data: payData }, { data: farmData }, { data: shopData },
    { data: machineData }, { data: clientVehicleData }, { data: creditData }, { data: emailData }, { data: revisionData },
  ] = results;

  const lines = (lineData ?? []) as DocLine[];
  const payments = (payData ?? []) as Payment[];
  const farm = farmData as { id: string; name: string } | null;
  const shop = shopData as { id: string; name: string; trading_name: string | null; phone: string | null; whatsapp: string | null; email: string | null } | null;
  const clientVehicles = (clientVehicleData ?? []) as { id: string; name: string; reg_no: string | null; deleted_at: string | null }[];
  const machine = (machineData as { id: string; name: string; reg_no: string | null } | null)
    ?? clientVehicles.find((v) => v.id === doc.partner_client_vehicle_id)
    ?? null;
  // A draft may name any vehicle still on the client's record, and keeps the one it names.
  const vehicleChoices = clientVehicles.filter((v) => !v.deleted_at || v.id === doc.partner_client_vehicle_id);
  // Every note raised against this invoice. Debit notes came in this list too (0418) and were
  // shown and summed as credits; they are told apart now.
  const notes = (creditData ?? []) as (CreditNoteRef & { kind: DocKind })[];
  const creditNotes: CreditNoteRef[] = notes.filter((n) => n.kind === "credit_note");
  const emailHistory = (emailData ?? []) as EmailAttempt[];

  // Name the editor where we can. One extra query, only when there is history to show.
  const revisionRows = (revisionData ?? []) as (Omit<Revision, "editor_name"> & { edited_by: string | null })[];
  const editorIds = [...new Set(revisionRows.map((r) => r.edited_by).filter((v): v is string => !!v))];
  const editorName = new Map<string, string>();
  if (editorIds.length > 0) {
    // Only the editor's name beside each version: without it the history still stands.
    const editors = soft(await supabase.from("users").select("id, name").in("id", editorIds), "documents:revision-editors");
    for (const u of (editors ?? []) as { id: string; name: string }[]) editorName.set(u.id, u.name);
  }
  const revisions: Revision[] = revisionRows.map((r) => ({
    ...r,
    editor_name: r.edited_by ? (editorName.get(r.edited_by) ?? null) : null,
  }));

  // How much of this job has been billed. Asked for a QUOTE (so the partner can bill the
  // next stage) and for an invoice that is part of one (so both sides can see where this
  // invoice sits in the job), `app.quote_billing` is SECURITY INVOKER, so each side gets
  // the answer built from the documents they are allowed to see.
  const billingOf = doc.kind === "quote" ? doc.id : doc.quote_id;
  const billingData = billingOf
    ? must(await supabase.rpc("quote_billing", { p_quote: billingOf }), "documents:quote-billing")
    : null;
  const billing = (((billingData ?? []) as QuoteBilling[])[0] ?? null);

  const isPartner = profile.role === "workshop";
  const isFarmDecider = profile.role === "owner" || profile.role === "manager";
  const { workshop, plan } = await currentWorkshop(profile);
  const canBuild = isPartner && plan != null && workshopPlanAllows(plan, "build_documents");
  const canPay = !isPartner || (plan != null && workshopPlanAllows(plan, "record_payments"));

  // The letterhead frozen at send time, falling back to the partner's current one for a
  // draft (which has no snapshot yet).
  const brand = brandingOf(
    doc.issuer_snapshot as never,
    brandingFrom(isPartner ? workshop : { id: shop?.id ?? "", name: shop?.name ?? "", trading_name: shop?.trading_name }),
  );
  // The layout rides in the same snapshot as the letterhead, so a document sent last
  // year keeps the shape it was sent with even after the partner redesigns.
  const layout = resolveLayout(brand.doc_layout);
  const logoUrl = await signedBrandingUrl(brand.logo_path ?? null);
  const fileUrl = await signedDocUrl(doc.upload_path);

  const editable = isPartner && isEditable(doc) && canBuild;
  // One filled button per screen, and which one follows the job: on a built draft with
  // no lines yet, adding the first line is the next step; once it has lines, sending is.
  const needsLines = doc.source !== "uploaded" && lines.length === 0;
  // What is owed on this invoice now: payments, credit notes and debit notes all counted, the
  // same figure as its row on the client's page and the client's total (9 Dec 2026).
  const balance = invoiceOwedCents(doc, notes);
  /** Paid MORE than the invoice, usually because a credit note landed after payment. */
  const inCreditCents = invoiceInCreditCents(doc, notes);
  // Credit notes that actually count: a draft has not been issued and a void one stood down.
  const issued = (n: { status: DocStatus }) => n.status !== "draft" && n.status !== "void" && n.status !== "cancelled";
  const creditedCents = creditNotes.filter(issued).reduce((s, c) => s + c.total_cents, 0);
  const debitedCents = notes.filter((n) => n.kind === "debit_note" && issued(n)).reduce((s, n) => s + n.total_cents, 0);
  const primary = brand.brand_primary ?? "#00572c";
  const vatRegistered = doc.vat_rate_bps > 0;
  const kindLabel = documentTitle(doc.kind, layout, locale, vatRegistered);
  // A built draft has no number yet (20261209170000): it is numbered when sent.
  const unnumbered = isUnnumbered(doc.number);
  const numberShown = shownNumber(doc.number, t("doc.unnumberedShort", locale));
  const cell = cellPadding(layout.density);

  return (
    <PageContainer>
      {/* The document below carries its own kind and number, so the screen header is
          left off a printout rather than printed twice above it. */}
      <PageHeader
        title={`${kindLabel} ${numberShown}`}
        badge={<DocStatusBadge value={doc.status} locale={locale} size="md" />}
        back={{ href: backHref(sp.from, "/documents"), label: t("doc.title", locale) }}
        className="print:hidden"
      />

      <Flash tone="error" message={docError(sp.error, locale)} />
      <Flash tone="success" message={sp.saved || sp.added || sp.paid ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.sent ? t("doc.sentFlash", locale) : undefined} />
      <Flash tone="success" message={sp.accepted ? t("doc.acceptedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.converted ? t("doc.convertedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.staged ? t("stage.createdFlash", locale) : undefined} />
      <Flash tone="success" message={sp.revised ? t("revise.savedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.refunded ? t("doc.refundedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.written_off ? t("doc.writtenOffFlash", locale) : undefined} />

      {/* == The document =========================================== */}
      <article className="overflow-hidden rounded-xl border border-sand-200 bg-surface shadow-soft print:border-0 print:shadow-none">
        <header
          className={
            layout.accent_style === "band"
              ? "flex flex-wrap items-center gap-3 px-4 py-4"
              : layout.accent_style === "line"
                ? "flex flex-wrap items-center gap-3 border-t-4 bg-surface px-4 py-4"
                : "flex flex-wrap items-center gap-3 border-b border-sand-200 bg-surface px-4 py-4"
          }
          style={
            layout.accent_style === "band"
              ? { backgroundColor: primary, color: onBrand(primary) }
              : layout.accent_style === "line"
                ? { borderTopColor: primary }
                : undefined
          }
        >
          {logoUrl ? (
            <Photo src={logoUrl} alt="" size="thumb" priority className="h-11 w-11 rounded bg-white/90" imgClassName="object-contain p-0.5" />
          ) : null}
          <div className="min-w-0">
            <p className={`truncate text-lg font-bold ${layout.accent_style === "band" ? "" : "text-sand-900"}`}>{brand.name}</p>
            <p className={`truncate text-xs ${layout.accent_style === "band" ? "opacity-90" : "text-sand-600"}`}>
              {[
                brand.reg_number,
                layout.show_vat_number && brand.vat_number
                  ? `${t("partnerSettings.vatNo", locale)} ${brand.vat_number}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className={`ml-auto text-right ${layout.accent_style === "band" ? "" : "text-sand-900"}`}>
            <p className={`text-xs font-semibold uppercase tracking-wide ${layout.accent_style === "band" ? "opacity-90" : "text-sand-500"}`}>
              {kindLabel}
            </p>
            <p className={unnumbered ? "text-base font-semibold" : "font-mono text-lg font-bold tabular-nums"}>{numberShown}</p>
            {unnumbered ? <p className="max-w-[16rem] text-xs opacity-80">{t("doc.unnumberedHint", locale)}</p> : null}
            {/* Part of a bigger job: say so on the document itself, or the customer
                reads a R7 500 invoice for a R15 000 job and rings up confused. */}
            {doc.billing_stage ? (
              <p className="text-xs opacity-90">
                {doc.stage_label || t(`stage.kind${doc.billing_stage === "deposit" ? "Deposit" : doc.billing_stage === "final" ? "Final" : "Progress"}`, locale)}
              </p>
            ) : null}
          </div>
        </header>

        <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
          <div className="text-sm">
            <p className="mb-1 text-sm font-semibold text-sand-700">
              {layout.bill_to_label ?? t("doc.billTo", locale)}
            </p>
            <p className="font-medium text-sand-900">{doc.bill_to_name || farm?.name}</p>
            {/* The rest of what the PDF prints (9 Dec 2026). The screen showed the name only,
                so the VAT number a tax invoice must carry could be checked only by opening
                the PDF, and a wrong one went out unseen. */}
            {doc.bill_to_contact ? <p className="text-sand-600">{doc.bill_to_contact}</p> : null}
            {doc.bill_to_address ? <p className="whitespace-pre-line text-sand-600">{doc.bill_to_address}</p> : null}
            {doc.bill_to_vat_number ? (
              <p className="text-sand-600">{t("doc.vatNumberShort", locale)} {doc.bill_to_vat_number}</p>
            ) : null}
            {doc.bill_to_reg_number ? (
              <p className="text-sand-600">{t("doc.regNumberShort", locale)} {doc.bill_to_reg_number}</p>
            ) : null}
            {layout.show_vehicle && machine ? (
              <p className="text-sand-600">
                {machine.name}
                {machine.reg_no ? ` · ${machine.reg_no}` : ""}
              </p>
            ) : null}
            {doc.subject ? <p className="mt-1 text-sand-700">{doc.subject}</p> : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:text-right">
            <dt className="text-sand-500">{t("doc.issued", locale)}</dt>
            <dd className="tabular-nums text-sand-800">{shortDate(doc.issue_date, locale)}</dd>
            {doc.bill_to_reference ? (
              <>
                <dt className="text-sand-500">{t("doc.orderNumberShort", locale)}</dt>
                <dd className="break-all text-sand-800">{doc.bill_to_reference}</dd>
              </>
            ) : null}
            {doc.due_date ? (
              <>
                <dt className="text-sand-500">{t(doc.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)}</dt>
                <dd className="tabular-nums text-sand-800">{shortDate(doc.due_date, locale)}</dd>
              </>
            ) : null}
          </dl>
        </div>

        {/* Lines, or, for an uploaded document, the file itself. */}
        {doc.source === "uploaded" ? (
          <div className="border-t border-sand-100 px-4 py-4">
            <p className="text-sm text-sand-600">{t("doc.uploadedBody", locale)}</p>
            {fileUrl ? (
              <a href={fileUrl} target="_blank" rel="noreferrer" className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-3`}>
                <DownloadIcon /> {t("doc.openFile", locale)}
              </a>
            ) : null}
          </div>
        ) : lines.length > 0 ? (
          <>
          {/*
            Below `sm`, each line is a short stack: what was done, then "qty × each" on the
            left and the line total on the right. A five-column table does not fit a 360px
            phone, and scrolling it sideways put the one figure that matters, the line
            total, off the edge of the screen.
          */}
          <ul className="divide-y divide-sand-100 border-t border-sand-100 sm:hidden print:hidden">
            {lines.map((l, i) => (
              <li key={l.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sand-900">
                    {layout.show_line_numbers ? <span className="tabular-nums text-sand-500">{i + 1}. </span> : null}
                    {l.description}
                  </p>
                  {l.part_no ? <p className="break-words text-xs text-sand-500">{l.part_no}</p> : null}
                  <p className="text-xs tabular-nums text-sand-600">
                    {layout.show_unit_price
                      ? `${num(l.qty, 2)} × ${rands(l.unit_price_cents)}`
                      : `${t("doc.lineQty", locale)} ${num(l.qty, 2)}`}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <p className="font-medium tabular-nums text-sand-900">{rands(l.line_total_cents)}</p>
                  {editable ? <EditLineDialog docId={doc.id} line={l} locale={locale} /> : null}
                  {editable ? (
                    <ConfirmDialog
                      action={removeDocumentLine}
                      triggerLabel={t("common.remove", locale)}
                      triggerIcon={<TrashIcon />}
                      triggerVariant="ghost"
                      triggerSize="sm"
                      title={t("doc.removeLine", locale)}
                      intro={l.description}
                      confirmLabel={t("common.remove", locale)}
                      cancelLabel={t("common.cancel", locale)}
                      closeLabel={t("ui.close", locale)}
                    >
                      <input type="hidden" name="document_id" value={doc.id} />
                      <input type="hidden" name="line_id" value={l.id ?? ""} />
                    </ConfirmDialog>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {/* `relative` makes this scroller the containing block of the screen-reader
              labels inside the table. Without it an `sr-only` header in the last column
              escaped the scroller's clip and widened the whole page on a phone. */}
          <div className="relative hidden overflow-x-auto border-t border-sand-100 sm:block print:block">
            <Table className="min-w-[34rem]">
              <Thead>
                <Tr className="text-left text-xs uppercase tracking-wide text-sand-500">
                  {layout.show_line_numbers ? <Th className={`${cell} font-semibold`}>#</Th> : null}
                  <Th className={`${cell} font-semibold`}>{layout.items_label ?? t("doc.lineDescription", locale)}</Th>
                  <Th className={`${cell} text-right font-semibold`}>{t("doc.lineQty", locale)}</Th>
                  {layout.show_unit_price ? (
                    <Th className={`${cell} text-right font-semibold`}>{t("doc.lineUnit", locale)}</Th>
                  ) : null}
                  <Th className={`${cell} text-right font-semibold`}>{t("doc.lineTotal", locale)}</Th>
                  {editable ? <Th><span className="sr-only">{t("common.remove", locale)}</span></Th> : null}
                </Tr>
              </Thead>
              <Tbody className="divide-y divide-sand-50">
                {lines.map((l, i) => (
                  <Tr key={l.id}>
                    {layout.show_line_numbers ? (
                      <Td className={`${cell} tabular-nums text-sand-500`}>{i + 1}</Td>
                    ) : null}
                    <Td className={cell}>
                      <span className="text-sand-900">{l.description}</span>
                      {l.part_no ? <span className="block text-xs text-sand-500">{l.part_no}</span> : null}
                    </Td>
                    <Td className={`${cell} text-right tabular-nums text-sand-700`}>{l.qty}</Td>
                    {layout.show_unit_price ? (
                      <Td className={`${cell} text-right tabular-nums text-sand-700`}>{rands(l.unit_price_cents)}</Td>
                    ) : null}
                    <Td className={`${cell} text-right font-medium tabular-nums text-sand-900`}>{rands(l.line_total_cents)}</Td>
                    {editable ? (
                      <Td className="text-right">
                        <span className="inline-flex items-center justify-end gap-1">
                        <EditLineDialog docId={doc.id} line={l} locale={locale} />
                        <ConfirmDialog
                          action={removeDocumentLine}
                          triggerLabel={t("common.remove", locale)}
                          triggerIcon={<TrashIcon />}
                          triggerVariant="ghost"
                          triggerSize="sm"
                          title={t("doc.removeLine", locale)}
                          intro={l.description}
                          confirmLabel={t("common.remove", locale)}
                          cancelLabel={t("common.cancel", locale)}
                          closeLabel={t("ui.close", locale)}
                        >
                          <input type="hidden" name="document_id" value={doc.id} />
                          <input type="hidden" name="line_id" value={l.id ?? ""} />
                        </ConfirmDialog>
                        </span>
                      </Td>
                    ) : null}
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </div>
          </>
        ) : (
          <p className="border-t border-sand-100 px-4 py-4 text-sm text-sand-500">{t("doc.noLines", locale)}</p>
        )}

        {/* Totals, ex-VAT, VAT, then the number the farmer actually pays. */}
        <div className="border-t border-sand-100 px-4 py-4">
          <dl className="ml-auto grid max-w-xs grid-cols-2 gap-y-1 text-sm">
            <dt className="text-sand-500">{doc.vat_rate_bps > 0 ? t("doc.subtotal", locale) : t("doc.subtotalNoVat", locale)}</dt>
            <dd className="text-right tabular-nums text-sand-800">{rands(doc.subtotal_cents)}</dd>
            {doc.discount_cents > 0 ? (
              <>
                <dt className="text-sand-500">{t("doc.discount", locale)}</dt>
                <dd className="text-right tabular-nums text-sand-800">−{rands(doc.discount_cents)}</dd>
              </>
            ) : null}
            {/* A partner who is not VAT registered issues no VAT line at all, showing
                "VAT 0%" would still be a claim about tax they do not charge. */}
            {doc.vat_rate_bps > 0 ? (
              <>
                <dt className="text-sand-500">
                  {t("doc.vat", locale)} ({vatPercent(doc.vat_rate_bps)})
                </dt>
                <dd className="text-right tabular-nums text-sand-800">{rands(doc.vat_cents)}</dd>
              </>
            ) : null}
            <dt className="mt-1 border-t border-sand-200 pt-1 font-semibold text-sand-900">
              {/* A note's total is not "to pay": the PDF has always said so, the screen did not. */}
              {doc.kind === "credit_note"
                ? t("doc.totalCredited", locale)
                : doc.kind === "debit_note"
                  ? t("doc.totalDebited", locale)
                  : (layout.total_label ?? t("doc.total", locale))}
            </dt>
            <dd className="mt-1 border-t border-sand-200 pt-1 text-right text-lg font-bold tabular-nums text-sand-900">
              {rands(doc.total_cents)}
            </dd>
            {/* The sum behind "Still owed", line by line: debit notes add, payments and credit
                notes take off (invoiceOwedCents). */}
            {doc.kind === "invoice" && (doc.amount_paid_cents > 0 || creditedCents > 0 || debitedCents > 0) ? (
              <>
                {debitedCents > 0 ? (
                  <>
                    <dt className="text-sand-500">{t("doc.debitNotesAdd", locale)}</dt>
                    <dd className="text-right tabular-nums text-sand-800">+{rands(debitedCents)}</dd>
                  </>
                ) : null}
                {doc.amount_paid_cents > 0 ? (
                  <>
                    <dt className="text-sand-500">{t("doc.paidSoFar", locale)}</dt>
                    <dd className="text-right tabular-nums text-status-ok">−{rands(doc.amount_paid_cents)}</dd>
                  </>
                ) : null}
                {creditedCents > 0 ? (
                  <>
                    <dt className="text-sand-500">{t("doc.creditNotesLess", locale)}</dt>
                    <dd className="text-right tabular-nums text-status-ok">−{rands(creditedCents)}</dd>
                  </>
                ) : null}
                <dt className="font-semibold text-sand-900">{t("doc.balanceDue", locale)}</dt>
                <dd className="text-right font-bold tabular-nums text-sand-900">{rands(balance)}</dd>
                {inCreditCents > 0 ? (
                  <>
                    <dt className="text-sand-500">{t("doc.inCreditNow", locale)}</dt>
                    <dd className="text-right tabular-nums text-sand-800">{rands(inCreditCents)}</dd>
                  </>
                ) : null}
              </>
            ) : null}
          </dl>
        </div>

        {(doc.notes || (layout.show_banking && brand.bank_name) || doc.terms || brand.footer
          || (layout.show_thanks && layout.thanks_text) || layout.show_signature) && (
          <footer className="flex flex-col gap-3 border-t border-sand-100 bg-sand-50/60 px-4 py-4 text-sm">
            {doc.notes ? <p className="whitespace-pre-line text-sand-700">{doc.notes}</p> : null}
            {layout.show_banking && doc.kind === "invoice" && brand.bank_name ? (
              <div>
                <p className="mb-1 text-sm font-semibold text-sand-700">{t("doc.howToPay", locale)}</p>
                <p className="text-sand-700">
                  {[brand.bank_account_name, brand.bank_name, brand.bank_account_number, brand.bank_branch_code]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-sand-500">
                  {t("doc.useReference", locale)} <span className="font-mono font-medium text-sand-700">{numberShown}</span>
                </p>
              </div>
            ) : null}
            {doc.terms ? <p className="whitespace-pre-line text-xs text-sand-500">{doc.terms}</p> : null}
            {layout.show_thanks && layout.thanks_text ? (
              <p className="text-sm font-medium text-sand-700">{layout.thanks_text}</p>
            ) : null}
            {layout.show_signature ? (
              <div className="mt-2 flex flex-wrap gap-8 text-xs text-sand-500">
                <span className="min-w-[12rem] border-t border-sand-300 pt-1">{t("doc.signedBy", locale)}</span>
                <span className="min-w-[8rem] border-t border-sand-300 pt-1">{t("doc.signedDate", locale)}</span>
              </div>
            ) : null}
            {brand.footer ? <p className="text-xs text-sand-400">{brand.footer}</p> : null}
          </footer>
        )}
      </article>

      <div className="flex flex-wrap gap-2 print:hidden max-sm:[&>a]:flex-1">
        <DownloadLink href={`/api/documents/${doc.id}/pdf`} className={buttonVariants({ variant: "secondary", size: "sm", className: "max-sm:basis-full" })} labels={downloadLabels(locale)}>
          <DownloadIcon /> {t("doc.downloadPdf", locale)}
        </DownloadLink>
        {doc.work_request_id ? (
          <Link href={`/work/${doc.work_request_id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("doc.viewWorkRequest", locale)}
          </Link>
        ) : null}
        {doc.quote_id ? (
          <Link href={`/documents/${doc.quote_id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("doc.viewQuote", locale)}
          </Link>
        ) : null}
      </div>

      {/* == The partner's workspace ================================= */}
      {editable ? (
        <>
          <Card>
            <CardHeader><CardTitle>{t("doc.addLine", locale)}</CardTitle></CardHeader>
            <form action={addDocumentLine} className="flex flex-col gap-3">
              <RequestIdInput action="documents:add-line" />
              <input type="hidden" name="document_id" value={doc.id} />
              <TextField name="description" label={t("doc.lineDescription", locale)} required />
              {/* Two short boxes a row, on a phone too: this form is used once for every line. */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 [&>*]:min-w-0 [&>*]:justify-end">
                <TextField name="qty" type="number" step="0.01" min="0" label={t("doc.lineQty", locale)} defaultValue="1" />
                <TextField name="unit_price" inputMode="decimal" label={t("doc.lineUnitRands", locale)} required />
                <SelectField name="kind" label={t("doc.lineKind", locale)} defaultValue="part">
                  <option value="part">{t("lineKind.part", locale)}</option>
                  <option value="labour">{t("lineKind.labour", locale)}</option>
                  <option value="other">{t("lineKind.other", locale)}</option>
                </SelectField>
                <TextField name="part_no" label={t("doc.linePartNo", locale)} />
              </div>
              <Checkbox name="incl_vat" label={t("doc.priceInclVat", locale)} />
              <SubmitButton variant={needsLines ? "primary" : "secondary"}>{t("doc.addLine", locale)}</SubmitButton>
            </form>
          </Card>

          {/* The document's own fields: the subject, the dates, a discount, the notes and
              terms. Six controls that are set once and then read, unlike the line form
              above, which is the repeated act of building the document and stays open. */}
          <Card>
            <CardHeader
              action={
                <DialogForm
                  trigger={t("common.edit", locale)}
                  triggerVariant="secondary"
                  triggerSize="sm"
                  title={t("doc.details", locale)}
                  description={numberShown}
                  closeLabel={t("ui.close", locale)}
                  size="md"
                >
                  <form action={updateDocument}>
                    <input type="hidden" name="document_id" value={doc.id} />
                    <DialogFields columns={1}>
                      <TextField name="subject" label={t("doc.newSubject", locale)} defaultValue={doc.subject ?? ""} />
                      {vehicleChoices.length > 0 ? (
                        <SelectField
                          name="partner_client_vehicle_id"
                          label={t("doc.forVehicle", locale)}
                          defaultValue={doc.partner_client_vehicle_id ?? ""}
                        >
                          <option value="">{t("doc.noVehicle", locale)}</option>
                          {vehicleChoices.map((v) => (
                            <option key={v.id} value={v.id}>{v.reg_no ? `${v.name} · ${v.reg_no}` : v.name}</option>
                          ))}
                        </SelectField>
                      ) : null}
                      <TextField name="issue_date" type="date" label={t("doc.issued", locale)} defaultValue={doc.issue_date} />
                      <TextField
                        name="due_date"
                        type="date"
                        label={t(doc.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)}
                        defaultValue={doc.due_date ?? ""}
                      />
                      <TextField name="discount" inputMode="decimal" label={t("doc.discountRands", locale)} defaultValue={doc.discount_cents ? String(doc.discount_cents / 100) : ""} />
                      <TextareaField name="notes" rows={3} label={t("doc.notes", locale)} hint={t("doc.notesHint", locale)} defaultValue={doc.notes ?? ""} />
                      <TextareaField name="terms" rows={3} label={t("doc.terms", locale)} defaultValue={doc.terms ?? ""} />
                    </DialogFields>
                    <DialogActions cancelLabel={t("common.cancel", locale)}>
                      <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
              }
            >
              <CardTitle>{t("doc.details", locale)}</CardTitle>
            </CardHeader>
            <FactList>
              <Fact
                label={t("doc.newSubject", locale)}
                value={doc.subject || t("settings.notSet", locale)}
                muted={!doc.subject}
              />
              {vehicleChoices.length > 0 ? (
                <Fact
                  label={t("doc.forVehicle", locale)}
                  value={machine ? [machine.name, machine.reg_no].filter(Boolean).join(" · ") : t("doc.noVehicle", locale)}
                  muted={!machine}
                />
              ) : null}
              <Fact label={t("doc.issued", locale)} value={shortDate(doc.issue_date, locale)} />
              <Fact
                label={t(doc.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)}
                value={doc.due_date ? shortDate(doc.due_date, locale) : t("settings.notSet", locale)}
                muted={!doc.due_date}
              />
              {doc.discount_cents ? (
                <Fact label={t("doc.discountRands", locale)} value={rands(doc.discount_cents)} />
              ) : null}
            </FactList>
          </Card>

          <div className="flex flex-wrap items-center gap-2">
            <form action={sendDocument}>
              <input type="hidden" name="document_id" value={doc.id} />
              <SubmitButton variant={needsLines ? "secondary" : "primary"}>
                {t(SEND_KEY[doc.kind], locale)}
              </SubmitButton>
            </form>
            <ConfirmDialog
              action={deleteDraft}
              triggerLabel={t("doc.deleteDraft", locale)}
              triggerIcon={<TrashIcon />}
              triggerVariant="ghost"
              triggerSize="sm"
              title={t("doc.deleteDraftTitle", locale)}
              intro={t("doc.deleteDraftBody", locale)}
              confirmLabel={t("doc.deleteDraft", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="document_id" value={doc.id} />
            </ConfirmDialog>
          </div>
          <p className="text-sm text-sand-500">{t("doc.sendExplains", locale)}</p>
        </>
      ) : null}

      {isPartner && doc.status !== "draft" ? (
        <div className="flex flex-wrap items-center gap-2">
          {doc.kind === "quote" && doc.status === "accepted" && canBuild ? (
            <form action={convertQuoteToInvoice}>
              <RequestIdInput action="documents:convert" />
              <input type="hidden" name="document_id" value={doc.id} />
              <SubmitButton>{t("doc.convertToInvoice", locale)}</SubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* Emailing it is the point of sending it, before this, "send" set a status and
          the customer had to log in to find out they had been invoiced. */}
      {doc.status !== "draft" ? (
        <EmailDocument
          documentId={doc.id}
          defaultTo={doc.bill_to_email ?? ""}
          customerName={doc.bill_to_name ?? ""}
          history={emailHistory}
          locale={locale}
        />
      ) : null}

      {/* Correcting it in place, keeping the version it replaced. Offered before the
          credit-note route because for a customer who pays off a monthly statement, one
          corrected line reads better than three lines that net to the same number. */}
      {isPartner && canBuild && doc.status !== "draft" && doc.status !== "void" && doc.source === "built" ? (
        <ReviseDocument
          documentId={doc.id}
          number={doc.number}
          lines={lines.map((l) => ({
            kind: l.kind,
            part_no: l.part_no,
            description: l.description,
            qty: l.qty,
            unit_price_cents: l.unit_price_cents,
          }))}
          vatRateBps={doc.vat_rate_bps}
          totalCents={doc.total_cents}
          amountPaidCents={doc.amount_paid_cents}
          revision={doc.revision ?? 1}
          locale={locale}
        />
      ) : null}

      {/* Billing a job in stages. Offered on a quote the customer has agreed to, a
          deposit before work starts is the commonest case, and the reason a workshop
          asks for one is that they are about to buy parts. */}
      {isPartner && canBuild && doc.kind === "quote" && billing
        && (doc.status === "accepted" || doc.status === "sent") ? (
        <BillInStages documentId={doc.id} billing={billing} locale={locale} />
      ) : null}

      {/* And on a stage invoice, where this one sits in the whole job. */}
      {doc.billing_stage && billing ? (
        <Card>
          <CardHeader><CardTitle>{t("stage.partOfTitle", locale)}</CardTitle></CardHeader>
          <p className="text-sm text-sand-600">{t("stage.partOfBody", locale)}</p>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:max-w-sm">
            <dt className="text-sand-600">{t("stage.quoted", locale)}</dt>
            <dd className="text-right tabular-nums text-sand-900">{rands(billing.quoted_cents)}</dd>
            <dt className="text-sand-600">{t("stage.billed", locale)}</dt>
            <dd className="text-right tabular-nums text-sand-900">{rands(billing.billed_cents)}</dd>
            <dt className="font-medium text-sand-800">{t("stage.remaining", locale)}</dt>
            <dd className="text-right font-semibold tabular-nums text-sand-900">{rands(billing.remaining_cents)}</dd>
          </dl>
          {doc.quote_id ? (
            <Link href={`/documents/${doc.quote_id}`} className="focus-ring mt-3 self-start rounded text-sm text-brand-ink underline-offset-2 hover:underline">
              {t("stage.viewQuote", locale)}
            </Link>
          ) : null}
        </Card>
      ) : null}

      <RevisionHistory revisions={revisions} locale={locale} />

      {isPartner ? (
        <CorrectionPanel
          doc={{
            id: doc.id,
            kind: doc.kind,
            status: doc.status,
            number: doc.number,
            total_cents: doc.total_cents,
            void_reason: doc.void_reason ?? null,
            written_off_reason: doc.written_off_reason ?? null,
            outstanding_cents: outstandingCents(doc, creditedCents),
          }}
          credits={creditNotes}
          locale={locale}
        />
      ) : null}

      {/* == The farmer's decision =================================== */}
      {isFarmDecider && doc.kind === "quote" && doc.status === "sent" ? (
        <Card>
          <CardHeader><CardTitle>{t("doc.decideTitle", locale)}</CardTitle></CardHeader>
          <p className="mb-3 text-sm text-sand-600">
            {t("doc.decideBody", locale)} <span className="font-semibold text-sand-900">{rands(doc.total_cents)}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ConfirmDialog
              action={acceptDocument}
              triggerLabel={t("doc.accept", locale)}
              triggerVariant="primary"
              title={t("doc.acceptTitle", locale)}
              intro={t("doc.acceptBody", locale)}
              facts={[
                { label: t("doc.total", locale), value: rands(doc.total_cents) },
                { label: t("doc.from", locale), value: brand.name },
              ]}
              confirmLabel={t("doc.accept", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
              tone="brand"
            >
              <input type="hidden" name="document_id" value={doc.id} />
            </ConfirmDialog>
            <DeclineQuote locale={locale} documentId={doc.id} action={declineDocument} />
          </div>
        </Card>
      ) : null}

      {doc.status === "declined" && doc.declined_reason ? (
        <Card>
          <CardHeader><CardTitle>{t("doc.declinedTitle", locale)}</CardTitle></CardHeader>
          <p className="text-sm text-sand-700">{doc.declined_reason}</p>
        </Card>
      ) : null}

      {/* == Payments =============================================== */}
      {doc.kind === "invoice" && doc.status !== "draft" ? (
        <Card>
          <CardHeader><CardTitle>{t("doc.payments", locale)}</CardTitle></CardHeader>
          {payments.length > 0 ? (
            <ul className="mb-3 divide-y divide-edge-soft">
              {payments.map((p) => (
                <li key={p.id} className="py-3 first:pt-0">
                  <RowHead
                    badges={p.is_refund ? <Badge tone="warning">{t("doc.refundBadge", locale)}</Badge> : undefined}
                    menu={
                      canPay ? (
                        <ActionMenu title={p.is_refund ? `− ${rands(Math.abs(p.amount_cents))}` : rands(p.amount_cents)} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
                          <ConfirmDialog
                            action={removePayment}
                            triggerLook="menuItem"
                            triggerLabel={t("doc.removePaymentMenu", locale)}
                            triggerIcon={<TrashIcon />}
                            title={t("doc.removePayment", locale)}
                            intro={rands(p.amount_cents)}
                            confirmLabel={t("common.remove", locale)}
                            cancelLabel={t("common.cancel", locale)}
                            closeLabel={t("ui.close", locale)}
                          >
                            <input type="hidden" name="document_id" value={doc.id} />
                            <input type="hidden" name="payment_id" value={p.id} />
                          </ConfirmDialog>
                        </ActionMenu>
                      ) : undefined
                    }
                  >
                    <p className="font-semibold tabular-nums text-ink">
                      {p.is_refund ? `− ${rands(Math.abs(p.amount_cents))}` : rands(p.amount_cents)}
                    </p>
                    <p className="mt-0.5 break-words text-sm text-ink-muted">
                      {[shortDate(p.paid_on, locale), p.method ? methodLabel(p.method, locale) : null, p.reference].filter(Boolean).join(" · ")}
                    </p>
                  </RowHead>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-sand-500">{t("doc.noPayments", locale)}</p>
          )}

          {/* Recording a payment is an event, not a setting: it happens when the money
              lands, which is rarely the moment you are looking at the invoice. The
              balance due stays on the page; the four fields do not. */}
          {balance > 0 && canPay ? (
            <div className="flex">
              <DialogForm
                trigger={t("doc.recordPayment", locale)}
                triggerIcon={<PlusIcon />}
                triggerVariant="secondary"
                triggerSize="sm"
                title={t("doc.recordPayment", locale)}
                description={`${t("doc.balanceDue", locale)}: ${rands(balance)}`}
                closeLabel={t("ui.close", locale)}
                size="md"
              >
                <form action={recordPayment}>
                  <RequestIdInput action="documents:record-payment" />
                  <input type="hidden" name="document_id" value={doc.id} />
                  <DialogFields>
                    <TextField
                      name="amount"
                      inputMode="decimal"
                      label={t("doc.paymentAmount", locale)}
                      hint={`${t("doc.balanceDue", locale)}: ${rands(balance)}`}
                      defaultValue={String(balance / 100)}
                      required
                    />
                    <TextField name="paid_on" type="date" label={t("doc.paidOn", locale)} defaultValue={todayLocal()} />
                    <SelectField name="method" label={t("doc.paymentMethod", locale)} defaultValue="eft">
                      <option value="eft">{t("doc.methodEft", locale)}</option>
                      <option value="cash">{t("doc.methodCash", locale)}</option>
                      <option value="card">{t("doc.methodCard", locale)}</option>
                      <option value="other">{t("doc.methodOther", locale)}</option>
                    </SelectField>
                    <TextField name="reference" label={t("doc.paymentReference", locale)} defaultValue={doc.number} />
                  </DialogFields>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton variant="primary">{t("doc.recordPayment", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            </div>
          ) : null}

          {/* Money going back. A credit note lowers what they owe; if they had already
              paid, the cash still has to leave, and until this existed the statement
              showed a customer refunded in full a year ago sitting in credit for ever. */}
          {isPartner && canPay && doc.amount_paid_cents > 0 ? (
            <div className="mt-3 border-t border-sand-100 pt-3">
              <p className="text-sm font-medium text-sand-900">{t("doc.refundTitle", locale)}</p>
              <p className="mt-0.5 text-sm text-sand-600">
                {inCreditCents > 0
                  ? `${t("doc.refundInCredit", locale)} ${rands(inCreditCents)}`
                  : t("doc.refundHint", locale)}
              </p>
              <ConfirmDialog
                action={recordRefund}
                triggerLabel={t("doc.recordRefund", locale)}
                triggerVariant="ghost"
                triggerSize="sm"
                triggerClassName="mt-2"
                title={t("doc.refundTitle", locale)}
                intro={t("doc.refundBody", locale)}
                facts={[{ label: t("doc.paidSoFar", locale), value: rands(doc.amount_paid_cents) }]}
                confirmLabel={t("doc.recordRefund", locale)}
                cancelLabel={t("common.cancel", locale)}
                closeLabel={t("ui.close", locale)}
              >
                <RequestIdInput action="documents:record-refund" />
                <input type="hidden" name="document_id" value={doc.id} />
                <Field label={t("doc.refundAmount", locale)} htmlFor="refund_amount">
                  <Input
                    id="refund_amount"
                    name="amount"
                    inputMode="decimal"
                    required
                    defaultValue={inCreditCents > 0 ? String(inCreditCents / 100) : ""}
                  />
                </Field>
                <Field label={t("doc.refundPaidOn", locale)} htmlFor="refund_paid_on">
                  <Input id="refund_paid_on" name="paid_on" type="date" defaultValue={todayLocal()} />
                </Field>
                <Field label={t("doc.refundWhy", locale)} htmlFor="refund_note">
                  <Input id="refund_note" name="note" maxLength={200} />
                </Field>
              </ConfirmDialog>
            </div>
          ) : null}

          {isPartner && !canPay ? <p className="text-sm text-sand-500">{t("doc.paymentsUpgrade", locale)}</p> : null}
        </Card>
      ) : null}
    </PageContainer>
  );
}

/** Change one line of a draft: the same fields as adding one, filled in. */
function EditLineDialog({ docId, line, locale }: { docId: string; line: DocLine; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("common.edit", locale)}
      triggerVariant="ghost"
      triggerSize="sm"
      title={t("doc.editLine", locale)}
      description={line.description}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={updateDocumentLine}>
        <input type="hidden" name="document_id" value={docId} />
        <input type="hidden" name="line_id" value={line.id ?? ""} />
        <DialogFields columns={1}>
          <TextField name="description" label={t("doc.lineDescription", locale)} defaultValue={line.description} required />
          <SelectField name="kind" label={t("doc.lineKind", locale)} defaultValue={line.kind}>
            <option value="part">{t("lineKind.part", locale)}</option>
            <option value="labour">{t("lineKind.labour", locale)}</option>
            <option value="other">{t("lineKind.other", locale)}</option>
          </SelectField>
          <TextField name="part_no" label={t("doc.linePartNo", locale)} defaultValue={line.part_no ?? ""} />
          <TextField name="qty" type="number" step="0.01" min="0" label={t("doc.lineQty", locale)} defaultValue={String(line.qty)} />
          <TextField
            name="unit_price"
            inputMode="decimal"
            label={t("doc.lineUnitRands", locale)}
            hint={t("doc.lineExVatHint", locale)}
            defaultValue={(line.unit_price_cents / 100).toFixed(2)}
            required
          />
          <label className="flex items-center gap-3 text-sm text-sand-700">
            <input type="checkbox" name="incl_vat" className="h-5 w-5 rounded border-sand-300 text-brand-ink" />
            {t("doc.priceInclVat", locale)}
          </label>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
