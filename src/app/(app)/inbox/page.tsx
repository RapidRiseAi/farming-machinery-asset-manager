import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { rands } from "@/lib/money";
import { relativeDate, whenText } from "@/lib/format";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { telHref, waHref, mailtoHref } from "@/lib/contact";
import { formatNotification, notificationUrl } from "@/lib/notifications/format";
import { INBOX_ACTION_STATUSES } from "@/lib/inbox";
import { workAsked } from "@/lib/work";
import { acceptQuote, approveInvoice, openInboxAlert, markAllInboxRead } from "./actions";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { AllClear } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { InboxIcon, WorkIcon, BellIcon, PhoneIcon, ChatIcon, MailIcon, ChevronRightIcon, CheckIcon, Spinner } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { RowList } from "@/components/ui/link-row";
import { WorkRow } from "@/components/work/work-row";
import { foldRepeats } from "@/lib/notifications/fold";
import { soft } from "@/lib/supabase/must";

type WorkRequest = {
  id: string; machine_id: string; workshop_id: string | null; kind: string; status: string;
  priority: string; title: string | null; description: string | null; quote_amount_cents: number | null;
  invoice_amount_cents: number | null; updated_at: string; created_at: string;
};
type Workshop = { id: string; name: string; kind: string; phone: string | null; whatsapp: string | null; email: string | null };
type Note = { id: string; template: string; payload: Record<string, unknown>; read_at: string | null; created_at: string };

const savedMsg: Record<string, string> = {
  quote_accepted: "inbox.quoteAccepted",
  invoice_approved: "inbox.invoiceApproved",
};

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  // Owner/manager cockpit (spec §4). Other roles are bounced to their own home.
  const profile = await requireRole(["owner", "manager"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();
  const nowIso = new Date().toISOString();

  const [wrRes, noteRes, msRes, wsRes] = await Promise.all([
    readAll(() => supabase
      .from("work_requests_visible")
      .select("id, machine_id, workshop_id, kind, status, priority, title, description, quote_amount_cents, invoice_amount_cents, updated_at, created_at")
      .eq("farm_id", profile.farm_id!)
      .is("deleted_at", null)
      .neq("status", "closed")
      .order("updated_at", { ascending: false })),
    supabase
      .from("notifications")
      .select("id, template, payload, read_at, created_at")
      .eq("user_id", profile.id)
      .is("deleted_at", null)
      .or(`deliver_after.is.null,deliver_after.lte.${nowIso}`)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase.from("machines").select("id, name").is("deleted_at", null),
    supabase.from("workshops").select("id, name, kind, phone, whatsapp, email"),
  ]);

  const requests = (wrRes.data as WorkRequest[] | null) ?? [];
  const notes = (noteRes.data as Note[] | null) ?? [];
  const machines = (msRes.data as { id: string; name: string }[] | null) ?? [];
  const workshops = (wsRes.data as Workshop[] | null) ?? [];
  const nameById = new Map(machines.map((m) => [m.id, m.name]));
  const wsById = new Map(workshops.map((w) => [w.id, w]));

  // Which requests have an unread alert → the "new activity" dot on a request card.
  const unreadWrIds = new Set(
    notes
      .filter((n) => n.read_at == null && n.payload?.work_request_id)
      .map((n) => String(n.payload.work_request_id))
  );

  // Items where the ball is in the owner's court: accept a quote / approve an invoice.
  // Longest-waiting first, and only that one gets the filled button: three green
  // "Approve" buttons on one screen leave nothing to look at first.
  const actionItems = requests
    .filter((r) => (INBOX_ACTION_STATUSES as readonly string[]).includes(r.status))
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  const actionIds = new Set(actionItems.map((r) => r.id));
  const outstandingQuotes = actionItems.filter((r) => r.status === "quoted");
  const outstandingInvoices = actionItems.filter((r) => r.status === "invoiced");
  // A bill that is already paid waits for one thing only: that the work is right.
  const bills = outstandingInvoices.length > 0
    ? soft(await readByIds<{ work_request_id: string; status: string }>(outstandingInvoices.map((r) => r.id), (ids) =>
      supabase.from("partner_documents").select("work_request_id, status").eq("kind", "invoice").is("deleted_at", null).neq("status", "void").in("work_request_id", ids)), "inbox:bills") ?? []
    : [];
  const paid = new Set(outstandingInvoices.map((r) => r.id).filter((id) => {
    const its = bills.filter((b) => b.work_request_id === id);
    return its.length > 0 && its.every((b) => b.status === "paid");
  }));
  const quoteValue = outstandingQuotes.reduce((a, r) => a + (r.quote_amount_cents ?? 0), 0);
  const invoiceValue = outstandingInvoices.reduce((a, r) => a + (paid.has(r.id) ? 0 : r.invoice_amount_cents ?? 0), 0);

  // Active work, one vehicle's requests together (each names its contractor). The decisions above are left out: they
  // used to appear here again, and a third time in the feed.
  const machineOf = (r: WorkRequest) => nameById.get(r.machine_id) ?? "-";
  const activeWork = requests.filter((r) => !actionIds.has(r.id)).sort((a, b) => machineOf(a).localeCompare(machineOf(b)));

  const unreadCount = notes.filter((n) => n.read_at == null).length;
  // The feed: the five newest unread alerts that are not already a decision card above.
  // The same words about the same thing, one after another, are one row with a count.
  const says = (n: Note) =>
    [notificationUrl(n.template, n.payload ?? {}), formatNotification(n.template, n.payload ?? {}, locale, n.payload?.machine_id ? nameById.get(String(n.payload.machine_id)) : undefined)].join("|");
  const recent = foldRepeats(
    notes
      .filter((n) => n.read_at == null)
      .filter((n) => !(n.payload?.work_request_id && actionIds.has(String(n.payload.work_request_id)))),
    says,
  ).slice(0, 5);

  // Contacting the contractor, behind one "Contact" button titled with their name.
  // Icon AND word on every item: three unlabelled glyphs used to sit millimetres from
  // the button that spends money, and then three full-width buttons under it.
  const contactMenu = (ws: Workshop | undefined) => {
    if (!ws) return null;
    const tel = telHref(ws.phone);
    const wa = waHref(ws.whatsapp ?? ws.phone, t("contact.waPrefill", locale));
    const mail = mailtoHref(ws.email);
    if (!tel && !wa && !mail) return null;
    return (
      <ActionMenu
        title={ws.name}
        label={`${t("inbox.contact", locale)}: ${ws.name}`}
        closeLabel={t("ui.close", locale)}
        trigger={
          <>
            <ChatIcon className="text-base" />
            {t("inbox.contact", locale)}
          </>
        }
      >
        {wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" className={menuItemClass()}>
            <ChatIcon className="text-base" />
            {t("contact.whatsapp", locale)}
          </a>
        ) : null}
        {tel ? (
          <a href={tel} className={menuItemClass()}>
            <PhoneIcon className="text-base" />
            {t("contact.call", locale)}
          </a>
        ) : null}
        {mail ? (
          <a href={mail} className={menuItemClass()}>
            <MailIcon className="text-base" />
            {t("contact.email", locale)}
          </a>
        ) : null}
      </ActionMenu>
    );
  };

  const amountOf = (r: WorkRequest) =>
    r.status === "invoiced" ? r.invoice_amount_cents : r.status === "quoted" ? r.quote_amount_cents : (r.invoice_amount_cents ?? r.quote_amount_cents);

  // The split, said once in the header's quiet line. It was a whole card repeating the
  // subtitle's total at text-3xl, which pushed the first Approve off a phone's screen.
  const split =
    invoiceValue > 0 && quoteValue > 0
      ? `${t("inbox.billsToPay", locale)} ${rands(invoiceValue)} · ${t("inbox.pricesToAccept", locale)} ${rands(quoteValue)}`
      : undefined;

  return (
    <PageContainer>
      <PageHeader
        title={t("inbox.waitingForYou", locale)}
        infoKey="inbox"
        locale={locale}
        meta={split}
        leadAs="text"
        lead={
          actionItems.length === 0
            ? t("inbox.subtitle", locale)
            : quoteValue + invoiceValue === 0
            ? t("inbox.workToCheck", locale)
            : (actionItems.length === 1
                ? t("inbox.oneDecisionWorth", locale)
                : t("inbox.decisionsWorth", locale).replace("{n}", String(actionItems.length))
              ).replace("{amount}", rands(quoteValue + invoiceValue))
        }
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t(savedMsg[sp.saved] ?? "ui.saved", locale) : undefined} />

      {/* Needs your action, accept quotes / approve invoices inline */}
      <Card>
        <CardHeader
          action={
            <Link href="/work" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("nav.work", locale)}
              <ChevronRightIcon className="text-base" />
            </Link>
          }
        >
          <CardTitle>{t("inbox.needsAction", locale)}</CardTitle>
        </CardHeader>
        {actionItems.length === 0 ? (
          <AllClear
            icon={<InboxIcon />}
            title={t("inbox.nothingWaitingTitle", locale)}
            hint={t("inbox.nothingWaitingHint", locale)}
          />
        ) : (
          <ul className="flex flex-col divide-y divide-edge-soft">
            {actionItems.map((r, index) => {
              const ws = r.workshop_id ? wsById.get(r.workshop_id) : undefined;
              const isQuote = r.status === "quoted";
              const amount = amountOf(r);
              const sameAsQuote =
                !isQuote && r.quote_amount_cents != null && r.invoice_amount_cents === r.quote_amount_cents;
              return (
                /*
                  One row per decision. It used to put the machine-name link, three
                  icon-only contact buttons and the approve submit in a single flex row -
                  five targets within a few millimetres, the largest of which spends money.
                  A bill for finished work and a quote for work not started are different
                  decisions: the chip beside the name says which.
                */
                <li key={r.id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {unreadWrIds.has(r.id) ? (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" role="img" aria-label={t("notifications.unread", locale)} />
                        ) : null}
                        <Link href={`/work/${r.id}`} className="focus-ring -my-2 inline-flex min-h-11 min-w-0 items-center break-words rounded text-base font-semibold text-ink hover:underline">
                          {nameById.get(r.machine_id) ?? "-"}
                        </Link>
                        <Badge tone={isQuote ? "brand" : paid.has(r.id) ? "ok" : "warning"}>
                          {t(isQuote ? "inbox.priceToAccept" : paid.has(r.id) ? "inbox.billPaid" : "inbox.billToPay", locale)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-sand-600">
                        {workAsked(r, locale)}
                        {ws ? ` · ${ws.name}` : ""}
                      </p>
                      {isQuote ? (
                        <p className="mt-1 text-sm text-sand-500">{t("inbox.standingStill", locale)}</p>
                      ) : sameAsQuote ? (
                        <p className="mt-1 text-sm text-sand-500">{t("inbox.confirmSameAsQuote", locale)}</p>
                      ) : r.quote_amount_cents != null && r.invoice_amount_cents != null ? (
                        <p className="mt-1 text-sm font-medium text-status-due">
                          {t("inbox.confirmDiffersFromQuote", locale).replace(
                            "{diff}",
                            rands(Math.abs(r.invoice_amount_cents - r.quote_amount_cents)),
                          )}
                        </p>
                      ) : null}
                    </div>
                    {/* What it costs: one line across a phone, a column at the right on a laptop. */}
                    <div className="flex items-end justify-between gap-3 sm:block sm:shrink-0 sm:text-right">
                      <p className="text-xs text-ink-muted">
                        {/* A bill says what they billed: "Quoted" on an invoice was wrong on the one screen that
                            commits money. */}
                        {t(isQuote ? "inbox.amountQuoted" : "inbox.amountBilled", locale)}
                        <span className="block">{t("inbox.sentWhen", locale).replace("{when}", whenText(r.updated_at, locale))}</span>
                      </p>
                      <p className="text-xl font-bold tabular-nums text-ink">
                        {amount != null ? rands(amount) : "-"}
                      </p>
                    </div>
                  </div>

                  {/* The answer first and full width on a phone, then the two ways to say something else. */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 max-sm:[&>*]:flex-1 max-sm:[&>*:first-child]:basis-full">
                    {/*
                      Audit bug 5: both of these commit the farm to real money and used to
                      fire straight from a `size="sm"` submit. The server action, its `id`
                      field and its redirect are unchanged, there is now a step in front
                      that names the amount and, for a bill, compares it to the quote.
                    */}
                    <ConfirmDialog
                      action={isQuote ? acceptQuote : approveInvoice}
                      tone="brand"
                      triggerVariant={index === 0 ? "primary" : "secondary"}
                      triggerLabel={t(isQuote ? "inbox.confirmQuoteYes" : paid.has(r.id) ? "inbox.workIsRight" : "inbox.confirmInvoiceYes", locale)}
                      triggerIcon={<CheckIcon />}
                      title={
                        paid.has(r.id) ? t("inbox.confirmPaidTitle", locale) : amount == null
                          ? isQuote
                            ? t("inbox.confirmQuoteTitleNoAmount", locale)
                            : t("inbox.confirmInvoiceTitleNoAmount", locale)
                          : (isQuote
                              ? t("inbox.confirmQuoteTitle", locale)
                              : t("inbox.confirmInvoiceTitle", locale)
                            ).replace("{amount}", rands(amount))
                      }
                      intro={t(isQuote ? "inbox.confirmQuoteIntro" : paid.has(r.id) ? "inbox.confirmPaidIntro" : "inbox.confirmInvoiceIntro", locale).replace("{contractor}", ws?.name ?? t("inbox.theContractor", locale))}
                      facts={[
                        { label: t("inbox.confirmMachine", locale), value: nameById.get(r.machine_id) ?? "-" },
                        ...(r.quote_amount_cents != null
                          ? [{ label: t("inbox.confirmQuoted", locale), value: rands(r.quote_amount_cents) }]
                          : []),
                        ...(!isQuote && r.invoice_amount_cents != null
                          ? [
                              {
                                label: t("inbox.confirmBilled", locale),
                                value: rands(r.invoice_amount_cents),
                                hint:
                                  r.quote_amount_cents == null
                                    ? undefined
                                    : sameAsQuote
                                      ? t("inbox.confirmSameAsQuote", locale)
                                      : t("inbox.confirmDiffersFromQuote", locale).replace(
                                          "{diff}",
                                          rands(Math.abs(r.invoice_amount_cents - r.quote_amount_cents)),
                                        ),
                              },
                            ]
                          : []),
                      ]}
                      confirmLabel={t(isQuote ? "inbox.confirmQuoteYes" : paid.has(r.id) ? "inbox.workIsRight" : "inbox.confirmInvoiceYes", locale)}
                      cancelLabel={t("inbox.confirmNotYet", locale)}
                      closeLabel={t("ui.close", locale)}
                    >
                      <input type="hidden" name="id" value={r.id} />
                    </ConfirmDialog>

                    {/*
                      Accept and Approve used to be the ONLY actions on the card, saying
                      no, or querying a bill that does not match its quote, had no path at
                      all, so those conversations happened on WhatsApp and the system lost
                      them. This deep-links to the request, where the note and the status
                      change already live.
                    */}
                    <Link href={`/work/${r.id}`} className={buttonVariants({ variant: "secondary" })}>
                      {isQuote ? t("inbox.tooExpensive", locale) : t("inbox.somethingWrong", locale)}
                    </Link>

                    {contactMenu(ws)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Active work, one vehicle's requests together, in the same rows as the Work page. */}
      <Card>
        <CardHeader>
          <CardTitle>{t("inbox.activeWork", locale)}</CardTitle>
        </CardHeader>
        {activeWork.length === 0 ? (
          <AllClear icon={<WorkIcon />} title={t("inbox.noActiveWork", locale)} hint={t("inbox.noActiveWorkHint", locale)} />
        ) : (
          <RowList bleed>
              {activeWork.map((r) => (
                <WorkRow
                  key={r.id}
                  r={r}
                  machine={nameById.get(r.machine_id) ?? "-"}
                  counterpart={(r.workshop_id ? wsById.get(r.workshop_id)?.name : null) ?? t("work.unassigned", locale)}
                  unread={unreadWrIds.has(r.id)}
                  locale={locale}
                />
              ))}
          </RowList>
        )}
      </Card>

      {/* Recent activity, the notification feed, surfaced richly */}
      {/* Recent activity: only what is new, and not what is already a decision above.
          Opening a row marks it read; "Mark all read" sits beside the feed it affects. */}
      <Card>
        <CardHeader
          action={
            <span className="flex flex-wrap items-center justify-end gap-x-3">
              {unreadCount > 0 ? (
                <form action={markAllInboxRead}>
                  <SubmitButton variant="ghost" size="sm" leftIcon={<CheckIcon />}>
                    {t("notifications.markAllRead", locale)}
                  </SubmitButton>
                </form>
              ) : null}
              <Link href="/notifications" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {t("nav.notifications", locale)}
                <ChevronRightIcon className="text-base" />
              </Link>
            </span>
          }
        >
          <CardTitle>{t("inbox.recentActivity", locale)}</CardTitle>
        </CardHeader>
        {notes.length === 0 ? (
          <AllClear icon={<BellIcon />} title={t("notifications.empty", locale)} hint={t("notifications.emptyHint", locale)} />
        ) : recent.length === 0 ? (
          <p className="text-sm text-sand-500">{t("inbox.nothingNew", locale)}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-sand-100">
            {recent.map(({ first: n, also }) => {
              const machineName = n.payload?.machine_id ? nameById.get(String(n.payload.machine_id)) : undefined;
              const row = (
                <>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-sand-900">
                      {formatNotification(n.template, n.payload ?? {}, locale, machineName)}
                      {also.length > 0 ? (
                        <span className="ml-1.5 whitespace-nowrap rounded-full bg-pill px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted">
                          {t("notifications.times", locale).replace("{n}", String(also.length + 1))}
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-xs text-sand-500">{relativeDate(n.created_at, locale)}</span>
                  </span>
                </>
              );
              return (
                <li key={n.id}>
                  <form action={openInboxAlert}>
                    <input type="hidden" name="id" value={n.id} />
                    {also.length > 0 ? <input type="hidden" name="also" value={also.map((o) => o.id).join(",")} /> : null}
                    <SubmitButton
                      look="plain"
                      spinner={false}
                      pendingText={<>{row}<Spinner className="shrink-0 text-base" /></>}
                      className="focus-ring -mx-2 flex min-h-[48px] w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-sand-50"
                    >
                      {row}
                      <ChevronRightIcon className="shrink-0 text-base text-sand-400" />
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}
