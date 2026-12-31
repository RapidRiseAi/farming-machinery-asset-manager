import { t, type Lang } from "@/lib/i18n";

/** One row of `public.cron_health()`: a scheduled job and how it has been behaving. */
export type JobHealth = {
  route: string;
  last_started_at: string | null;
  last_finished_at: string | null;
  last_ok: boolean | null;
  hours_since: number | string | null;
  runs_7d: number;
  failures_7d: number;
  unfinished_7d: number;
};

export type JobStanding = "ok" | "late" | "hung" | "failed";

/**
 * How a nightly job stands now. Three kinds of trouble, because each needs something else done: one that hangs, one that
 * has stopped, and one whose last run reported an error.
 *
 * Late is 36 hours and not 24: Vercel fires a daily job within its hour, so a run at 03:05 followed by one at 03:55 is
 * ordinary drift, and an alarm that cried wolf at that would be ignored inside a week. `hours_since` counts from the
 * last start.
 */
export function jobStanding(job: Pick<JobHealth, "last_started_at" | "last_finished_at" | "last_ok" | "hours_since">): JobStanding {
  const hours = Number(job.hours_since ?? 0);
  if (job.last_started_at && !job.last_finished_at && hours > 1) return "hung";
  if (hours > 36) return "late";
  return job.last_ok === false ? "failed" : "ok";
}

const JOB_KEYS: Record<string, string> = {
  "/api/cron/nightly": "adminHome.job.nightly",
  "/api/cron/billing": "adminHome.job.billing",
  "/api/cron/exports": "adminHome.job.exports",
  "/api/cron/whatsapp": "adminHome.job.whatsapp",
};

/** A scheduled job by what it does. The ledger keeps the address it runs at (public.cron_health), which says nothing to a reader. */
export function jobName(route: string, locale: Lang): string {
  const key = Object.keys(JOB_KEYS).find((r) => r === route);
  return key ? t(JOB_KEYS[key], locale) : route;
}
