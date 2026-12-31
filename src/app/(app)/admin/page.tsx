import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime, num, todayLocal } from "@/lib/format";
import { rands } from "@/lib/money";
import { businessNumbers, type BizInvoice, type BizPayment } from "@/lib/admin/business";
import { supportAlertAddress } from "@/lib/support/emails";
import { liveVersion, readMonitors } from "@/lib/admin/monitors";
import { loadEconomics } from "@/lib/admin/economics-load";
import {
  CLIENT_STATES,
  clientState,
  countClientStates,
  isQuiet,
  latestSubscriptions,
  type ClientState,
} from "@/lib/support/client-state";

import { Card, CardTitle, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { Stat, StatGrid } from "@/components/ui/stat";
import { AllClear } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { LinkRow } from "@/components/ui/link-row";
import { DeniedNote } from "@/components/denied-note";
import { jobName, jobStanding, type JobHealth, type JobStanding } from "@/lib/admin/jobs";
import { FigureList, FigureRow } from "@/components/ui/figure-list";
import { ShowMore } from "@/components/ui/show-more";
import { InfoTip } from "@/components/ui/info-tip";
import { shiftMonth } from "@/lib/days";

export const dynamic = "force-dynamic";

type SupportOverview = {
  new: number;
  due_today: number;
  overdue: number;
  waiting: number;
  disputes: number;
  dispute_next_due: string | null;
  privacy: number;
  exports: number;
  attention: {
    id: string; subject: string; kind: string; farm_name: string | null; workshop_name: string | null;
    next_due: string; overdue: boolean; unanswered: boolean; is_test: boolean;
  }[];
};
type FarmRow = {
  id: string; name: string; status: string; is_test: boolean; created_at: string; deleted_at: string | null;
  billing_exempt: boolean | null; billed_through: string | null;
};
type SubRow = { farm_id: string; status: string; created_at: string; cancelled_at: string | null; trial_ends_on: string | null };
type AiEvent = { id: string; kind: string; created_at: string };
type Activity = { farm_id: string; last_activity: string | null; last_seen?: string | null };
/** FLEETWISE's own records of trouble (public.admin_system_health, 20261209220000). */
type SystemHealth = { restarts_30d: number; last_restart: string | null; not_armed_30d: number; token_faults_30d: number; last_token_fault: string | null };
/** The platform's people, real accounts only (public.admin_platform_people, 20261209210000). */
type PlatformPeople = { people: number; signed_in_1d: number; signed_in_7d: number; signed_in_30d: number; active_7d: number; new_30d: number };

type Attention = { key: string; href: string; title: string; sub?: string; tone: "danger" | "warning" | "info"; tag: string };

/** What to say of a nightly job by how it stands; one that failed this week and ran since is only mentioned. */
const JOB_LINE: Record<JobStanding, string> = {
  failed: "adminHome.cronFailing", late: "adminHome.cronLate", hung: "adminHome.cronHung", ok: "adminHome.cronFailed",
};

const UPTIME_ROBOT = "https://dashboard.uptimerobot.com/monitors";
const SENTRY = "https://rapid-rise-ai.sentry.io/issues/";

/**
 * Rapid Rise's one dashboard: what needs a person today, across support, clients and the
 * machinery behind them. The list at the top names each thing (a case, a client, a failing
 * job); the figures under it link to the screen that acts on them.
 *
 *   support   new and unanswered, due today, past due, waiting on the customer, disputes
 *             (support_overview, behind app.is_rr_support())
 *   clients   by where they stand with paying, from each farm's latest subscription
 *             (lib/support/client-state.ts), plus sign-ups that never paid
 *   health    scheduled jobs that failed (cron_health), open AI health events
 *   quiet     real farms with nothing recorded for two weeks
 *
 * Real clients by default; `?test=1` adds the test farms (the click-through's) back in.
 * Billing tables are read with the admin's own RLS, as /admin/billing reads them.
 */
export default async function AdminOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; test?: string; denied?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const withTest = sp.test === "1";
  const supabase = await createClient();
  const now = new Date();
  // The month as it is here: worked out from the server's clock, it began two hours late.
  const thisMonth = todayLocal(now).slice(0, 7);
  const monthStart = `${thisMonth}-01T00:00:00+02:00`;

  const overviewData = must(await supabase.rpc("support_overview", { p_include_test: withTest }), "admin-overview:support");
  const peopleData = must(await supabase.rpc("admin_platform_people"), "admin-overview:people");
  const people = ((peopleData as PlatformPeople[] | null) ?? [])[0] ?? null;
  const healthData = must(await supabase.rpc("admin_system_health"), "admin-overview:health");
  const health = ((healthData as SystemHealth[] | null) ?? [])[0] ?? null;
  const restartedToday = !!health?.last_restart && now.getTime() - Date.parse(health.last_restart) < 86_400_000;
  const support = overviewData as SupportOverview;
  // Sentry and UptimeRobot (read-only keys, when the founder has added them) and the money per
  // customer (10 December 2026), alongside the reads below.
  const [monitors, econ] = await Promise.all([readMonitors(now), loadEconomics(supabase, now, withTest)]);
  const { sentry, uptime } = monitors;
  const version = liveVersion();
  const trialRate = econ.trialsEnded ? Math.round((econ.trialsPaid / econ.trialsEnded) * 100) : null;

  const results = await Promise.all([
    readAll<FarmRow>(() => supabase.from("farms").select("id, name, status, is_test, created_at, deleted_at, billing_exempt, billed_through").order("name")),
    readAll<SubRow>(() => supabase.from("billing_subscriptions").select("farm_id, status, created_at, cancelled_at, trial_ends_on").is("deleted_at", null).order("created_at")),
    readAll<Activity>(() => supabase.rpc("admin_farm_activity", { p_month_start: monthStart }), { key: "farm_id" }),
    supabase.rpc("cron_health"),
    supabase.from("ai_health_events").select("id, kind, created_at").is("resolved_at", null).order("created_at", { ascending: false }).limit(50),
    // The business at a glance (9 Dec 2026): open invoices, and payments since last month began.
    readAll<BizInvoice>(() => supabase.from("billing_invoices").select("id, farm_id, status, total_incl_cents, amount_paid_cents").eq("status", "open").is("deleted_at", null).order("issued_on")),
    readAll<BizPayment>(() => supabase.from("billing_payments").select("farm_id, amount_incl_cents, paid_at").is("deleted_at", null)
      .gte("paid_at", `${shiftMonth(thisMonth, -1)}-01T00:00:00+02:00`).order("paid_at")),
    supabase.from("partner_applications").select("id", { count: "exact", head: true }).in("status", ["new", "talking"]),
    // Ideas and app problems nobody has answered yet (20261209200000).
    supabase.from("feedback_items").select("id, kind, title, is_test, created_at").eq("status", "received").is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(200),
    // Money paid back opens its invoice again without anybody owing it.
    readAll<{ invoice_id: string }>(() => supabase.from("billing_payments").select("invoice_id").lt("amount_incl_cents", 0).is("deleted_at", null)),
  ]);
  // A failed read would show "all clear" on the one screen meant to say what is not.
  mustAll(results, "admin-overview:reads");
  const farms = (results[0].data as FarmRow[] | null) ?? [];
  const subs = (results[1].data as SubRow[] | null) ?? [];
  // Quiet means no change of ANY kind (last_seen, 20261209210000), not only no job card or fault.
  const activity = new Map(((results[2].data as Activity[] | null) ?? []).map((a) => [a.farm_id, a.last_seen ?? a.last_activity]));
  const cron = (results[3].data as JobHealth[] | null) ?? [];
  const aiEvents = (results[4].data as AiEvent[] | null) ?? [];
  const biz = businessNumbers({
    farms,
    subs,
    invoices: (results[5].data as BizInvoice[] | null) ?? [],
    payments: (results[6].data as BizPayment[] | null) ?? [],
    refunded: new Set(((results[9].data as { invoice_id: string }[] | null) ?? []).map((p) => p.invoice_id)),
    now,
    includeTest: withTest,
  });
  const partnerRequests = results[7].count ?? 0;
  const newIdeas = ((results[8].data as { id: string; kind: string; title: string; is_test: boolean; created_at: string }[] | null) ?? [])
    .filter((i) => withTest || !i.is_test);
  const newProblems = newIdeas.filter((i) => i.kind === "problem");

  const counts = countClientStates(farms, subs, withTest);
  const latest = latestSubscriptions(subs);
  const shown = farms.filter((f) => !f.deleted_at && (withTest || !f.is_test));
  const stateOf = (f: FarmRow): ClientState => clientState(f, latest.get(f.id) ?? null);
  const inGrace = shown.filter((f) => stateOf(f) === "grace");
  const awaiting = shown.filter((f) => stateOf(f) === "awaiting_payment");
  const quiet = shown.filter((f) => f.status !== "suspended" && f.status !== "cancelled" && isQuiet(activity.get(f.id), now, f.created_at));
  // One that has stopped or hangs too: until 31 Dec 2026 only a run that reported an error counted, so a job that no
  // longer ran at all read "All running" here.
  const cronProblems = cron.filter((c) => jobStanding(c) !== "ok" || Number(c.failures_7d) > 0);

  // == Needs attention, most urgent first ==========================================
  const healthCard = "/admin#overview-health";
  const attention: Attention[] = [
    ...support.attention.map((a) => ({
      key: `ticket-${a.id}`,
      href: `/admin/support/${a.id}`,
      title: a.subject,
      sub: [a.farm_name ?? a.workshop_name, dateTime(a.next_due, locale)].filter(Boolean).join(" · "),
      tone: (a.overdue ? "danger" : "warning") as Attention["tone"],
      tag: t(a.overdue ? "support.due.overdue" : a.unanswered ? "adminHome.tagUnanswered" : "support.due.today", locale),
    })),
    // Someone says the app is not working: as urgent as a support case.
    ...newProblems.slice(0, 5).map((i) => ({
      key: `idea-${i.id}`,
      href: `/admin/ideas?show=new#idea-${i.id}`,
      title: i.title,
      sub: dateTime(i.created_at, locale),
      tone: "warning" as const,
      tag: t("adminHome.tagIdeas", locale),
    })),
    // A monitor says the site is down, or Sentry saw new errors today (10 December 2026).
    ...(uptime.state === "ok"
      ? uptime.monitors.filter((m) => !m.up && !m.paused).map((m) => ({
          key: `down-${m.name}`,
          href: UPTIME_ROBOT,
          title: t("adminHome.monitorDown", locale).replace("{name}", () => m.name),
          sub: "UptimeRobot",
          tone: "danger" as const,
          tag: t("adminHome.tagHealth", locale),
        }))
      : []),
    ...(sentry.state === "ok" && sentry.new24h > 0
      ? [{
          key: "sentry-new",
          href: SENTRY,
          title: t(sentry.new24h === 1 ? "adminHome.sentryNewOne" : "adminHome.sentryNew", locale).replace("{n}", num(sentry.new24h)),
          sub: "Sentry",
          tone: "warning" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    // The API was restarted in the last day: say so at the top, with when.
    ...(restartedToday && health?.last_restart
      ? [{
          key: "restart",
          href: healthCard,
          title: t("adminHome.restartedToday", locale),
          sub: dateTime(health.last_restart, locale),
          tone: "danger" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    ...cronProblems.map((c) => {
      const standing = jobStanding(c);
      const at = standing === "hung" ? c.last_started_at : c.last_finished_at ?? c.last_started_at;
      return {
        key: `cron-${c.route}`,
        href: "/admin/billing?show=jobs#jobs",
        title: t(JOB_LINE[standing], locale).replace("{job}", jobName(c.route, locale)),
        sub: at ? t("adminHome.lastAt", locale).replace("{when}", dateTime(at, locale)) : undefined,
        tone: (standing === "ok" ? "warning" : "danger") as Attention["tone"],
        tag: t("adminHome.tagHealth", locale),
      };
    }),
    ...(aiEvents.length
      ? [{
          key: "ai",
          href: "/admin/ai",
          title: t(aiEvents.length === 1 ? "adminHome.aiEventOpen" : "adminHome.aiEventsOpen", locale).replace("{n}", num(aiEvents.length)),
          sub: t("adminHome.lastAt", locale).replace("{when}", dateTime(aiEvents[0].created_at, locale)),
          tone: "warning" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    ...inGrace.map((f) => ({
      key: `grace-${f.id}`,
      href: `/admin/farms/${f.id}`,
      title: f.name,
      sub: t("adminHome.clientInGrace", locale),
      tone: "warning" as const,
      tag: t("adminHome.tagBilling", locale),
    })),
    // Workshops and dealers who asked to join: only the figure at the foot of the page said so.
    ...(partnerRequests
      ? [{
          key: "partners",
          href: "/admin/partners",
          title: t(partnerRequests === 1 ? "adminHome.partnerRequest" : "adminHome.partnerRequests", locale).replace("{n}", num(partnerRequests)),
          tone: "info" as const,
          tag: t("adminHome.tagPartner", locale),
        }]
      : []),
    ...awaiting.map((f) => ({
      key: `awaiting-${f.id}`,
      href: `/admin/farms/${f.id}`,
      title: f.name,
      sub: t("adminHome.clientAwaiting", locale),
      tone: "info" as const,
      tag: t("adminHome.tagSignup", locale),
    })),
    ...quiet.slice(0, 10).map((f) => ({
      key: `quiet-${f.id}`,
      href: `/admin/farms/${f.id}`,
      title: f.name,
      sub: t("adminHome.clientQuiet", locale),
      tone: "info" as const,
      tag: t("adminHome.tagQuiet", locale),
    })),
  ];

  const economics = withTest ? "/admin/economics?test=1" : "/admin/economics";
  const testBusinesses = (
    <Link href={withTest ? "/admin" : "/admin?test=1"} className={buttonVariants({ variant: "secondary" })}>
      {t(withTest ? "adminHome.hideTest" : "adminHome.showTest", locale)}
    </Link>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminHome.title", locale)}
        lead={t("adminHome.lead", locale)}
        meta={withTest ? t("adminHome.withTestMeta", locale) : t("adminHome.realOnlyMeta", locale)}
        actions={testBusinesses}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <DeniedNote denied={sp.denied} role="rr_admin" locale={locale} />

      {/* First, because it is what the page is for: it was under thirty-four figures. */}
      <Card flush>
        <CardHeader className="px-4 pt-4 sm:px-5 sm:pt-5">
          <CardTitle>
            {t("adminHome.attentionTitle", locale)}
            {attention.length > 0 ? <span className="ml-2 rounded-full bg-pill px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted">{num(attention.length)}</span> : null}
          </CardTitle>
        </CardHeader>
        {attention.length === 0 ? (
          <AllClear title={t("adminHome.attentionEmpty", locale)} hint={t("adminHome.attentionEmptyHint", locale)} />
        ) : (
          <ShowMore
            more={attention.length > 5}
            label={t("dashboard.attentionAll", locale).replace("{n}", num(attention.length))}
            region={t("adminHome.attentionTitle", locale)}
            className="divide-y divide-edge-soft border-t border-edge-soft"
          >
            {attention.map((a) => (
              <LinkRow key={a.key} href={a.href} title={a.title} sub={a.sub} badges={<Badge tone={a.tone}>{a.tag}</Badge>} />
            ))}
          </ShowMore>
        )}
      </Card>

      <StatGrid columns={4}>
        <Stat label={t("adminHome.tilePaying", locale)} value={num(counts.paying)} href="/admin/farms" />
        <Stat label={t("adminHome.tileMrr", locale)} value={rands(econ.mrrCents)} href={economics} />
        <Stat
          label={t("adminHome.tileCollected", locale)}
          value={rands(biz.collectedThisMonthCents)}
          delta={t("adminHome.collectedLast", locale).replace("{amount}", rands(biz.collectedLastMonthCents))}
          href="/admin/billing"
        />
        <Stat
          label={t("adminHome.tileOwed", locale)}
          value={rands(biz.owedCents)}
          tone={biz.owedCents ? "due" : "default"}
          delta={biz.openInvoices ? t(biz.openInvoices === 1 ? "adminHome.owedInvoice" : "adminHome.owedInvoices", locale).replace("{n}", num(biz.openInvoices)) : undefined}
          href="/admin/billing"
        />
      </StatGrid>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t("adminHome.supportTitle", locale)}</CardTitle></CardHeader>
          <FigureList>
            <FigureRow label={t("adminHome.tileNew", locale)} value={num(support.new)} tone={support.new ? "brand" : "default"} href="/admin/support?status=unanswered" />
            <FigureRow label={t("adminHome.tileDueToday", locale)} value={num(support.due_today)} tone={support.due_today ? "due" : "default"} href="/admin/support" />
            <FigureRow label={t("adminHome.tileOverdue", locale)} value={num(support.overdue)} tone={support.overdue ? "overdue" : "default"} href="/admin/support?status=overdue" />
            <FigureRow label={t("adminHome.tileWaiting", locale)} value={num(support.waiting)} href="/admin/support?status=waiting" />
            <FigureRow
              label={t("adminHome.tileDisputes", locale)}
              value={num(support.disputes)}
              tone={support.disputes ? "overdue" : "default"}
              note={support.dispute_next_due ? t("adminHome.disputeNextDue", locale).replace("{when}", dateTime(support.dispute_next_due, locale)) : undefined}
              href="/admin/support?kind=dispute"
            />
            <FigureRow label={t("adminHome.tilePrivacy", locale)} value={num(support.privacy)} href="/admin/support?kind=privacy_request" />
            <FigureRow label={t("adminHome.tileExports", locale)} value={num(support.exports)} href="/admin/support?kind=export_request" />
            <FigureRow
              label={t("adminHome.tileIdeas", locale)}
              value={num(newIdeas.length)}
              tone={newProblems.length ? "due" : newIdeas.length ? "brand" : "default"}
              note={newProblems.length ? t(newProblems.length === 1 ? "adminHome.ideasProblem" : "adminHome.ideasProblems", locale).replace("{n}", num(newProblems.length)) : undefined}
              href={withTest ? "/admin/ideas?show=new&test=1" : "/admin/ideas?show=new"}
            />
            <FigureRow label={t("adminHome.tilePartnerRequests", locale)} value={num(partnerRequests)} tone={partnerRequests ? "brand" : "default"} href="/admin/partners" />
          </FigureList>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("adminHome.clientsTitle", locale)}</CardTitle></CardHeader>
          <FigureList>
            {/* The two that need nothing are named only when there are some. */}
            {CLIENT_STATES.filter((s) => s !== "paying" && ((s !== "not_charged" && s !== "billed_through") || counts[s] > 0)).map((s) => (
              <FigureRow
                key={s}
                label={t(`adminHome.state.${s}`, locale)}
                value={num(counts[s])}
                tone={s === "grace" && counts[s] ? "due" : s === "suspended" && counts[s] ? "overdue" : "default"}
                href={s === "awaiting_payment" || s === "grace" ? "/admin/billing" : "/admin/farms"}
              />
            ))}
            <FigureRow label={t("adminHome.tileQuiet", locale)} value={num(quiet.length)} tone={quiet.length ? "due" : "default"} href="/admin/farms" />
            <FigureRow label={t("adminHome.tileNewThisMonth", locale)} value={num(biz.newThisMonth)} tone={biz.newThisMonth ? "ok" : "default"} href="/admin/farms" />
            <FigureRow label={t("adminHome.tileCancelledThisMonth", locale)} value={num(biz.cancelledThisMonth)} tone={biz.cancelledThisMonth ? "overdue" : "default"} href="/admin/billing" />
            <FigureRow label={t("adminHome.tileTrialsEnding", locale)} value={num(biz.trialsEndingThisWeek)} tone={biz.trialsEndingThisWeek ? "due" : "default"} href="/admin/billing" />
            <FigureRow
              label={t("adminHome.tileTrialToPaid", locale)}
              value={trialRate == null ? "-" : `${trialRate}%`}
              note={econ.trialsEnded ? t("adminHome.trialToPaidOf", locale).replace("{paid}", num(econ.trialsPaid)).replace("{ended}", num(econ.trialsEnded)) : t("adminHome.trialsNone", locale)}
              href={economics}
            />
          </FigureList>
        </Card>

        <Card id="overview-health">
          <CardHeader>
            <div className="flex items-center gap-1">
              <CardTitle>{t("adminHome.healthTitle", locale)}</CardTitle>
              <InfoTip>{t("adminHome.healthNote", locale)}</InfoTip>
            </div>
          </CardHeader>
          <FigureList>
            <FigureRow
              label={t("adminHome.tileCron", locale)}
              value={cronProblems.length ? t("adminHome.jobsFailing", locale).replace("{n}", num(cronProblems.length)) : t("adminHome.allRunning", locale)}
              tone={cronProblems.length ? "overdue" : "ok"}
              href="/admin/billing?show=jobs#jobs"
            />
            <FigureRow
              label={t("adminHome.tileUptime", locale)}
              value={uptime.state === "ok" && uptime.worst30d != null
                ? `${num(uptime.worst30d, 2)}%`
                : t(uptime.state === "off" ? "adminHome.notConnected" : "adminHome.cannotRead", locale)}
              tone={uptime.state !== "ok" ? "default" : uptime.down ? "overdue" : (uptime.worst30d ?? 100) < 99.5 ? "due" : "ok"}
              note={
                uptime.state === "off"
                  ? t("adminHome.connectUptime", locale)
                  : uptime.state === "ok" && uptime.down
                    ? t("adminHome.monitorsDown", locale).replace("{n}", num(uptime.down))
                    : uptime.state === "ok" && uptime.worst7d != null
                      ? t("adminHome.uptime7", locale).replace("{p}", num(uptime.worst7d, 2))
                      : undefined
              }
              href={UPTIME_ROBOT}
            />
            <FigureRow
              label={t("adminHome.tileErrors", locale)}
              value={sentry.state === "ok"
                ? `${num(sentry.open)}${sentry.capped ? "+" : ""}`
                : t(sentry.state === "off" ? "adminHome.notConnected" : "adminHome.cannotRead", locale)}
              tone={sentry.state !== "ok" ? "default" : sentry.new24h ? "due" : "default"}
              note={
                sentry.state === "off"
                  ? t("adminHome.connectSentry", locale)
                  : sentry.state === "ok" && sentry.new24h
                    ? t("adminHome.sentryNewShort", locale).replace("{n}", num(sentry.new24h))
                    : undefined
              }
              href={SENTRY}
            />
            <FigureRow
              label={t("adminHome.tileAi", locale)}
              value={num(aiEvents.length)}
              tone={aiEvents.length ? "due" : "default"}
              href="/admin/ai"
            />
            {health ? (
              <>
                <FigureRow
                  label={t("adminHome.tileRestarts", locale)}
                  value={num(health.restarts_30d)}
                  tone={restartedToday ? "overdue" : health.restarts_30d ? "due" : "default"}
                  note={health.last_restart ? t("adminHome.lastAt", locale).replace("{when}", dateTime(health.last_restart, locale)) : undefined}
                />
                <FigureRow
                  label={t("adminHome.tileTokenFaults", locale)}
                  value={num(health.token_faults_30d)}
                  tone={health.token_faults_30d ? "due" : "default"}
                  note={health.last_token_fault ? t("adminHome.lastAt", locale).replace("{when}", dateTime(health.last_token_fault, locale)) : undefined}
                />
              </>
            ) : null}
            <FigureRow label={t("adminHome.tileAlertEmail", locale)} value={t(supportAlertAddress() ? "adminHome.on" : "adminHome.off", locale)}
              tone={supportAlertAddress() ? "default" : "due"} note={supportAlertAddress() ? undefined : t("adminHome.alertEmailOff", locale)} />
            <FigureRow label={t("adminHome.tileVersion", locale)} value={version.date ?? "-"} note={version.commit ?? undefined} />
          </FigureList>
        </Card>

        {people ? (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-1">
                <CardTitle>{t("adminHome.platformPeopleTitle", locale)}</CardTitle>
                <InfoTip>{t("adminHome.peopleNote", locale)}</InfoTip>
              </div>
            </CardHeader>
            <FigureList>
              <FigureRow label={t("adminHome.tilePeople", locale)} value={num(people.people)} note={people.new_30d ? t("adminHome.peopleNew", locale).replace("{n}", num(people.new_30d)) : undefined} href="/admin/farms" />
              <FigureRow label={t("adminHome.tileActiveWeek", locale)} value={num(people.active_7d)} href="/admin/farms" />
              <FigureRow label={t("adminHome.tileSignedInToday", locale)} value={num(people.signed_in_1d)} href="/admin/farms" />
              <FigureRow label={t("adminHome.tileSignedInWeek", locale)} value={num(people.signed_in_7d)} href="/admin/farms" />
              <FigureRow label={t("adminHome.tileSignedInMonth", locale)} value={num(people.signed_in_30d)} href="/admin/farms" />
            </FigureList>
          </Card>
        ) : null}
      </div>
    </PageContainer>
  );
}
