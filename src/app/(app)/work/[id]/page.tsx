import Link from "next/link";
import { shownNumber } from "@/lib/partner-docs";
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/errors";
import { Photo } from "@/components/ui/photo";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { requireProfile, effectiveFarmRole, checkWorkshopEntitlement } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { rands } from "@/lib/money";
import { shortDate, daysAgo, whenText } from "@/lib/format";
import { t } from "@/lib/i18n";
import { workStatusLabel, workKindLabel, workPriorityChip, workPriorityTone, awaitingAnswer } from "@/lib/work";
import { WorkRequestMedia } from "@/components/work-request-media";
import { UploadDocument } from "@/components/partner/upload-document";
import { IntakeAcknowledgement } from "@/components/jobcards/intake-acknowledgement";
import { canConvertWorkRequest, canRecordWorkAmount, workTransitions } from "@/lib/work-lifecycle";
import { createDocument, convertQuoteToInvoice } from "../../documents/actions";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Flash } from "@/components/ui/flash";
import { buttonVariants } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { Fact, FactList } from "@/components/ui/facts";
import { Stepper } from "@/components/ui/stepper";
import { JobCardsIcon, DocumentsIcon, MachinesIcon, UserIcon, PaperclipIcon, ComposeIcon, PartnersIcon, CashIcon, ReceiptIcon } from "@/components/ui/icons";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { isUuid } from "@/lib/ids";
import {
  updateWorkRequestStatus, addWorkRequestNote, setWorkRequestQuote,
  setWorkRequestInvoice, convertToJobCard, assignWorkRequestProvider,
} from "../actions";
import { Textarea } from "@/components/ui/textarea";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { ContactButtons } from "@/components/contact-buttons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { addPeopleOnRecord } from "@/lib/people";
import { cn } from "@/components/ui/cn";
import { SeenMark } from "@/components/seen-mark";
import { NextSteps } from "@/components/ui/next-steps";

type WorkRequest = {
  id: string; farm_id: string; machine_id: string; workshop_id: string | null;
  kind: string; status: string; priority: string; title: string | null; description: string | null;
  quote_amount_cents: number | null; invoice_amount_cents: number | null; vat_rate_bps: number | null;
  job_card_id: string | null; created_at: string; updated_at: string;
};
type Machine = { id: string; name: string; type: string; meter_type: string; current_reading: number | null; status: string };
type Workshop = { id: string; name: string; kind: string; phone: string | null; whatsapp: string | null; email: string | null; area: string | null };
type Event = { id: string; from_status: string | null; to_status: string; note: string | null; by_user: string | null; created_at: string };
type Attachment = { id: string; kind: string; storage_path: string | null; url: string | null; created_at: string };
/** The customer as the contractor's own book has them: how to reach them about this request. */
type BookClient = { id: string; contact_name: string | null; phone: string | null; whatsapp: string | null; email: string | null };

const savedMsg: Record<string, string> = {
  "1": "ui.saved", note: "ui.saved", quote: "work.quoteSaved", invoice: "work.invoiceSaved",
};

/** Eight statuses, six steps a person recognises: viewed is still "requested". */
const STEP_OF: Record<string, number> = { requested: 0, viewed: 0, quoted: 1, accepted: 2, in_progress: 3, completed: 4, invoiced: 4, closed: 5 };

/**
 * One work request, between a farm and its contractor.
 *
 * It used to open with a sideways-scrolling strip of eight status chips, a vehicle card
 * inside a card, and a "Next step" paragraph explaining the general rules of quoting. Now
 * it says where the request is, what THIS person does next, and states the money. The
 * transitions, permissions and document rules are exactly the ones in work-lifecycle.ts.
 */
export default async function WorkRequestDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const profile = await requireProfile();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const locale = profile.lang;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  const supabase = await createClient();
  // A failed read is the error screen, not a 404 for a request that exists.
  const data = must(await supabase
    .from("work_requests_visible")
    .select("id, farm_id, machine_id, workshop_id, kind, status, priority, title, description, quote_amount_cents, invoice_amount_cents, vat_rate_bps, job_card_id, created_at, updated_at")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle(), "work-request:request");
  const wr = data as WorkRequest | null;
  if (!wr) notFound();
  const resourceRole = profile.role === "workshop" ? "workshop" : await effectiveFarmRole(wr.farm_id, profile);
  const isProvider = resourceRole === "workshop" && !!wr.workshop_id && profile.workshop_id === wr.workshop_id;
  const canWork = resourceRole != null && (["owner", "manager", "mechanic"].includes(resourceRole) || isProvider);
  const canApprove = resourceRole === "owner" || resourceRole === "manager";
  const canBuildDocuments = isProvider && (await checkWorkshopEntitlement("build_documents", profile)).allowed;

  const results = await Promise.all([
    supabase.from("machines").select("id, name, type, meter_type, current_reading, status").eq("id", wr.machine_id).maybeSingle(),
    wr.workshop_id ? supabase.from("workshops").select("id, name, kind, phone, whatsapp, email, area").eq("id", wr.workshop_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from("work_request_events").select("id, from_status, to_status, note, by_user, created_at").eq("work_request_id", id).is("deleted_at", null).order("created_at", { ascending: false }),
    supabase.from("attachments").select("id, kind, storage_path, url, created_at").eq("parent_type", "work_request").eq("parent_id", id).is("deleted_at", null).order("created_at", { ascending: false }),
    supabase.from("partner_documents").select("id, kind, status, number, total_cents").eq("work_request_id", id).is("deleted_at", null).neq("status", "void").order("created_at", { ascending: false }),
    !wr.workshop_id && canApprove ? supabase.from("workshop_links").select("workshop_id, workshops(id, name)").eq("farm_id", wr.farm_id).eq("status", "active").is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
    isProvider ? supabase.from("farms").select("name").eq("id", wr.farm_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    wr.workshop_id ? supabase.from("workshop_links").select("id").eq("farm_id", wr.farm_id).eq("workshop_id", wr.workshop_id).eq("status", "active").is("deleted_at", null).limit(1) : Promise.resolve({ data: [], error: null }),
    isProvider ? supabase.from("partner_clients").select("id, contact_name, phone, whatsapp, email").eq("workshop_id", wr.workshop_id!).eq("farm_id", wr.farm_id).is("deleted_at", null).order("created_at").limit(1) : Promise.resolve({ data: [], error: null }),
  ]);
  // A failed read showed no quotes, no history and no contractor to send it to.
  mustAll(results, "work-request");
  const [machineRes, wsRes, evRes, attRes, docRes, providerRes, farmRes, linkRes, clientRes] = results;
  const stillConnected = (linkRes.data ?? []).length > 0;
  const machine = machineRes.data as Machine | null;
  const workshop = wsRes.data as Workshop | null;
  const events = (evRes.data as Event[] | null) ?? [];
  const attachments = (attRes.data as Attachment[] | null) ?? [];
  const documents = (docRes.data ?? []) as { id: string; kind: string; status: string; number: string; total_cents: number }[];
  const providers = ((providerRes.data ?? []) as unknown as { workshop_id: string; workshops: { id: string; name: string } | { id: string; name: string }[] | null }[])
    .map((link) => Array.isArray(link.workshops) ? link.workshops[0] : link.workshops).filter((item): item is { id: string; name: string } => !!item);
  const userName = await addPeopleOnRecord(supabase, new Map(), events.map((e) => e.by_user));
  const farmName = (farmRes.data as { name: string } | null)?.name ?? null;
  const client = ((clientRes.data ?? []) as BookClient[])[0] ?? null;

  // Batch-sign attachment storage paths (private bucket) → viewable URLs.
  const paths = attachments.map((a) => a.storage_path).filter((p): p is string => !!p);
  const signedByPath = new Map<string, string>();
  if (paths.length > 0) {
    const signed = must(await supabase.storage.from("jobcard-photos").createSignedUrls(paths, 3600), "work-request:photo-urls");
    for (const sgn of signed ?? []) {
      if (sgn.path && sgn.signedUrl) signedByPath.set(sgn.path, sgn.signedUrl);
    }
  }
  const attUrl = (a: Attachment) => (a.storage_path ? signedByPath.get(a.storage_path) : null) ?? (a.url && !a.url.startsWith("demo://") ? a.url : null);

  const isClosed = wr.status === "closed";
  const canQuote = canRecordWorkAmount("quote", wr.status, resourceRole, !!wr.workshop_id) && isProvider;
  const canInvoice = canRecordWorkAmount("invoice", wr.status, resourceRole, !!wr.workshop_id) && isProvider;
  const quickLabels: Record<string, string> = {
    accepted: wr.status === "quoted" && !documents.some((doc) => doc.kind === "quote") ? "work.acceptQuote" : "work.authorizeWork",
    in_progress: "work.startWork", completed: "work.markCompleted", closed: "work.acceptCompletion",
  };
  const quicks = workTransitions(wr.status, resourceRole, !!wr.workshop_id)
    // Opening it is what marks it as seen (SeenMark); nobody has to press for that.
    .filter((status) => status !== "viewed")
    // The job card records the work and checks completion; its status syncs here.
    .filter((status) => !(wr.job_card_id && status === "completed"))
    .filter((status) => !(status === "accepted" && documents.some((doc) => doc.kind === "quote" && doc.status === "sent")))
    .map((status) => ({ status, label: t(quickLabels[status], locale), unpriced: quickLabels[status] === "work.authorizeWork" }));
  const amountKinds: ("quote" | "invoice")[] = [
    ...(canQuote && !documents.some((doc) => doc.kind === "quote") ? ["quote" as const] : []),
    ...(canInvoice && !documents.some((doc) => doc.kind === "invoice") ? ["invoice" as const] : []),
  ];
  // The accepted quote becomes the invoice, lines and all, with one tap. The work page
  // offered a blank invoice instead, so the partner retyped every line of a quote the
  // customer had already said yes to (found on the live test partner, 9 Dec 2026).
  const acceptedQuote = canInvoice && canBuildDocuments
    ? documents.find((doc) => doc.kind === "quote" && doc.status === "accepted") ?? null
    : null;
  const canCreateDocument = canBuildDocuments && (canQuote || canInvoice)
    && !documents.some((doc) => doc.kind === (canInvoice ? "invoice" : "quote") && !["declined", "cancelled", "expired"].includes(doc.status));
  // One they began and never sent: finishing that is the next step, not starting another.
  const draft = isProvider && (canQuote || canInvoice)
    ? documents.find((doc) => doc.status === "draft" && doc.kind === (canInvoice ? "invoice" : "quote")) ?? null
    : null;
  // Their quote waits for this farm's answer, which is given on the quote itself: the card said "Check the quote, then
  // accept it" and had nothing to press (31 Dec 2026).
  const quoteToAnswer = canApprove && !isProvider && wr.status === "quoted"
    ? documents.find((doc) => doc.kind === "quote" && doc.status === "sent") ?? null
    : null;
  const canFileSupplied = !!wr.workshop_id && stillConnected && (canApprove || isProvider) && ["requested", "viewed", "quoted", "completed", "invoiced"].includes(wr.status);
  const canConvert = !wr.job_card_id && canConvertWorkRequest(wr.status, resourceRole, !!wr.workshop_id);
  const canAssign = !wr.workshop_id && canApprove && wr.status === "requested" && providers.length > 0;

  const invoices = documents.filter((doc) => doc.kind === "invoice");
  const billPaid = invoices.length > 0 && invoices.every((doc) => doc.status === "paid");

  // One sentence, for this person, about what happens next.
  const nextKey = isClosed ? "closed"
    : !wr.workshop_id ? (canApprove ? "assign" : "follow")
      : ["requested", "viewed"].includes(wr.status) ? (isProvider ? "providerQuote" : canApprove ? "farmApprove" : "follow")
        : wr.status === "quoted" ? (canApprove ? "farmQuote" : isProvider ? "waitFarm" : "follow")
          : ["accepted", "in_progress"].includes(wr.status) ? (isProvider ? "providerWork" : "farmWorking")
            : wr.status === "completed" ? (isProvider ? "providerInvoice" : "farmCompleted")
              : canApprove ? (billPaid ? "farmClosePaid" : "farmClose") : isProvider ? (billPaid ? "providerPaid" : "providerWaitClose") : "follow";

  const steps = ["requested", "quoted", "agreed", "working", "done", "closed"].map((s) => t(`workview.steps.${s}`, locale));
  const step = STEP_OF[wr.status] ?? 0;
  const kind = workKindLabel(wr.kind, locale);
  const counterpart = isProvider ? farmName : workshop?.name ?? t("work.unassigned", locale);
  const title = machine?.name ?? wr.title ?? kind;
  const about = t("workview.contactAbout", locale).replace("{what}", () => [machine?.name, wr.title ?? kind].filter(Boolean).join(", "));
  // The day it was asked, or the day they opened it: a note added later is neither.
  const waitingSince = wr.status === "viewed"
    ? events.findLast((e) => e.to_status === "viewed")?.created_at ?? wr.updated_at
    : wr.created_at;

  // The ways to put a quote or invoice on this request, the preferred one first. `main` is the page's one green button.
  type Look = "main" | "button" | "menuItem";
  const pressed = (look: Look) => (look === "main" ? { variant: "primary" as const } : { variant: "secondary" as const, size: "sm" as const });
  const opens = (look: Look, icon: ReactNode) => look === "menuItem" ? { triggerLook: "menuItem" as const, triggerIcon: icon }
    : look === "main" ? { triggerVariant: "primary" as const } : { triggerVariant: "secondary" as const, triggerSize: "sm" as const };
  const amountDialog = (which: "quote" | "invoice", look: Look) => (
    <DialogForm
      key={`amount-${which}`}
      trigger={t(which === "quote" ? "work.recordIssuedQuote" : "work.recordIssuedInvoice", locale)}
      title={t(which === "quote" ? "work.recordIssuedQuote" : "work.recordIssuedInvoice", locale)}
      description={which === "invoice" ? t("work.zeroInvoiceHint", locale) : title}
      {...opens(look, <CashIcon />)} closeLabel={closeLabel} size="md"
    >
      <form action={which === "quote" ? setWorkRequestQuote : setWorkRequestInvoice} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={wr.id} />
        <Field label={t(which === "quote" ? "work.quoteAmountLabel" : "work.invoiceAmountLabel", locale)} htmlFor={`${which}_amount`} hint={t("work.amountHint", locale)} required>
          <Input id={`${which}_amount`} name="amount" inputMode="decimal" required />
        </Field>
        <Checkbox name="incl_vat" value="1" label={t("work.inclVat", locale)} />
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t(which === "quote" ? "work.recordQuote" : "work.recordInvoice", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  const moneyActions: ((look: Look) => ReactNode)[] = [
    ...(canCreateDocument && acceptedQuote ? [(look: Look) => (
      <form key="convert" action={convertQuoteToInvoice}>
        <RequestIdInput action="documents:convert" />
        <input type="hidden" name="document_id" value={acceptedQuote.id} />
        <SubmitButton {...pressed(look)} look={look === "menuItem" ? look : undefined} leftIcon={look === "menuItem" ? <ReceiptIcon /> : undefined}>
          {t("work.invoiceFromQuote", locale).replace("{number}", acceptedQuote.number)}
        </SubmitButton>
      </form>
    )] : []),
    ...(canCreateDocument && !acceptedQuote ? [(look: Look) => (
      <form key="create" action={createDocument}>
        <RequestIdInput action="documents:create" />
        <input type="hidden" name="farm_id" value={wr.farm_id} />
        <input type="hidden" name="machine_id" value={wr.machine_id} />
        <input type="hidden" name="work_request_id" value={wr.id} />
        <input type="hidden" name="kind" value={canInvoice ? "invoice" : "quote"} />
        <input type="hidden" name="subject" value={wr.title || kind} />
        <SubmitButton {...pressed(look)} look={look === "menuItem" ? look : undefined} leftIcon={look === "menuItem" ? <DocumentsIcon /> : undefined}>{t(canInvoice ? "work.createInvoice" : "work.createQuote", locale)}</SubmitButton>
      </form>
    )] : []),
    ...(amountKinds.includes("quote") ? [(look: Look) => amountDialog("quote", look)] : []),
    ...(amountKinds.includes("invoice") ? [(look: Look) => amountDialog("invoice", look)] : []),
    ...(canFileSupplied ? [(look: Look) => (
      <DialogForm key="file" trigger={t(isProvider ? "work.fileOwnDocument" : "work.fileSupplierDocument", locale)} title={t(isProvider ? "work.fileOwnDocument" : "work.fileSupplierDocument", locale)} description={title} {...opens(look, <PaperclipIcon />)} closeLabel={closeLabel}>
        <UploadDocument locale={locale} actorId={profile.id} isPartner={isProvider}
          parties={[{ id: wr.workshop_id!, name: workshop?.name ?? "" }]}
          work={{ id: wr.id, farmId: wr.farm_id, machineId: wr.machine_id, workshopId: wr.workshop_id!,
            kind: ["completed", "invoiced"].includes(wr.status) ? "invoice" : "quote" }} />
      </DialogForm>
    )] : []),
  ];
  // For the contractor whose turn it is, the quote or the invoice IS the next step, so it stands with it.
  const billNow = isProvider && (["requested", "viewed"].includes(wr.status) || wr.status === "completed") && (draft != null || moneyActions.length > 0);
  const otherWays = (list: typeof moneyActions) => list.length > 0 ? (
    <ActionMenu title={t("workview.section.money", locale)} label={t("workview.otherWays", locale)} closeLabel={closeLabel} trigger={t("workview.otherWays", locale)}>
      {list.map((render) => render("menuItem"))}
    </ActionMenu>
  ) : null;

  return (
    <PageContainer>
      <IntakeAcknowledgement actorId={profile.id} />
      {isProvider && wr.status === "requested" ? <SeenMark what="request" id={wr.id} /> : null}
      <PageHeader
        back={{ href: "/work", label: t("work.title", locale) }}
        title={title}
        // Where it has got to is the card right under this: only what is out of the ordinary is a chip up here.
        meta={[wr.title && machine ? wr.title : kind, counterpart, t("workview.requestedOn", locale).replace("{date}", shortDate(wr.created_at, locale))].filter(Boolean).join(" · ")}
        badge={wr.priority !== "normal" ? <Badge tone={workPriorityTone(wr.priority)}>{workPriorityChip(wr.priority, locale)}</Badge> : undefined}
        menu={
          <ActionMenu title={title} label={t("nav.more", locale)} closeLabel={closeLabel}>
            {canAssign ? (
              <DialogForm trigger={t("work.assignProvider", locale)} triggerLook="menuItem" triggerIcon={<PartnersIcon />} title={t("work.assignProvider", locale)} description={title} closeLabel={closeLabel} size="md">
                <form action={assignWorkRequestProvider} className="flex flex-col gap-3">
                  <input type="hidden" name="id" value={wr.id} />
                  <Field label={t("work.contractor", locale)} htmlFor="assign_provider" required>
                    <Select id="assign_provider" name="workshop_id" required>
                      {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                    </Select>
                  </Field>
                  <DialogActions cancelLabel={cancelLabel}><SubmitButton variant="primary">{t("work.assignProvider", locale)}</SubmitButton></DialogActions>
                </form>
              </DialogForm>
            ) : null}
            {canWork && !isClosed ? (
              <DialogForm trigger={t("work.addNote", locale)} triggerLook="menuItem" triggerIcon={<ComposeIcon />} title={t("work.addNote", locale)} description={title} closeLabel={closeLabel} size="md">
                <form action={addWorkRequestNote} className="flex flex-col gap-3">
                  <input type="hidden" name="id" value={wr.id} />
                  <Field label={t("work.addNote", locale)} htmlFor="progress_note" required>
                    <Textarea id="progress_note" name="note" rows={3} placeholder={t("work.notePlaceholder", locale)} required />
                  </Field>
                  <DialogActions cancelLabel={cancelLabel}><SubmitButton variant="primary">{t("work.addNote", locale)}</SubmitButton></DialogActions>
                </form>
              </DialogForm>
            ) : null}
            {canWork && !isClosed ? (
              <DialogForm trigger={t("work.uploadProof", locale)} triggerLook="menuItem" triggerIcon={<PaperclipIcon />} title={t("work.uploadProof", locale)} description={title} closeLabel={closeLabel} size="md">
                <WorkRequestMedia workRequestId={wr.id} farmId={wr.farm_id} locale={locale} allowedKinds={["photo"]} />
              </DialogForm>
            ) : null}
            {wr.job_card_id ? <Link href={`/jobcards/${wr.job_card_id}`} className={menuItemClass()}><JobCardsIcon />{t("work.openJobCard", locale)}</Link> : null}
            {client ? <Link href={`/contractor/clients/${client.id}`} className={menuItemClass()}><UserIcon />{t("workview.openClient", locale)}</Link> : null}
            <Link href={`/machines/${wr.machine_id}`} className={menuItemClass()}><MachinesIcon />{t("jobcards.openMachine", locale)}</Link>
          </ActionMenu>
        }
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t(savedMsg[sp.saved] ?? "ui.saved", locale) : undefined} />

      {/* Where it is, and what to do next. */}
      <Card className="flex flex-col gap-4">
        <Stepper steps={steps} current={step} finished={wr.status === "closed"} label={t("workview.progress", locale)}
          progressLabel={t("jobview.stepOf", locale).replace("{n}", String(step + 1)).replace("{total}", String(steps.length))} />
        <div className="flex flex-col gap-1">
          <p className="text-base text-ink">{t(`workview.next.${nextKey}`, locale)}</p>
          {!isProvider && wr.workshop_id && awaitingAnswer(wr.status) ? (
            <p className={cn("text-sm", (daysAgo(waitingSince) ?? 0) >= 3 ? "font-medium text-status-due" : "text-ink-muted")}>
              {t(wr.status === "viewed" ? "workview.openedNoQuote" : "workview.notOpened", locale).replace("{when}", whenText(waitingSince, locale))}
            </p>
          ) : null}
        </div>
        {billNow ? (
          <NextSteps>
            {draft ? (
              <Link href={`/documents/${draft.id}?from=/work/${wr.id}`} className={buttonVariants({ variant: "primary" })}>
                <DocumentsIcon className="text-base" /> {t(draft.kind === "invoice" ? "workview.finishInvoice" : "workview.finishQuote", locale)}
              </Link>
            ) : moneyActions[0]("main")}
            {otherWays(draft ? moneyActions : moneyActions.slice(1))}
          </NextSteps>
        ) : quoteToAnswer ? (
          <NextSteps>
            <Link href={`/documents/${quoteToAnswer.id}?from=/work/${wr.id}`} className={buttonVariants({ variant: "primary" })}>
              <DocumentsIcon className="text-base" /> {t("workview.checkQuote", locale)}
            </Link>
          </NextSteps>
        ) : (canWork && quicks.length > 0) || canConvert || wr.job_card_id ? (
          <div className="flex flex-wrap items-center gap-2">
            {canWork ? quicks.map((qk, i) => qk.unpriced ? (
              <ConfirmDialog
                key={qk.status} action={updateWorkRequestStatus} tone="brand" triggerLabel={qk.label} triggerVariant="secondary"
                title={t("work.authorizeTitle", locale).replace("{name}", () => workshop?.name ?? t("work.contractor", locale))}
                consequences={[t("work.authorizeEffect1", locale), t("work.authorizeEffect2", locale)]} footnote={t("work.authorizeNote", locale)}
                confirmLabel={t("work.authorizeYes", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={closeLabel}
              >
                <input type="hidden" name="id" value={wr.id} />
                <input type="hidden" name="status" value={qk.status} />
              </ConfirmDialog>
            ) : (
              <form action={updateWorkRequestStatus} key={qk.status}>
                <input type="hidden" name="id" value={wr.id} />
                <input type="hidden" name="status" value={qk.status} />
                <SubmitButton variant={i === 0 ? "primary" : "secondary"}>{qk.label}</SubmitButton>
              </form>
            )) : null}
            {canConvert ? (
              <form action={convertToJobCard}>
                <input type="hidden" name="id" value={wr.id} />
                <SubmitButton variant={canWork && quicks.length > 0 ? "secondary" : "primary"} leftIcon={<JobCardsIcon className="text-base" />}>{t("work.convertToJobCard", locale)}</SubmitButton>
              </form>
            ) : null}
            {wr.job_card_id && !isClosed ? (
              <Link href={`/jobcards/${wr.job_card_id}`} className={buttonVariants({ variant: canWork && quicks.length > 0 ? "secondary" : "primary" })}>
                <JobCardsIcon className="text-base" /> {t("work.openJobCard", locale)}
              </Link>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* The request itself, and who it is with. */}
      <Card>
        <CardHeader><CardTitle>{t("workview.section.request", locale)}</CardTitle></CardHeader>
        <p className="whitespace-pre-wrap text-sm text-sand-900">{wr.description?.trim() ? wr.description : <span className="text-sand-500">{t("workview.noDescription", locale)}</span>}</p>
        <FactList className="mt-2">
          {isProvider ? (farmName ? <Fact label={t("workview.farm", locale)} value={farmName} hint={client?.contact_name ?? undefined} /> : null) : (
            <Fact label={t("work.contractor", locale)} value={workshop?.name ?? t("work.unassigned", locale)} hint={workshop?.area ?? undefined} muted={!workshop} />
          )}
          <Fact label={t("work.kind", locale)} value={kind} />
        </FactList>
        {/* Each side reaches the other from here, about this request. */}
        {isProvider ? (client ? (
          <div className="mt-3">
            <ContactButtons phone={client.phone} whatsapp={client.whatsapp} email={client.email} prefill={about} locale={locale} />
          </div>
        ) : null) : workshop ? (
          <div className="mt-3">
            <ContactButtons phone={workshop.phone} whatsapp={workshop.whatsapp} email={workshop.email} prefill={about} locale={locale} />
          </div>
        ) : null}
      </Card>

      {/* Money, stated. Documents the contractor issued are links. */}
      {canWork ? (
        <Card>
          <CardHeader><CardTitle>{t("workview.section.money", locale)}</CardTitle></CardHeader>
          <FactList>
            <Fact label={t("work.quote", locale)} value={wr.quote_amount_cents != null ? rands(wr.quote_amount_cents) : t("workview.noneYet", locale)} hint={wr.quote_amount_cents != null ? t("work.beforeVat", locale) : undefined} muted={wr.quote_amount_cents == null} />
            <Fact label={t("work.invoice", locale)} value={wr.invoice_amount_cents != null ? rands(wr.invoice_amount_cents) : t("workview.noneYet", locale)} hint={wr.invoice_amount_cents != null ? t("work.beforeVat", locale) : undefined} muted={wr.invoice_amount_cents == null} />
          </FactList>
          {documents.length ? (
            // A wrapper round it would make the list the last thing of its box, and the button under it would cover its last row.
            <RowList bleed className={cn("mt-3", moneyActions.length > 0 && !billNow && "border-b")}>
              {documents.map((doc) => (
                <LinkRow
                  key={doc.id}
                  href={`/documents/${doc.id}?from=/work/${wr.id}`}
                  title={shownNumber(doc.number, t("doc.unnumberedShort", locale))}
                  figure={rands(doc.total_cents)}
                  badges={<DocStatusBadge value={doc.status} locale={locale} />}
                />
              ))}
            </RowList>
          ) : null}
          {moneyActions.length > 0 && !billNow ? (
            // The preferred way is a button; the other ways wait behind one menu.
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {moneyActions[0]("button")}
              {otherWays(moneyActions.slice(1))}
            </div>
          ) : null}
        </Card>
      ) : null}

      {attachments.length > 0 ? (
        <Disclosure summary={t("work.attachments", locale)} meta={String(attachments.length)}>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {attachments.map((a) => {
              const url = attUrl(a);
              return (
                <li key={a.id} className="overflow-hidden rounded-lg border border-sand-200">
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" className="focus-ring block">
                      <div className="flex h-24 items-center justify-center bg-sand-50">
                        {a.kind === "photo" ? (
                          <Photo src={url} alt={t(`attachmentKind.${a.kind}`, locale)} size="card" className="h-full w-full" />
                        ) : (
                          <span className="text-sm font-medium text-brand-ink">{t(`attachmentKind.${a.kind}`, locale)}</span>
                        )}
                      </div>
                      <p className="px-2 py-1 text-xs text-sand-500">{t(`attachmentKind.${a.kind}`, locale)} · {shortDate(a.created_at, locale)}</p>
                    </a>
                  ) : (
                    <div className="p-2 text-xs text-sand-400">{t(`attachmentKind.${a.kind}`, locale)}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Disclosure>
      ) : null}

      {events.length > 0 ? (
        <Disclosure summary={t("work.timeline", locale)} meta={String(events.length)}>
          <ol className="flex flex-col">
            {events.map((e) => (
              <li key={e.id} className="flex gap-3 border-b border-sand-100 py-2.5 last:border-0">
                <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-400" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-sand-900">
                      {workStatusLabel(e.to_status, locale)}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-sand-500">{shortDate(e.created_at, locale)}</span>
                  </div>
                  {e.note ? <p className="text-sm text-sand-600">{e.note}</p> : null}
                  {e.by_user ? <p className="text-xs text-sand-500">{userName.get(e.by_user) ?? ""}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
