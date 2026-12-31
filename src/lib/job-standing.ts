import { shortDate } from "./format";
import { t, type Lang } from "./i18n";

/**
 * One sentence on where a job is and whose it is, for the person reading it (30 Dec 2026, open request 48). What can be
 * done about it is on the buttons beside it, so the sentence does not say it again.
 */
export function jobStanding(job: {
  status: string;
  /** Theirs: their own name is on it, or it is their workshop's job. */
  mine: boolean;
  /** Who has it, a person or a company; null when nobody does. */
  name: string | null;
  canApprove: boolean;
  approvedOn: string | null;
  approvedBy: string | null;
}, locale: Lang): string {
  if (job.status === "completed") return t(job.canApprove ? "jobview.now.check" : "jobview.now.checkWait", locale);
  if (job.status === "approved") {
    return t(job.approvedOn && job.approvedBy ? "jobview.now.approvedBy" : job.approvedOn ? "jobview.now.approvedOn" : "jobview.now.approved", locale)
      .replace("{name}", () => job.approvedBy ?? "")
      .replace("{date}", () => shortDate(job.approvedOn, locale));
  }
  const at = job.status === "waiting_parts" ? "waiting" : job.status === "in_progress" ? "doing" : "todo";
  const whose = job.mine ? "mine" : job.name ? "theirs" : "nobody";
  return t(`jobview.now.${at}.${whose}`, locale).replace("{name}", () => job.name ?? "");
}
