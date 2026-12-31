import Link from "next/link";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { currentWorkshop, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { rands } from "@/lib/money";
import { isUnnumbered } from "@/lib/partner-docs";
import { t } from "@/lib/i18n";
import { isWorkStatus } from "@/lib/work";
import { billedPerCustomer, homeMoney, homeWork, type HomeDoc } from "@/lib/contractor-home";
import { usesParts } from "@/lib/contractor";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { countLabel, dateTime, greeting, shortDate, todayLocal, whenText } from "@/lib/format";
import { weekdayDayMonth } from "@/lib/month-names";
import { daysLeft } from "@/lib/partner-access";
import { errorMessage } from "@/lib/errors";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Flash } from "@/components/ui/flash";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { GetStarted } from "@/components/ui/empty-state";
import { Disclosure } from "@/components/ui/disclosure";
import { DocStatus } from "@/components/ui/status";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { GoToLinks } from "@/components/ui/action-bar";
import { cn } from "@/components/ui/cn";
import { keepWords } from "@/components/ui/keep-words";
import { SubmitButton } from "@/components/ui/submit-button";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { WorkIcon, ArrowRightIcon } from "@/components/ui/icons";
import { WorkRow, type WorkRowRequest } from "@/components/work/work-row";
import { NewDocument } from "@/components/partner/new-document";
import { DeniedNote } from "@/components/denied-note";
import { askForMoreTime } from "./actions";

type WorkRequest = WorkRowRequest & { farm_id: string; machine_id: string; created_at: string };
type AccessRow = {
  farm_id: string; access_until: string | null; more_time_asked_at: string | null;
  farms: { name: string } | { name: string }[] | null;
};
type MessageRow = {
  id: string; client_id: string; kind: string; created_at: string;
  partner_clients: { name: string } | { name: string }[] | null;
};
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** What this page holds of a list of requests before it sends you to the list itself. */
const FIRST = 5;
/** The database allows one ask for more time every twelve hours (20261208230000); the button follows it. */
const ASK_AGAIN_MS = 12 * 60 * 60 * 1000;
const MESSAGE_TONE: Record<string, BadgeTone> = { payment: "ok", question: "warning" };

/**
 * The contractor's first page: what needs them, their money, and the work they have in hand (31 Dec 2026, open request
 * 48). It was a second copy of the Work page with its filters, between ten boxes of figures that were mostly nought.
 *
 * What needs them is one list: requests to answer or to invoice, what clients sent from their own pages, and quotes
 * that were accepted but never billed or never sent. The lists themselves, with their search, are one tap away.
 */
export default async function ContractorHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  const locale = profile.lang;
  // Everyone else has a home of their own.
  if (profile.role !== "workshop" || !profile.workshop_id) redirect("/machines");
  const sp = await searchParams;
  // The list of requests stood here until 31 Dec 2026: a kept link to a part of it opens the list.
  if (sp.status && isWorkStatus(sp.status)) redirect(`/work?status=${sp.status}`);

  const supabase = await createClient();
  const workshopId = profile.workshop_id;
  const [{ workshop, plan }, reads] = await Promise.all([
    currentWorkshop(profile),
    Promise.all([
      // Every open request sent to THIS workshop, across all the farms it serves. Row security already keeps other
      // workshops' requests out (0341); the filter says what is meant.
      readAll<WorkRequest>(() => supabase
        .from("work_requests_visible")
        .select("id, farm_id, machine_id, kind, status, priority, title, description, quote_amount_cents, invoice_amount_cents, updated_at, created_at")
        .eq("workshop_id", workshopId)
        .is("deleted_at", null)
        .neq("status", "closed")
        .order("updated_at", { ascending: false })),
      // Where this workshop has access, and until when (20261208150000).
      supabase
        .from("workshop_links")
        .select("farm_id, access_until, more_time_asked_at, farms(name)")
        .eq("workshop_id", workshopId)
        .eq("status", "active")
        .is("deleted_at", null)
        .not("access_until", "is", null)
        .order("access_until", { ascending: true }),
      // What clients sent from their pages and nobody has dealt with yet (20261208170000).
      supabase
        .from("partner_client_messages")
        .select("id, client_id, kind, created_at, partner_clients(name)")
        .eq("workshop_id", workshopId)
        .is("handled_at", null)
        .order("created_at", { ascending: false })
        .limit(50),
      readAll<HomeDoc & { issue_date: string }>(() => supabase
        .from("partner_documents")
        .select("id, kind, status, number, total_cents, amount_paid_cents, due_date, issue_date, corrects_document_id, quote_id, work_request_id, farm_id, partner_client_id, bill_to_name")
        .eq("workshop_id", workshopId)
        .is("deleted_at", null)
        .not("status", "in", "(void,cancelled,declined,expired)")
        .order("issue_date", { ascending: false })),
    ]),
  ]);
  // Unread, a question would sit unanswered, access would end without a word, and "Owed to you" would read R0.
  mustAll(reads, "contractor:home");
  const requests = reads[0].data ?? [];
  const docs = reads[3].data ?? [];

  // In chunks: a contractor who serves many farms has hundreds of machines, too many for one address.
  const names = await Promise.all([
    readByIds([...new Set(requests.map((r) => r.machine_id))], (chunk) => supabase.from("machines").select("id, name").in("id", chunk)),
    readByIds([...new Set(requests.map((r) => r.farm_id))], (chunk) => supabase.from("farms").select("id, name").in("id", chunk)),
  ]);
  mustAll(names, "contractor:names");
  const nameOf = new Map([...(names[0].data ?? []), ...(names[1].data ?? [])].map((x) => [(x as { id: string }).id, (x as { name: string }).name]));

  const messages = new Map<string, { name: string; count: number; kinds: string[]; latest: string }>();
  for (const m of (reads[2].data as MessageRow[] | null) ?? []) {
    const seen = messages.get(m.client_id);
    if (!seen) messages.set(m.client_id, { name: one(m.partner_clients)?.name ?? "-", count: 1, kinds: [m.kind], latest: m.created_at });
    else {
      seen.count += 1;
      if (!seen.kinds.includes(m.kind)) seen.kinds.push(m.kind);
    }
  }

  const now = new Date();
  const access = ((reads[1].data as AccessRow[] | null) ?? []).map((a) => ({
    farmId: a.farm_id,
    name: one(a.farms)?.name ?? "-",
    until: a.access_until as string,
    left: daysLeft(a.access_until, now) ?? 0,
    asked: a.more_time_asked_at,
    canAsk: !a.more_time_asked_at || now.getTime() - Date.parse(a.more_time_asked_at) >= ASK_AGAIN_MS,
  }));

  const money = homeMoney(docs, todayLocal(now));
  const work = homeWork(requests);
  const canBuild = plan != null && workshopPlanAllows(plan, "build_documents");
  const billed = plan != null && workshopPlanAllows(plan, "client_analytics") ? billedPerCustomer(docs) : [];
  const billedCents = billed.reduce((sum, c) => sum + c.billedCents, 0);
  // An invoice that does not say where to pay is paid late. Asked for once there is something to pay on.
  const noBank = canBuild && docs.length > 0 && !workshop?.bank_account_number?.trim();

  const requestRow = (r: WorkRequest) => (
    <WorkRow key={r.id} r={r} machine={nameOf.get(r.machine_id) ?? t("fines.unknownVehicle", locale)} counterpart={nameOf.get(r.farm_id) ?? null} side="contractor" locale={locale} />
  );
  const kindOf = (d: HomeDoc) => t(d.kind === "quote" ? "doc.kindQuote" : d.kind === "invoice" ? "doc.kindInvoice" : d.kind === "credit_note" ? "doc.kindCredit" : "doc.kindDebit", locale);
  /** One of them opens itself; several are one line that opens the list. */
  const docRows = (key: string, some: (HomeDoc & { issue_date: string })[], says: string, many: string, href: string) =>
    some.length === 0 ? null : some.length === 1 ? (
      <LinkRow
        key={key} href={`/documents/${some[0].id}`} figure={rands(some[0].total_cents)}
        title={isUnnumbered(some[0].number) ? kindOf(some[0]) : `${kindOf(some[0])} ${some[0].number}`}
        sub={some[0].bill_to_name ?? undefined}
        badges={<DocStatus value={some[0].status} locale={locale} />}
        meta={`${says} · ${shortDate(some[0].issue_date, locale)}`}
      />
    ) : (
      <LinkRow key={key} href={href} title={many.replace("{n}", String(some.length))} figure={rands(some.reduce((sum, d) => sum + d.total_cents, 0))} />
    );

  const pressing = work.needs.filter((r) => r.priority === "urgent" || r.priority === "high");
  const others = work.needs.filter((r) => !pressing.includes(r));
  const needs = [
    ...pressing.map(requestRow),
    ...[...messages].map(([clientId, m]) => (
      <LinkRow
        key={clientId}
        href={`/contractor/clients/${clientId}#client-messages`}
        title={m.name}
        sub={countLabel(m.count, "contractor.messageOne", "contractor.messageMany", locale)}
        badges={m.kinds.map((k) => <Badge key={k} tone={MESSAGE_TONE[k] ?? "neutral"}>{t(`clientMessageKind.${k}`, locale)}</Badge>)}
        meta={whenText(m.latest, locale, now)}
      />
    )),
    ...others.slice(0, FIRST).map(requestRow),
    docRows("to-invoice", money.toInvoice, t("contractor.notInvoiced", locale), t("contractor.notInvoicedMany", locale), "/documents?kind=quote&status=accepted"),
    docRows("drafts", money.drafts, t("contractor.notSent", locale), t("contractor.notSentMany", locale), "/documents?status=draft"),
    noBank ? <LinkRow key="bank" href="/contractor/settings" title={t("contractor.bankTitle", locale)} sub={t("contractor.bankHint", locale)} /> : null,
  ].filter((row) => row != null);
  const total = needs.length + Math.max(0, others.length - FIRST);
  const shown = (some: WorkRequest[]) => some.slice(0, FIRST).map(requestRow);
  const more = others.length > FIRST || work.busy.length > FIRST || work.waiting.length > FIRST;

  const section = (id: string, heading: string, count: number, rows: ReactNode) => (
    <section key={id} aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <ListHeading id={id} count={count}>{heading}</ListHeading>
      <RowList>{rows}</RowList>
    </section>
  );
  const inHand = [
    work.busy.length > 0 ? section("home-busy", t("contractor.busy", locale), work.busy.length, shown(work.busy)) : null,
    work.waiting.length > 0 ? section("home-waiting", t("work.turn.customer", locale), work.waiting.length, shown(work.waiting)) : null,
  ].filter((s) => s != null);
  const nothingYet = requests.length === 0 && docs.length === 0 && messages.size === 0;
  const ownName = workshop?.trading_name || workshop?.name;

  return (
    <PageContainer>
      <PageHeader
        title={greeting(profile.name, now, locale)}
        infoKey="contractor"
        locale={locale}
        eyebrow={<><span className="capitalize">{weekdayDayMonth(now, locale)}</span>{ownName ? <> · {ownName}</> : null}</>}
        meta={nothingYet ? undefined : (
          <span className={cn("inline-flex items-center gap-2", total > 0 && "font-medium text-ink")}>
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", total > 0 ? "bg-status-due" : "bg-status-ok")} />
            {total === 0 ? t("dashboard.nothingNeedsYouSub", locale) : countLabel(total, "dashboard.oneThingNeedsYou", "dashboard.thingsNeedYou", locale)}
          </span>
        )}
        actions={canBuild ? <div className="[&>*]:w-full sm:[&>*]:w-auto"><NewDocument locale={locale} canBuild /></div> : undefined}
      />

      <DeniedNote denied={sp.denied} role="workshop" locale={locale} />
      {/* Other contractor screens send a missing workshop here (?error=no-workshop). */}
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash
        tone="success"
        message={sp.asked === "more-time" ? t("contractor.moreTimeAsked", locale) : sp.asked === "recent" ? t("contractor.moreTimeRecent", locale) : undefined}
      />

      {nothingYet ? (
        <GetStarted
          icon={<WorkIcon />}
          title={t("contractor.startTitle", locale)}
          hint={t(canBuild ? "contractor.startHint" : "contractor.startHintPortal", locale)}
          action={<Link href="/contractor/clients" className={buttonVariants({ variant: "secondary" })}>{t("nav.clients", locale)}<ArrowRightIcon className="text-base" /></Link>}
          secondaryAction={<Link href="/contractor/settings" className={buttonVariants({ variant: "secondary" })}>{t("partnerSettings.title", locale)}<ArrowRightIcon className="text-base" /></Link>}
        />
      ) : null}

      {total > 0 ? section("home-needs", t("dash.w.attention.title", locale), total, needs) : null}

      {docs.length > 0 ? (
        <StatGrid columns={3}>
          <Stat size="md" label={t("contractor.owed", locale)} value={rands(money.owedCents)} tone={money.owedCents > 0 ? "brand" : "default"} href="/statements" />
          <Stat
            size="md" label={t("contractor.overdue", locale)} value={rands(money.lateCents)} tone={money.lateCents > 0 ? "overdue" : "default"}
            delta={money.late.length > 0 ? countLabel(money.late.length, "supplier.invoicesOne", "supplier.invoicesMany", locale) : undefined}
            href={money.late.length === 1 ? `/documents/${money.late[0].id}` : money.late.length > 1 ? "/documents?status=late" : undefined}
          />
          <Stat
            size="md" label={t("contractor.quotedOut", locale)} value={rands(money.waitingCents)}
            delta={money.waiting.length > 0 ? countLabel(money.waiting.length, "contractor.quotesOne", "contractor.quotesMany", locale) : undefined}
            href="/documents?kind=quote&status=sent"
          />
        </StatGrid>
      ) : null}

      {inHand.length > 0 ? <div className={cn("grid gap-6", inHand.length > 1 && "xl:grid-cols-2")}>{inHand}</div> : null}
      {more ? (
        <div><Link href="/work" className={buttonVariants({ variant: "secondary" })}>{t("contractor.allRequests", locale)}<ArrowRightIcon className="text-base" /></Link></div>
      ) : null}

      {/* When each customer's access ends. They renew it; the contractor asks. */}
      {access.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("contractor.accessTitle", locale)}</CardTitle>
            <p className="mt-1 text-sm text-ink-muted">{t("contractor.accessHint", locale)}</p>
          </CardHeader>
          <ul className="flex flex-col divide-y divide-edge-soft">
            {access.map((a) => (
              <li key={a.farmId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="break-words font-semibold text-ink">{a.name}</p>
                  <p className={cn("text-sm", a.left <= 1 ? "font-medium text-status-overdue" : "text-ink-muted")}>
                    {keepWords(t("contractor.accessEnds", locale)
                      .replace("{date}", () => dateTime(a.until, locale))
                      .replace("{left}", () => countLabel(a.left, "access.oneDayLeft", "access.nDaysLeft", locale)))}
                  </p>
                  {a.asked ? <p className="text-sm text-ink-muted">{t("contractor.askedMoreTime", locale).replace("{when}", () => dateTime(a.asked, locale))}</p> : null}
                </div>
                {a.canAsk ? (
                  <form action={askForMoreTime}>
                    <RequestIdInput action="contractor:ask-more-time" />
                    <input type="hidden" name="farm_id" value={a.farmId} />
                    <SubmitButton variant="secondary" size="sm">{t("contractor.askMoreTime", locale)}</SubmitButton>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {billed.length > 0 ? (
        <Disclosure summary={t("contractor.analytics", locale)} meta={rands(billedCents)}>
          <RowList bleed>
            {billed.map((c) => (
              <LinkRow
                key={c.key}
                // A statement goes by the same key; somebody billed once has none.
                href={c.key.startsWith("name:") ? undefined : `/statements?party=${encodeURIComponent(c.key)}`}
                title={c.name}
                figure={rands(c.billedCents)}
                meta={c.owedCents > 0 ? <span className="font-medium text-status-due">{t("contractor.stillOwes", locale).replace("{amount}", rands(c.owedCents))}</span> : t("contractor.owesNothing", locale)}
              />
            ))}
          </RowList>
        </Disclosure>
      ) : null}

      <GoToLinks
        label={t("goTo.label", locale)}
        links={[
          { href: "/jobcards", label: t("nav.jobcards", locale) },
          { href: "/statements", label: t("nav.statements", locale) },
          ...(usesParts(workshop?.kind) ? [{ href: "/parts", label: t("nav.parts", locale) }] : []),
        ]}
      />
    </PageContainer>
  );
}
