import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { Photo } from "@/components/ui/photo";
import { notFound, redirect } from "next/navigation";
import { requireProfile, currentWorkshop, homePathFor, roleOn } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t, type Lang } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { CorrectionPanel } from "@/components/documents/correction-panel";
import { EmailDocument, type EmailAttempt } from "@/components/documents/email-document";
import { ReviseDocument } from "@/components/documents/revise-document";
import { RevisionHistory, type Revision } from "@/components/documents/revision-history";
import { num, shortDate, todayLocal, vatPercent, whenText } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { brandingFrom, brandingOf, onBrand } from "@/lib/branding";
import { signedBrandingUrl, signedDocUrl } from "@/lib/partner-media";
import { resolveLayout, documentTitle, cellPadding } from "@/lib/doc-layout";
import { invoiceInCreditCents, invoiceOwedCents, isUnnumbered, outstandingCents, shownNumber, isEditable, type BillTo, type DocKind, type DocStatus, type DocSource, type DocLine } from "@/lib/partner-docs";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { TextField, TextareaField, SelectField } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { Badge } from "@/components/ui/badge";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TrashIcon, DownloadIcon, PlusIcon, SendIcon, CopyIcon } from "@/components/ui/icons";
import { Fact, FactList } from "@/components/ui/facts";
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import { removeDocumentLine, updateBillTo, updateDocumentLine, updateDocument, sendDocument, convertQuoteToInvoice, acceptDocument, declineDocument, recordPayment, removePayment, deleteDraft, recordRefund } from "../actions";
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
import { DocStanding } from "@/components/documents/doc-standing";
import { AddLines } from "@/components/documents/add-lines";
import { GoToLinks } from "@/components/ui/action-bar";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { Disclosure } from "@/components/ui/disclosure";
import { copyDocument, addDocumentLine } from "@/app/(app)/documents/actions";
import { CustomerSaidNo, CustomerSaidYes, ExtendQuote } from "@/components/documents/quote-answers";
import { BankDetails } from "@/components/documents/bank-details";
import { publicDocumentUrl } from "@/lib/public-url";
import { waSendHref } from "@/lib/contact";
import { shiftDay } from "@/lib/days";
import { qtyText } from "@/lib/num";
import { keepWords } from "@/components/ui/keep-words";
import { BillToFields } from "@/components/documents/bill-to-fields";
import { amountBox } from "@/lib/typed-number";
import { LineMenu } from "@/components/documents/line-menu";
import { Sum, SumRow } from "@/components/ui/sum";

/**
 * One quote or invoice, as both sides see it (F14c/F14d).
 *
 * The document itself renders identically for the partner and the farmer, same
 * letterhead, same lines, same totals, because a disagreement about what was sent is
 * the one thing a system like this must never cause. What differs is the card above it,
 * which says where it stands and holds the next step (29 Dec 2026, open request 48): the
 * partner sends, converts and records a payment; the farmer accepts, declines and pays.
 * Under it only what this document has: payments, notes, earlier versions, and, closed
 * until asked for, the ways to put a mistake right.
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

/** A document that belongs with this one: a note on an invoice, an invoice from a quote. */
type RelatedDoc = { id: string; kind: DocKind; number: string; total_cents: number; status: DocStatus; issue_date: string; stage_label: string | null };

const KIND_KEY: Record<DocKind, string> = {
  quote: "doc.kindQuote",
  invoice: "doc.kindInvoice",
  credit_note: "doc.kindCreditNote",
  debit_note: "doc.kindDebitNote",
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
  sent_at: string | null; viewed_at: string | null;
  /** The customer's own page, /d/<token>. */
  public_token: string;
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
  // As the farm the document is with sees them: a driver there reads none, an owner or a manager decides.
  const role = await roleOn(doc.farm_id, profile);
  if (role === "operator") redirect(`${homePathFor(profile.role)}?denied=1`);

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
      // What belongs with this one: the notes raised against an invoice, the invoices a quote
      // became. Read through RLS, so a farmer sees the corrections to their own invoice and a
      // partner sees theirs; neither sees the other's drafts.
      supabase
        .from("partner_documents")
        .select("id, kind, number, total_cents, status, issue_date, stage_label")
        .eq(doc.kind === "quote" ? "quote_id" : "corrects_document_id", id)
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
    { data: machineData }, { data: clientVehicleData }, { data: relatedData }, { data: emailData }, { data: revisionData },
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
  // The notes raised against this invoice, or the invoices this quote became.
  const related = (relatedData ?? []) as RelatedDoc[];
  const notes = related.filter((d) => d.kind === "credit_note" || d.kind === "debit_note");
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
  const isFarmDecider = role === "owner" || role === "manager";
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
  const creditedCents = notes.filter((n) => n.kind === "credit_note" && issued(n)).reduce((s, c) => s + c.total_cents, 0);
  const debitedCents = notes.filter((n) => n.kind === "debit_note" && issued(n)).reduce((s, n) => s + n.total_cents, 0);
  const primary = brand.brand_primary ?? "#00572c";
  const vatRegistered = doc.vat_rate_bps > 0;
  const kindLabel = documentTitle(doc.kind, layout, locale, vatRegistered);
  // A built draft has no number yet (20261209170000): it is numbered when sent.
  const unnumbered = isUnnumbered(doc.number);
  const numberShown = shownNumber(doc.number, t("doc.unnumberedShort", locale));
  const cell = cellPadding(layout.density);

  // == Where it stands: the card at the top ==================================
  const say = (key: string, put: Record<string, string> = {}) =>
    Object.entries(put).reduce((text, [name, value]) => text.replace(`{${name}}`, () => value), t(key, locale));
  const today = todayLocal();
  const until = doc.due_date ? shortDate(doc.due_date, locale) : "";
  const passed = doc.due_date != null && doc.due_date < today;
  const daysOver = passed && doc.due_date ? Math.round((Date.parse(today) - Date.parse(doc.due_date)) / 86_400_000) : 0;
  const lastPaid = payments.find((p) => !p.is_refund);
  /** A quote whose last day has gone by without an answer. */
  const ranOut = doc.kind === "quote" && (doc.status === "expired" || (doc.status === "sent" && passed));
  /** Still to be answered or paid. */
  const stillOut = doc.status === "sent" || doc.status === "part_paid";
  /** A customer who is not on FLEETWISE: they have nothing until it is sent to them, and they answer by phone. */
  const outside = isPartner && !doc.farm_id;
  const customerName = doc.bill_to_name || farm?.name || say("docStand.customer");
  const stand: { label: string; amount: string; note?: string; late?: boolean; dropped?: boolean } = (() => {
    const amount = rands(doc.total_cents);
    if (doc.status === "draft") {
      return { label: say("docStand.soFar"), amount, note: editable ? say(needsLines ? "docStand.draftEmpty" : "docStand.draftReady") : isPartner ? say("doc.upgradeNeeded") : undefined };
    }
    if (doc.status === "void" || doc.status === "cancelled" || doc.status === "written_off") {
      return { label: say("docStand.dropped"), amount, dropped: true, note: (isPartner ? (doc.status === "written_off" ? doc.written_off_reason : doc.void_reason) : null) ?? undefined };
    }
    if (doc.kind === "quote") {
      if (doc.status === "accepted") {
        const billed = billing?.billed_cents ?? 0;
        return {
          label: say("docStand.agreed"),
          amount,
          note: billed > 0 && billing
            ? billing.remaining_cents > 0
              ? say("docStand.billedSoFar", { billed: rands(billed), left: rands(billing.remaining_cents) })
              : say("docStand.allBilled")
            : say(isPartner ? "docStand.theySaidYesNote" : "docStand.youSaidYesNote"),
        };
      }
      if (doc.status === "declined") return { label: say("docStand.quoted"), amount, note: doc.declined_reason ? say("docStand.because", { reason: doc.declined_reason }) : undefined };
      if (ranOut) return { label: say("docStand.quoted"), amount, note: say(isFarmDecider && doc.status === "sent" ? "docStand.validWasAsk" : "docStand.validWas", { date: until }), late: true };
      return {
        label: say("docStand.quoted"),
        amount,
        note: isFarmDecider
          ? (until ? say("docStand.answerBy", { date: until }) : say("docStand.answer"))
          : (until ? say("docStand.waitingUntil", { date: until }) : say("docStand.waiting")),
      };
    }
    if (doc.kind !== "invoice") return { label: say(doc.kind === "credit_note" ? "doc.totalCredited" : "doc.totalDebited"), amount };
    if (inCreditCents > 0) return { label: say("doc.inCreditNow"), amount: rands(inCreditCents), note: say(isPartner ? "docStand.theyOverpaid" : "docStand.youOverpaid") };
    if (balance <= 0) return { label: say("docStand.paid"), amount, note: lastPaid ? say("docStand.paidOn", { date: shortDate(lastPaid.paid_on, locale) }) : undefined };
    return {
      label: say("doc.balanceDue"),
      amount: rands(balance),
      note: !until ? undefined : daysOver > 0 ? say(daysOver === 1 ? "docStand.lateOne" : "docStand.late", { n: String(daysOver), date: until }) : say("docStand.dueBy", { date: until }),
      late: daysOver > 0,
    };
  })();

  // Who it was emailed to, and whether they looked: what a contractor is asked the next day.
  const lastSent = emailHistory.find((e) => e.status === "sent");
  const mailFailed = emailHistory[0]?.status === "failed";
  const emailed = !isPartner || !stillOut ? null : (
    <>
      {mailFailed ? (
        <span className="font-medium text-status-overdue">{say("docStand.mailFailed", { to: emailHistory[0].to_email })}</span>
      ) : lastSent ? (
        say("email.lastSent", { to: lastSent.to_email, when: whenText(lastSent.created_at, locale) })
      ) : (
        say("email.never", { name: customerName })
      )}
      {doc.viewed_at ? <> {say("docStand.opened", { when: whenText(doc.viewed_at, locale) })}</> : null}
    </>
  );
  const unpaid = doc.kind === "invoice" && balance > 0 && doc.status !== "draft" && doc.status !== "written_off";
  const nothingBilled = billing == null || (billing.billed_cents === 0 && billing.draft_cents === 0);
  // A farm on FLEETWISE that said yes out loud but not on its screen may be billed a deposit; any other customer's yes is
  // written down first ("They said yes").
  const maySplit = isPartner && canBuild && doc.kind === "quote" && billing != null
    && (doc.status === "accepted" || (doc.status === "sent" && !outside && !ranOut));
  const reached = lastSent != null || doc.viewed_at != null;
  /** Finished, but the customer does not have it: sending it is the next step. */
  const sendFirst = outside && stillOut && !ranOut && !reached;
  // What it is called on a screen; the document itself carries its full title ("Tax invoice").
  const plainKind = t(KIND_KEY[doc.kind], locale);
  const title = unnumbered ? plainKind : `${plainKind} ${numberShown}`;
  const waText = say(doc.kind === "quote" ? "email.waQuote" : "email.waOther", {
    label: title, name: brand.name, amount: rands(doc.kind === "invoice" ? balance : doc.total_cents), link: publicDocumentUrl(doc.public_token),
  });
  const sendButton = doc.status !== "draft" && (isPartner || isFarmDecider) ? (
    <EmailDocument
      key="email"
      documentId={doc.id}
      defaultTo={doc.bill_to_email ?? ""}
      history={emailHistory}
      copy={!isPartner}
      whatsapp={isPartner ? waSendHref(doc.bill_to_phone, waText) : undefined}
      openNow={sendFirst && Boolean(sp.sent)}
      triggerVariant={sendFirst ? "primary" : "secondary"}
      locale={locale}
    />
  ) : null;
  const mayCopy = canBuild && doc.source === "built" && doc.status !== "draft" && (doc.kind === "quote" || doc.kind === "invoice");
  const copyButton = (look: "button" | "menuItem") => (
    <ConfirmDialog
      key="copy"
      action={copyDocument}
      triggerLook={look}
      triggerLabel={t(doc.kind === "quote" ? "docCopy.quote" : "docCopy.invoice", locale)}
      triggerIcon={<CopyIcon />}
      triggerVariant="primary"
      title={t(doc.kind === "quote" ? "docCopy.quote" : "docCopy.invoice", locale)}
      intro={t("docCopy.body", locale)}
      confirmLabel={t("docCopy.do", locale)}
      cancelLabel={t("common.cancel", locale)}
      closeLabel={t("ui.close", locale)}
      tone="brand"
    >
      <RequestIdInput action="documents:copy" />
      <input type="hidden" name="document_id" value={doc.id} />
    </ConfirmDialog>
  );

  const lineMenu = (l: DocLine) => (
    <LineMenu line={l} owner={{ name: "document_id", id: doc.id }} update={updateDocumentLine} remove={removeDocumentLine} vat={doc.vat_rate_bps > 0} locale={locale} />
  );

  const actions = [
    editable && needsLines ? <AddLines key="lines" owner={{ name: "document_id", id: doc.id }} action={addDocumentLine} requestAction="documents:add-line" vatRateBps={doc.vat_rate_bps} first locale={locale} /> : null,
    editable && !needsLines ? (
      <form key="send" action={sendDocument}>
        <input type="hidden" name="document_id" value={doc.id} />
        <SubmitButton leftIcon={<SendIcon />}>{t(SEND_KEY[doc.kind], locale)}</SubmitButton>
      </form>
    ) : null,
    isFarmDecider && doc.kind === "quote" && doc.status === "sent" ? (
      <ConfirmDialog
        key="accept"
        action={acceptDocument}
        triggerLabel={t("doc.accept", locale)}
        triggerVariant="primary"
        title={t("doc.acceptTitle", locale)}
        intro={t("doc.acceptBody", locale)}
        facts={[
          { label: t("doc.total", locale), value: rands(doc.total_cents) },
          { label: t("doc.from", locale), value: brand.name },
        ]}
        consequences={ranOut ? [say("doc.acceptLate", { date: until })] : undefined}
        confirmLabel={t("doc.accept", locale)}
        cancelLabel={t("common.cancel", locale)}
        closeLabel={t("ui.close", locale)}
        tone="brand"
      >
        <input type="hidden" name="document_id" value={doc.id} />
      </ConfirmDialog>
    ) : null,
    isFarmDecider && doc.kind === "quote" && doc.status === "sent" ? (
      <DeclineQuote key="decline" locale={locale} documentId={doc.id} action={declineDocument} />
    ) : null,
    sendFirst ? sendButton : null,
    isPartner && ranOut ? (
      <ExtendQuote key="extend" documentId={doc.id} today={today} until={shiftDay(today, brandingFrom(workshop).quoteValidityDays)} locale={locale} />
    ) : null,
    outside && doc.kind === "quote" && doc.status === "sent" ? (
      <CustomerSaidYes key="yes" documentId={doc.id} name={customerName} amount={rands(doc.total_cents)} main={!sendFirst && !ranOut} locale={locale} />
    ) : null,
    outside && doc.kind === "quote" && doc.status === "sent" ? <CustomerSaidNo key="no" documentId={doc.id} locale={locale} /> : null,
    // Turned down: the way on is another offer, and it starts from this one.
    mayCopy && doc.kind === "quote" && doc.status === "declined" ? copyButton("button") : null,
    isPartner && canBuild && doc.kind === "quote" && doc.status === "accepted" && nothingBilled ? (
      <form key="convert" action={convertQuoteToInvoice}>
        <RequestIdInput action="documents:convert" />
        <input type="hidden" name="document_id" value={doc.id} />
        <SubmitButton>{t("doc.convertToInvoice", locale)}</SubmitButton>
      </form>
    ) : null,
    // A deposit before work starts is the commonest part to bill, and the reason a workshop asks
    // for one is that they are about to buy parts.
    maySplit && billing && (nothingBilled || billing.remaining_cents > 0) ? (
      <BillInStages key="stages" documentId={doc.id} billing={billing} triggerVariant={doc.status === "accepted" && !nothingBilled ? "primary" : "secondary"} locale={locale} />
    ) : null,
    // Recording a payment is an event, not a setting: it happens when the money lands, which is
    // rarely the moment you are looking at the invoice. What is owed stands beside the button.
    unpaid && canPay ? (
      <DialogForm
        key="pay"
        trigger={t("doc.recordPayment", locale)}
        triggerIcon={<PlusIcon />}
        triggerVariant={sendFirst ? "secondary" : "primary"}
        title={t("doc.recordPayment", locale)}
        description={`${t("doc.balanceDue", locale)}: ${rands(balance)}`}
        closeLabel={t("ui.close", locale)}
        size="md"
      >
        <form action={recordPayment}>
          <RequestIdInput action="documents:record-payment" />
          <input type="hidden" name="document_id" value={doc.id} />
          <DialogFields columns={1}>
            <DialogPair>
              <TextField name="amount" inputMode="decimal" label={t("doc.paymentAmount", locale)} defaultValue={amountBox(balance)} required />
              <TextField name="paid_on" type="date" label={t("doc.paidOn", locale)} defaultValue={today} max={today} required />
            </DialogPair>
            <DialogPair>
              <SelectField name="method" label={t("doc.paymentMethod", locale)} defaultValue="eft">
                <option value="eft">{t("doc.methodEft", locale)}</option>
                <option value="cash">{t("doc.methodCash", locale)}</option>
                <option value="card">{t("doc.methodCard", locale)}</option>
                <option value="other">{t("doc.methodOther", locale)}</option>
              </SelectField>
              <TextField name="reference" label={t("doc.paymentReference", locale)} defaultValue={doc.number} />
            </DialogPair>
          </DialogFields>
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary">{t("doc.recordPayment", locale)}</SubmitButton>
          </DialogActions>
        </form>
      </DialogForm>
    ) : null,
    isPartner && canPay && doc.kind === "invoice" && inCreditCents > 0 ? (
      <RefundDialog key="refund" doc={doc} inCreditCents={inCreditCents} today={today} locale={locale} variant="primary" />
    ) : null,
  ].filter(Boolean);

  const tools = [
    sendFirst ? null : sendButton,
    // Nothing on it yet: there is nothing to download.
    needsLines ? null : <DownloadLink key="pdf" href={`/api/documents/${doc.id}/pdf`} className={buttonVariants({ variant: "secondary" })} labels={downloadLabels(locale)}>
      <DownloadIcon /> {t("doc.downloadPdf", locale)}
    </DownloadLink>,
  ].filter(Boolean);

  const goTo = [
    doc.work_request_id ? { href: `/work/${doc.work_request_id}`, label: t("doc.viewWorkRequest", locale) } : null,
    doc.quote_id ? { href: `/documents/${doc.quote_id}`, label: t("doc.viewQuote", locale) } : null,
    doc.corrects_document_id ? { href: `/documents/${doc.corrects_document_id}`, label: t("doc.viewInvoice", locale) } : null,
    doc.machine_id && machine ? { href: `/machines/${doc.machine_id}`, label: machine.name } : null,
  ].filter((link): link is { href: string; label: string } => link != null);

  return (
    <PageContainer>
      {/* The document below carries its own kind and number, so the screen header is
          left off a printout rather than printed twice above it. */}
      <PageHeader
        title={title}
        back={{ href: backHref(sp.from, "/documents"), label: t("doc.title", locale) }}
        className="print:hidden"
        menu={editable ? (
          <ActionMenu title={title} label={t("nav.more", locale)} closeLabel={t("ui.close", locale)}>
            <ConfirmDialog
              action={deleteDraft}
              triggerLook="menuItem"
              triggerLabel={t("doc.deleteDraft", locale)}
              triggerIcon={<TrashIcon />}
              title={t("doc.deleteDraftTitle", locale)}
              intro={t("doc.deleteDraftBody", locale)}
              confirmLabel={t("doc.deleteDraft", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="document_id" value={doc.id} />
            </ConfirmDialog>
          </ActionMenu>
        ) : mayCopy && doc.status !== "declined" ? (
          <ActionMenu title={title} label={t("nav.more", locale)} closeLabel={t("ui.close", locale)}>{copyButton("menuItem")}</ActionMenu>
        ) : undefined}
      />

      <Flash tone="error" message={docError(sp.error, locale)} />
      <Flash tone="success" message={sp.saved || sp.added || sp.paid ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.sent && !outside ? t("doc.sentFlash", locale) : undefined} />
      <Flash tone="success" message={sp.answered ? t(sp.answered === "yes" ? "docAnswer.savedYes" : "ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.copied ? t("docCopy.done", locale) : undefined} />
      <Flash tone="success" message={sp.accepted ? t("doc.acceptedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.converted ? t("doc.convertedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.staged ? t("stage.createdFlash", locale) : undefined} />
      <Flash tone="success" message={sp.revised ? t("revise.savedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.refunded ? t("doc.refundedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.written_off ? t("doc.writtenOffFlash", locale) : undefined} />

      <DocStanding
        {...stand}
        badge={<DocStatusBadge value={doc.status} locale={locale} />}
        footer={emailed || (isPartner && !canPay && unpaid) ? (
          <>
            {emailed ? <p>{emailed}</p> : null}
            {isPartner && !canPay && unpaid ? <p>{t("doc.paymentsUpgrade", locale)}</p> : null}
          </>
        ) : undefined}
        actions={actions.length > 0 ? actions : undefined}
        tools={tools}
      />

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
            <Photo src={logoUrl} alt="" size="thumb" priority className="h-11 w-11 rounded bg-white/90" fit="contain" imgClassName="p-0.5" />
          ) : null}
          <div className="min-w-0">
            <p className={`truncate text-lg font-bold ${layout.accent_style === "band" ? "" : "text-sand-900"}`}>{brand.name}</p>
            <p className={`truncate text-xs ${layout.accent_style === "band" ? "opacity-90" : "text-sand-600"}`}>
              {keepWords([
                brand.reg_number,
                layout.show_vat_number && brand.vat_number
                  ? `${t("partnerSettings.vatNo", locale)} ${brand.vat_number}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · "))}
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
            <div className="mb-1 flex min-h-6 items-center justify-between gap-4 sm:justify-start">
              <p className="text-sm font-semibold text-sand-700">{layout.bill_to_label ?? t("doc.billTo", locale)}</p>
              {/* What prints here is what a tax invoice stands or falls by, so it is put right where it is read. */}
              {editable && doc.source === "built" ? (
                <span className="-my-2 inline-flex shrink-0 print:hidden">
                  <DialogForm
                    trigger={t("common.edit", locale)}
                    triggerLabel={`${t("common.edit", locale)}: ${t("doc.customerDetails", locale)}`}
                    triggerVariant="secondary"
                    triggerSize="sm"
                    title={t("doc.customerDetails", locale)}
                    description={t("doc.customerDetailsOnly", locale)}
                    closeLabel={t("ui.close", locale)}
                    size="md"
                  >
                    <form action={updateBillTo}>
                      <input type="hidden" name="document_id" value={doc.id} />
                      <DialogFields>
                        <BillToFields value={doc} nameRequired locale={locale} />
                        <TextField fieldClassName="sm:col-span-2" name="bill_to_reference" label={t("doc.theirReference", locale)} hint={t("doc.theirReferenceHint", locale)} maxLength={200} autoComplete="off" defaultValue={doc.bill_to_reference ?? ""} />
                      </DialogFields>
                      <DialogActions cancelLabel={t("common.cancel", locale)}>
                        <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                      </DialogActions>
                    </form>
                  </DialogForm>
                </span>
              ) : null}
            </div>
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
          <dl className="grid grid-cols-2 content-start gap-x-3 gap-y-1 text-sm sm:text-right">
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
                    {keepWords(l.description)}
                  </p>
                  {l.part_no ? <p className="break-words text-xs text-sand-500">{l.part_no}</p> : null}
                  <p className="text-xs tabular-nums text-sand-600">
                    {layout.show_unit_price
                      ? `${qtyText(l.qty)} × ${rands(l.unit_price_cents)}`
                      : `${t("doc.lineQty", locale)} ${qtyText(l.qty)}`}
                  </p>
                </div>
                <p className="shrink-0 font-medium tabular-nums text-sand-900">{rands(l.line_total_cents)}</p>
                {editable ? lineMenu(l) : null}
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
                  {editable ? <Th><span className="sr-only">{t("common.actions", locale)}</span></Th> : null}
                </Tr>
              </Thead>
              <Tbody className="divide-y divide-sand-50">
                {lines.map((l, i) => (
                  <Tr key={l.id}>
                    {layout.show_line_numbers ? (
                      <Td className={`${cell} tabular-nums text-sand-500`}>{i + 1}</Td>
                    ) : null}
                    <Td className={cell}>
                      <span className="text-sand-900">{keepWords(l.description)}</span>
                      {l.part_no ? <span className="block text-xs text-sand-500">{l.part_no}</span> : null}
                    </Td>
                    <Td className={`${cell} text-right tabular-nums text-sand-700`}>{qtyText(l.qty)}</Td>
                    {layout.show_unit_price ? (
                      <Td className={`${cell} text-right tabular-nums text-sand-700`}>{rands(l.unit_price_cents)}</Td>
                    ) : null}
                    <Td className={`${cell} text-right font-medium tabular-nums text-sand-900`}>{rands(l.line_total_cents)}</Td>
                    {editable ? (
                      <Td className="w-14 py-1 text-right">{lineMenu(l)}</Td>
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
        {editable && doc.source !== "uploaded" && !needsLines ? (
          <div className="border-t border-sand-100 px-4 py-4 print:hidden sm:[&_button]:w-auto">
            <AddLines owner={{ name: "document_id", id: doc.id }} action={addDocumentLine} requestAction="documents:add-line" vatRateBps={doc.vat_rate_bps} first={false} locale={locale} />
          </div>
        ) : null}

        {/* Totals, ex-VAT, VAT, then the number the farmer actually pays. */}
        <div className="border-t border-sand-100 px-4 py-4">
          <Sum className="ml-auto sm:max-w-xs">
            <SumRow label={doc.vat_rate_bps > 0 ? t("doc.subtotal", locale) : t("doc.subtotalNoVat", locale)}>{rands(doc.subtotal_cents)}</SumRow>
            {doc.discount_cents > 0 ? <SumRow label={t("doc.discount", locale)}>{lessRands(doc.discount_cents)}</SumRow> : null}
            {/* A partner who is not VAT registered issues no VAT line at all, showing
                "VAT 0%" would still be a claim about tax they do not charge. */}
            {doc.vat_rate_bps > 0 ? <SumRow label={`${t("doc.vat", locale)} (${vatPercent(doc.vat_rate_bps)})`}>{rands(doc.vat_cents)}</SumRow> : null}
            <SumRow
              total
              /* A note's total is not "to pay": the PDF has always said so, the screen did not. */
              label={doc.kind === "credit_note"
                ? t("doc.totalCredited", locale)
                : doc.kind === "debit_note"
                  ? t("doc.totalDebited", locale)
                  : (layout.total_label ?? t("doc.total", locale))}
            >
              {rands(doc.total_cents)}
            </SumRow>
            {/* The sum behind "Still owed", line by line: debit notes add, payments and credit
                notes take off (invoiceOwedCents). */}
            {doc.kind === "invoice" && (doc.amount_paid_cents > 0 || creditedCents > 0 || debitedCents > 0) ? (
              <>
                {debitedCents > 0 ? <SumRow label={t("doc.debitNotesAdd", locale)}>+{rands(debitedCents)}</SumRow> : null}
                {doc.amount_paid_cents > 0 ? <SumRow tone="ok" label={t("doc.paidSoFar", locale)}>{lessRands(doc.amount_paid_cents)}</SumRow> : null}
                {creditedCents > 0 ? <SumRow tone="ok" label={t("doc.creditNotesLess", locale)}>{lessRands(creditedCents)}</SumRow> : null}
                <SumRow total label={t("doc.balanceDue", locale)}>{rands(balance)}</SumRow>
                {inCreditCents > 0 ? <SumRow label={t("doc.inCreditNow", locale)}>{rands(inCreditCents)}</SumRow> : null}
              </>
            ) : null}
          </Sum>
        </div>

        {(doc.notes || (layout.show_banking && brand.bank_name) || doc.terms || brand.footer
          || (layout.show_thanks && layout.thanks_text) || layout.show_signature) && (
          <footer className="flex flex-col gap-3 border-t border-sand-100 bg-sand-50/60 px-4 py-4 text-sm">
            {doc.notes ? <p className="whitespace-pre-line text-sand-700">{keepWords(doc.notes)}</p> : null}
            {layout.show_banking && doc.kind === "invoice" && brand.bank_name ? (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-sand-700">{t("doc.howToPay", locale)}</p>
                <BankDetails brand={brand} reference={numberShown} locale={locale} />
              </div>
            ) : null}
            {doc.terms ? <p className="whitespace-pre-line text-xs text-sand-500">{keepWords(doc.terms)}</p> : null}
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

      <GoToLinks label={t("goTo.label", locale)} links={goTo} className="print:hidden" />

      {/* The draft's own fields: the subject, the dates, a discount, the notes and terms. Set
          once and then read, unlike the lines, which are the repeated act of building it. */}
      {editable ? (
        <Card>
          <CardHeader
            action={
              <DialogForm
                trigger={t("common.edit", locale)}
                triggerVariant="secondary"
                triggerSize="sm"
                title={t("doc.details", locale)}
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
                    <DialogPair>
                      <TextField name="issue_date" type="date" label={t("doc.issued", locale)} defaultValue={doc.issue_date} />
                      <TextField
                        name="due_date"
                        type="date"
                        label={t(doc.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)}
                        defaultValue={doc.due_date ?? ""}
                      />
                    </DialogPair>
                    <TextField name="discount" inputMode="decimal" label={t("doc.discountRands", locale)} defaultValue={doc.discount_cents ? amountBox(doc.discount_cents) : ""} />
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
      ) : null}

      {/* == Payments =============================================== */}
      {doc.kind === "invoice" && payments.length > 0 ? (
        <Card className="print:hidden">
          {/* Money going back. A credit note lowers what they owe; if they had already paid, the
              cash still has to leave, and until this existed the statement showed a customer
              refunded in full a year ago sitting in credit for ever. */}
          <CardHeader
            action={isPartner && canPay && doc.amount_paid_cents > 0 && inCreditCents <= 0 ? (
              <RefundDialog doc={doc} inCreditCents={0} today={today} locale={locale} variant="secondary" />
            ) : undefined}
          >
            <CardTitle>{t("doc.payments", locale)}</CardTitle>
          </CardHeader>
          <ul className="divide-y divide-edge-soft">
            {payments.map((p) => {
              const amount = p.is_refund ? `−${rands(Math.abs(p.amount_cents))}` : rands(p.amount_cents);
              return (
                <li key={p.id} className="py-3 first:pt-0 last:pb-0">
                  <RowHead
                    badges={p.is_refund ? <Badge tone="warning">{t("doc.refundBadge", locale)}</Badge> : undefined}
                    menu={
                      canPay ? (
                        <ActionMenu title={amount} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
                          <ConfirmDialog
                            action={removePayment}
                            triggerLook="menuItem"
                            triggerLabel={t("doc.removePaymentMenu", locale)}
                            triggerIcon={<TrashIcon />}
                            title={t("doc.removePayment", locale)}
                            intro={amount}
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
                    <p className="font-semibold tabular-nums text-ink">{amount}</p>
                    <p className="mt-0.5 break-words text-sm text-ink-muted">
                      {keepWords([shortDate(p.paid_on, locale), p.method ? methodLabel(p.method, locale) : null, p.reference].filter(Boolean).join(" · "))}
                    </p>
                    {p.note ? <p className="mt-0.5 break-words text-sm text-ink-muted">{p.note}</p> : null}
                  </RowHead>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {/* The invoices a quote became, the notes raised against an invoice. */}
      {related.length > 0 ? (
        <section className="flex flex-col gap-3 print:hidden">
          <ListHeading count={related.length}>{t(doc.kind === "quote" ? "doc.invoicesFromQuote" : "doc.notesOnInvoice", locale)}</ListHeading>
          <RowList>
            {related.map((d) => (
              <LinkRow
                key={d.id}
                href={`/documents/${d.id}`}
                title={isUnnumbered(d.number) ? t(KIND_KEY[d.kind], locale) : `${t(KIND_KEY[d.kind], locale)} ${d.number}`}
                figure={d.kind === "credit_note" ? `−${rands(d.total_cents)}` : rands(d.total_cents)}
                sub={d.stage_label ?? undefined}
                badges={<DocStatusBadge value={d.status} locale={locale} />}
                meta={shortDate(d.issue_date, locale)}
              />
            ))}
          </RowList>
        </section>
      ) : null}

      {/* On a stage invoice, where this one sits in the whole job. */}
      {doc.billing_stage && billing ? (
        <Disclosure summary={t("stage.partOfTitle", locale)} className="print:hidden">
          <FactList>
            <Fact label={t("stage.quoted", locale)} value={rands(billing.quoted_cents)} />
            <Fact label={t("stage.billed", locale)} value={rands(billing.billed_cents)} />
            <Fact label={t("stage.remaining", locale)} value={rands(billing.remaining_cents)} />
          </FactList>
        </Disclosure>
      ) : null}

      <RevisionHistory revisions={revisions} locale={locale} />

      {isPartner ? (
        <CorrectionPanel
          doc={{
            id: doc.id,
            kind: doc.kind,
            status: doc.status,
            number: doc.number,
            outstanding_cents: outstandingCents(doc, creditedCents),
          }}
          canBuild={canBuild}
          revise={canBuild && doc.source === "built" && doc.status !== "draft" && doc.status !== "void" ? (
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
              rest={{
                kind: doc.kind, subject: doc.subject, due_date: doc.due_date, discount_cents: doc.discount_cents, notes: doc.notes, terms: doc.terms,
                bill_to_name: doc.bill_to_name, bill_to_contact: doc.bill_to_contact, bill_to_email: doc.bill_to_email, bill_to_phone: doc.bill_to_phone,
                bill_to_address: doc.bill_to_address, bill_to_vat_number: doc.bill_to_vat_number, bill_to_reg_number: doc.bill_to_reg_number,
                bill_to_reference: doc.bill_to_reference,
              }}
              vatRateBps={doc.vat_rate_bps}
              totalCents={doc.total_cents}
              amountPaidCents={doc.amount_paid_cents}
              locale={locale}
            />
          ) : undefined}
          locale={locale}
        />
      ) : null}
    </PageContainer>
  );
}

/** Money going back to the customer: the first thing to do when they paid too much, else beside the payments. */
function RefundDialog({ doc, inCreditCents, today, variant, locale }: {
  doc: Pick<Doc, "id" | "amount_paid_cents">;
  inCreditCents: number;
  today: string;
  variant: "primary" | "secondary";
  locale: Lang;
}) {
  return (
    <DialogForm
      trigger={t("doc.recordRefund", locale)}
      triggerVariant={variant}
      triggerSize={variant === "primary" ? "md" : "sm"}
      title={t("doc.refundTitle", locale)}
      description={t("doc.refundBody", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={recordRefund}>
        <RequestIdInput action="documents:record-refund" />
        <input type="hidden" name="document_id" value={doc.id} />
        <DialogFields columns={1}>
          <DialogPair>
            <TextField
              name="amount"
              inputMode="decimal"
              label={t("doc.refundAmount", locale)}
              hint={`${t("doc.paidSoFar", locale)}: ${rands(doc.amount_paid_cents)}`}
              defaultValue={inCreditCents > 0 ? amountBox(inCreditCents) : ""}
              required
            />
            <TextField name="paid_on" type="date" label={t("doc.refundPaidOn", locale)} defaultValue={today} max={today} required />
          </DialogPair>
          <TextField name="note" label={t("doc.refundWhy", locale)} maxLength={200} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("doc.recordRefund", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
