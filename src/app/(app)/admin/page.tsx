import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";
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

import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { Stat, StatGrid } from "@/components/ui/stat";
import { AllClear } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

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
type FarmRow = { id: string; name: string; status: string; is_test: boolean; created_at: string; deleted_at: string | null };
type SubRow = { farm_id: string; status: string; created_at: string; cancelled_at: string | null; trial_ends_on: string | null };
type CronRow = { route: string; last_ok: boolean | null; failures_7d: number; last_finished_at: string | null };
type AiEvent = { id: string; kind: string; created_at: string };
type Activity = { farm_id: string; last_activity: string | null; last_seen?: string | null };
/** FLEETWISE's own records of trouble (public.admin_system_health, 20261209220000). */
type SystemHealth = { restarts_30d: number; last_restart: string | null; not_armed_30d: number; token_faults_30d: number; last_token_fault: string | null };
/** The platform's people, real accounts only (public.admin_platform_people, 20261209210000). */
type PlatformPeople = { people: number; signed_in_1d: number; signed_in_7d: number; signed_in_30d: number; active_7d: number; new_30d: number };

type Attention = { key: string; href: string; text: string; tone: "danger" | "warning" | "info"; tag: string };

/**
 * Rapid Rise's one dashboard: what needs a person today, across support, clients and the
 * machinery behind them. Every tile links to the screen that acts on it, and the list
 * under it names each thing (a case, a client, a failing job) with a link.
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
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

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
    readAll<FarmRow>(() => supabase.from("farms").select("id, name, status, is_test, created_at, deleted_at").order("name")),
    readAll<SubRow>(() => supabase.from("billing_subscriptions").select("farm_id, status, created_at, cancelled_at, trial_ends_on").is("deleted_at", null).order("created_at")),
    readAll<Activity>(() => supabase.rpc("admin_farm_activity", { p_month_start: monthStart }), { key: "farm_id" }),
    supabase.rpc("cron_health"),
    supabase.from("ai_health_events").select("id, kind, created_at").is("resolved_at", null).order("created_at", { ascending: false }).limit(50),
    // The business at a glance (9 Dec 2026): open invoices, and payments since last month began.
    readAll<BizInvoice>(() => supabase.from("billing_invoices").select("farm_id, status, total_incl_cents, amount_paid_cents").eq("status", "open").is("deleted_at", null).order("issued_on")),
    readAll<BizPayment>(() => supabase.from("billing_payments").select("farm_id, amount_incl_cents, paid_at").is("deleted_at", null)
      .gte("paid_at", new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString()).order("paid_at")),
    supabase.from("partner_applications").select("id", { count: "exact", head: true }).in("status", ["new", "talking"]),
    // Ideas and app problems nobody has answered yet (20261209200000).
    supabase.from("feedback_items").select("id, kind, title, is_test, created_at").eq("status", "received").is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(200),
  ]);
  // A failed read would show "all clear" on the one screen meant to say what is not.
  mustAll(results, "admin-overview:reads");
  const farms = (results[0].data as FarmRow[] | null) ?? [];
  const subs = (results[1].data as SubRow[] | null) ?? [];
  // Quiet means no change of ANY kind (last_seen, 20261209210000), not only no job card or fault.
  const activity = new Map(((results[2].data as Activity[] | null) ?? []).map((a) => [a.farm_id, a.last_seen ?? a.last_activity]));
  const cron = (results[3].data as CronRow[] | null) ?? [];
  const aiEvents = (results[4].data as AiEvent[] | null) ?? [];
  const biz = businessNumbers({
    farms,
    subs,
    invoices: (results[5].data as BizInvoice[] | null) ?? [],
    payments: (results[6].data as BizPayment[] | null) ?? [],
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
  const cronProblems = cron.filter((c) => c.last_ok === false || Number(c.failures_7d) > 0);

  // == Needs attention, most urgent first ==========================================
  const attention: Attention[] = [
    ...support.attention.map((a) => ({
      key: `ticket-${a.id}`,
      href: `/admin/support/${a.id}`,
      text: `${a.subject} · ${a.farm_name ?? a.workshop_name ?? "-"} · ${dateTime(a.next_due, locale)}`,
      tone: (a.overdue ? "danger" : "warning") as Attention["tone"],
      tag: t(a.overdue ? "support.due.overdue" : a.unanswered ? "adminHome.tagUnanswered" : "support.due.today", locale),
    })),
    // Someone says the app is not working: as urgent as a support case.
    ...newProblems.slice(0, 5).map((i) => ({
      key: `idea-${i.id}`,
      href: `/admin/ideas?show=new#idea-${i.id}`,
      text: t("adminHome.ideaProblem", locale).replace("{title}", i.title),
      tone: "warning" as const,
      tag: t("adminHome.tagIdeas", locale),
    })),
    // A monitor says the site is down, or Sentry saw new errors today (10 December 2026).
    ...(uptime.state === "ok"
      ? uptime.monitors.filter((m) => !m.up && !m.paused).map((m) => ({
          key: `down-${m.name}`,
          href: "https://dashboard.uptimerobot.com/monitors",
          text: t("adminHome.monitorDown", locale).replace("{name}", m.name),
          tone: "danger" as const,
          tag: t("adminHome.tagHealth", locale),
        }))
      : []),
    ...(sentry.state === "ok" && sentry.new24h > 0
      ? [{
          key: "sentry-new",
          href: "https://rapid-rise-ai.sentry.io/issues/",
          text: t("adminHome.sentryNew", locale).replace("{n}", num(sentry.new24h)),
          tone: "warning" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    // The API was restarted in the last day: say so at the top, with when.
    ...(restartedToday && health?.last_restart
      ? [{
          key: "restart",
          href: "/admin",
          text: t("adminHome.restartedToday", locale).replace("{when}", dateTime(health.last_restart, locale)),
          tone: "danger" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    ...cronProblems.map((c) => ({
      key: `cron-${c.route}`,
      href: "/admin/billing",
      text: t("adminHome.cronFailing", locale).replace("{route}", c.route),
      tone: "danger" as const,
      tag: t("adminHome.tagHealth", locale),
    })),
    ...(aiEvents.length
      ? [{
          key: "ai",
          href: "/admin/ai",
          text: t("adminHome.aiEventsOpen", locale).replace("{n}", num(aiEvents.length)),
          tone: "warning" as const,
          tag: t("adminHome.tagHealth", locale),
        }]
      : []),
    ...inGrace.map((f) => ({
      key: `grace-${f.id}`,
      href: `/admin/farms/${f.id}`,
      text: t("adminHome.clientInGrace", locale).replace("{farm}", f.name),
      tone: "warning" as const,
      tag: t("adminHome.tagBilling", locale),
    })),
    ...awaiting.map((f) => ({
      key: `awaiting-${f.id}`,
      href: `/admin/farms/${f.id}`,
      text: t("adminHome.clientAwaiting", locale).replace("{farm}", f.name),
      tone: "info" as const,
      tag: t("adminHome.tagSignup", locale),
    })),
    ...quiet.slice(0, 10).map((f) => ({
      key: `quiet-${f.id}`,
      href: `/admin/farms/${f.id}`,
      text: t("adminHome.clientQuiet", locale).replace("{farm}", f.name),
      tone: "info" as const,
      tag: t("adminHome.tagQuiet", locale),
    })),
  ];

  const toggle = (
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
        actions={toggle}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {sp.denied ? <Flash tone="warning" message={t("errors.forbidden", locale)} /> : null}
      {supportAlertAddress() ? null : <Flash tone="info" clearParams={false} message={t("adminHome.alertEmailOff", locale)} />}

      <section className="flex flex-col gap-3" aria-labelledby="overview-support">
        <h2 id="overview-support" className="section-mark text-lg font-bold tracking-tight text-ink">{t("adminHome.supportTitle", locale)}</h2>
        <StatGrid columns={4}>
          <Stat label={t("adminHome.tileNew", locale)} value={num(support.new)} tone={support.new ? "brand" : "default"} href="/admin/support?status=unanswered" />
          <Stat label={t("adminHome.tileDueToday", locale)} value={num(support.due_today)} tone={support.due_today ? "due" : "default"} href="/admin/support" />
          <Stat label={t("adminHome.tileOverdue", locale)} value={num(support.overdue)} tone={support.overdue ? "overdue" : "default"} href="/admin/support?status=overdue" />
          <Stat label={t("adminHome.tileWaiting", locale)} value={num(support.waiting)} href="/admin/support?status=waiting" />
          <Stat
            label={t("adminHome.tileDisputes", locale)}
            value={num(support.disputes)}
            tone={support.disputes ? "overdue" : "default"}
            delta={support.dispute_next_due ? t("adminHome.disputeNextDue", locale).replace("{when}", dateTime(support.dispute_next_due, locale)) : undefined}
            href="/admin/support?kind=dispute"
          />
          <Stat label={t("adminHome.tilePrivacy", locale)} value={num(support.privacy)} href="/admin/support?kind=privacy_request" />
          <Stat label={t("adminHome.tileExports", locale)} value={num(support.exports)} href="/admin/support?kind=export_request" />
          <Stat
            label={t("adminHome.tileIdeas", locale)}
            value={num(newIdeas.length)}
            tone={newProblems.length ? "due" : newIdeas.length ? "brand" : "default"}
            delta={newProblems.length ? t("adminHome.ideasProblems", locale).replace("{n}", num(newProblems.length)) : undefined}
            href={withTest ? "/admin/ideas?show=new&test=1" : "/admin/ideas?show=new"}
          />
        </StatGrid>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="overview-clients">
        <h2 id="overview-clients" className="section-mark text-lg font-bold tracking-tight text-ink">{t("adminHome.clientsTitle", locale)}</h2>
        <StatGrid columns={4}>
          {CLIENT_STATES.map((s) => (
            <Stat
              key={s}
              label={t(`adminHome.state.${s}`, locale)}
              value={num(counts[s])}
              tone={s === "grace" && counts[s] ? "due" : s === "suspended" && counts[s] ? "overdue" : "default"}
              href={s === "awaiting_payment" || s === "grace" ? "/admin/billing" : "/admin/farms"}
            />
          ))}
          <Stat label={t("adminHome.tileQuiet", locale)} value={num(quiet.length)} tone={quiet.length ? "due" : "default"} href="/admin/farms" />
        </StatGrid>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="overview-business">
        <h2 id="overview-business" className="section-mark text-lg font-bold tracking-tight text-ink">{t("adminHome.businessTitle", locale)}</h2>
        <StatGrid columns={4}>
          <Stat
            label={t("adminHome.tileMrr", locale)}
            value={rands(econ.mrrCents)}
            delta={t("adminHome.mrrPaying", locale).replace("{n}", num(econ.payingCustomers))}
            href={withTest ? "/admin/economics?test=1" : "/admin/economics"}
          />
          <Stat
            label={t("adminHome.tileTrialToPaid", locale)}
            value={trialRate == null ? "-" : `${trialRate}%`}
            delta={t("adminHome.trialToPaidOf", locale).replace("{paid}", num(econ.trialsPaid)).replace("{ended}", num(econ.trialsEnded))}
            href={withTest ? "/admin/economics?test=1" : "/admin/economics"}
          />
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
            delta={biz.openInvoices ? t("adminHome.owedInvoices", locale).replace("{n}", num(biz.openInvoices)) : undefined}
            href="/admin/billing"
          />
          <Stat label={t("adminHome.tileNewThisMonth", locale)} value={num(biz.newThisMonth)} tone={biz.newThisMonth ? "ok" : "default"} href="/admin/farms" />
          <Stat label={t("adminHome.tileCancelledThisMonth", locale)} value={num(biz.cancelledThisMonth)} tone={biz.cancelledThisMonth ? "overdue" : "default"} href="/admin/billing" />
          <Stat label={t("adminHome.tileTrialsEnding", locale)} value={num(biz.trialsEndingThisWeek)} tone={biz.trialsEndingThisWeek ? "due" : "default"} href="/admin/billing" />
          <Stat label={t("adminHome.tilePartnerRequests", locale)} value={num(partnerRequests)} tone={partnerRequests ? "brand" : "default"} href="/admin/partners" />
        </StatGrid>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="overview-health">
        <h2 id="overview-health" className="section-mark text-lg font-bold tracking-tight text-ink">{t("adminHome.healthTitle", locale)}</h2>
        <StatGrid columns={4}>
          <Stat
            label={t("adminHome.tileCron", locale)}
            value={cronProblems.length ? num(cronProblems.length) : t("adminHome.allRunning", locale)}
            valueKind={cronProblems.length ? "number" : "text"}
            tone={cronProblems.length ? "overdue" : "ok"}
            href="/admin/billing"
          />
          <Stat
            label={t("adminHome.tileAi", locale)}
            value={aiEvents.length ? num(aiEvents.length) : t("adminHome.nothingOpen", locale)}
            valueKind={aiEvents.length ? "number" : "text"}
            tone={aiEvents.length ? "due" : "ok"}
            href="/admin/ai"
          />
          <Stat
            label={t("adminHome.tileUptime", locale)}
            value={uptime.state === "ok" && uptime.worst30d != null
              ? `${uptime.worst30d.toFixed(2)}%`
              : t(uptime.state === "off" ? "adminHome.notConnected" : "adminHome.cannotRead", locale)}
            valueKind={uptime.state === "ok" && uptime.worst30d != null ? "number" : "text"}
            tone={uptime.state !== "ok" ? "default" : uptime.down ? "overdue" : (uptime.worst30d ?? 100) < 99.5 ? "due" : "ok"}
            delta={
              uptime.state === "off"
                ? t("adminHome.connectUptime", locale)
                : uptime.state === "ok" && uptime.down
                  ? t("adminHome.monitorsDown", locale).replace("{n}", num(uptime.down))
                  : uptime.state === "ok" && uptime.worst7d != null
                    ? t("adminHome.uptime7", locale).replace("{p}", uptime.worst7d.toFixed(2))
                    : undefined
            }
          />
          <Stat
            label={t("adminHome.tileErrors", locale)}
            value={sentry.state === "ok"
              ? `${num(sentry.open)}${sentry.capped ? "+" : ""}`
              : t(sentry.state === "off" ? "adminHome.notConnected" : "adminHome.cannotRead", locale)}
            valueKind={sentry.state === "ok" ? "number" : "text"}
            tone={sentry.state !== "ok" ? "default" : sentry.new24h ? "due" : sentry.open ? "default" : "ok"}
            delta={
              sentry.state === "off"
                ? t("adminHome.connectSentry", locale)
                : sentry.state === "ok" && sentry.new24h
                  ? t("adminHome.sentryNewShort", locale).replace("{n}", num(sentry.new24h))
                  : undefined
            }
            href={sentry.state === "ok" ? "https://rapid-rise-ai.sentry.io/issues/" : undefined}
          />
          <Stat label={t("adminHome.tileVersion", locale)} value={version.date ?? "-"} valueKind="text" delta={version.commit ?? undefined} />
          {health ? (
            <>
              <Stat
                label={t("adminHome.tileRestarts", locale)}
                value={num(health.restarts_30d)}
                tone={restartedToday ? "overdue" : health.restarts_30d ? "due" : "ok"}
                delta={health.last_restart ? t("adminHome.lastAt", locale).replace("{when}", dateTime(health.last_restart, locale)) : undefined}
              />
              <Stat
                label={t("adminHome.tileTokenFaults", locale)}
                value={num(health.token_faults_30d)}
                tone={health.token_faults_30d ? "due" : "ok"}
                delta={health.last_token_fault ? t("adminHome.lastAt", locale).replace("{when}", dateTime(health.last_token_fault, locale)) : undefined}
              />
            </>
          ) : null}
        </StatGrid>
        <p className="text-xs text-sand-500">
          {t("adminHome.healthNote", locale)}{" "}
          <a className="text-brand-ink underline" href="https://dashboard.uptimerobot.com/monitors" target="_blank" rel="noreferrer">UptimeRobot</a>
          {" · "}
          <a className="text-brand-ink underline" href="https://rapid-rise-ai.sentry.io/issues/" target="_blank" rel="noreferrer">Sentry</a>
        </p>
      </section>

      {people ? (
        <section className="flex flex-col gap-3" aria-labelledby="overview-people">
          <h2 id="overview-people" className="section-mark text-lg font-bold tracking-tight text-ink">{t("adminHome.platformPeopleTitle", locale)}</h2>
          <StatGrid columns={4}>
            <Stat label={t("adminHome.tilePeople", locale)} value={num(people.people)} delta={people.new_30d ? t("adminHome.peopleNew", locale).replace("{n}", num(people.new_30d)) : undefined} />
            <Stat label={t("adminHome.tileSignedInToday", locale)} value={num(people.signed_in_1d)} />
            <Stat label={t("adminHome.tileSignedInWeek", locale)} value={num(people.signed_in_7d)} />
            <Stat label={t("adminHome.tileSignedInMonth", locale)} value={num(people.signed_in_30d)} />
            <Stat label={t("adminHome.tileActiveWeek", locale)} value={num(people.active_7d)} tone={people.active_7d ? "ok" : "default"} />
          </StatGrid>
          <p className="text-xs text-sand-500">{t("adminHome.peopleNote", locale)}</p>
        </section>
      ) : null}

      <Card flush>
        <div className="p-4 pb-0 sm:p-5 sm:pb-0">
          <CardTitle>{t("adminHome.attentionTitle", locale)}</CardTitle>
        </div>
        {attention.length === 0 ? (
          <div className="p-4 sm:p-5">
            <AllClear title={t("adminHome.attentionEmpty", locale)} hint={t("adminHome.attentionEmptyHint", locale)} />
          </div>
        ) : (
          <ul className="divide-y divide-sand-200">
            {attention.map((a) => (
              <li key={a.key}>
                <Link href={a.href} className="focus-ring flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-hover sm:px-5">
                  <span className="min-w-0 break-words text-sm text-ink">{a.text}</span>
                  <Badge tone={a.tone}>{a.tag}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}
