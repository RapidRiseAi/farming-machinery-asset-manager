import { FAULT_LOOK, JOB_LOOK, WORK_LOOK, look, type StatusLook } from "@/components/ui/badge";
import { fill } from "./fill";
import { t, type Lang } from "./i18n";
import { workStatusLabel } from "./work";

export type FaultFacts = {
  status: string;
  /** The status of its job card; null when it has none, or one this reader may not open. */
  job?: string | null;
  /** The request to a contractor that was made from it. */
  request?: { status: string; contractor: string | null } | null;
  /** Who it was given to; `you` is the reader. */
  person?: { name: string; you: boolean } | null;
};

export type FaultStanding = StatusLook & {
  /** The words on its chip. */
  label: string;
  /** Who has it, where the chip does not say so. */
  who: string | null;
  /** Nobody has picked it up in any way. */
  nobody: boolean;
};

/**
 * Where one problem stands, said once (31 Dec 2026, open request 48).
 *
 * A row said it up to four times: a red "Open", "In job", "Job card: Not started", "Assigned to Sipho" or "Nobody looking
 * at it yet". Now it is the furthest thing that is true, on one chip: sorted, how far its job is, what the contractor said,
 * who has it, seen, or nobody yet. The same words on the list, on its own page, for the driver who reported it and under
 * the checklist that found it.
 */
export function faultStanding(f: FaultFacts, locale: Lang): FaultStanding {
  const say = (label: string, as: StatusLook, who: string | null = null, nobody = false): FaultStanding => ({ label, ...as, who, nobody });
  const has = f.person ? (f.person.you ? t("faults.youHaveIt", locale) : fill(t("faults.hasIt", locale), { name: f.person.name })) : null;
  if (f.status === "resolved") return say(t("faultStatus.resolved", locale), look(FAULT_LOOK, "resolved"));
  if (f.job) return say(t(`faults.job.${f.job}`, locale), look(JOB_LOOK, f.job));
  if (f.request) {
    const { contractor, status } = f.request;
    return say(workStatusLabel(status, locale), look(WORK_LOOK, status), contractor ? fill(t("faults.withContractor", locale), { name: contractor }) : null);
  }
  if (f.status === "in_job" || f.status === "scheduled" || f.status === "in_progress") return say(t(`faultStatus.${f.status}`, locale), look(FAULT_LOOK, f.status), has);
  if (has) return say(has, { tone: "info", shape: "ring" });
  if (f.status === "acknowledged") return say(t("faultStatus.acknowledged", locale), look(FAULT_LOOK, "acknowledged"));
  return say(t("faults.nobodyLooking", locale), { tone: "warning", shape: "ring" }, null, true);
}

/** What `StatusBadge` draws of it. */
export const chipOf = ({ label, tone, shape }: FaultStanding) => ({ label, tone, shape });

/** Finishing a job sorts its problem by itself, so a problem can only be marked sorted by hand when no job is running. */
export const jobStillRuns = (status: string | null | undefined) => !!status && status !== "completed" && status !== "approved";

export type FaultAction = "give" | "sorted" | "start" | "seen" | "reopen";
export type FaultMay = {
  /** Owner, manager, mechanic or the contractor. */
  canJob: boolean;
  /** Owner, manager or mechanic. */
  canResolve: boolean;
  job: string | null;
  /** On a job card, whether this reader may open it or not. */
  onCard: boolean;
  /** A contractor was asked to do it. */
  asked: boolean;
};

/**
 * What can be done with a problem besides its next step, the most likely first. Once it is on a job card or with a
 * contractor, who does it and how far it is are said there: said here too, the two disagree.
 */
export function faultActions(f: { status: string } & FaultMay): FaultAction[] {
  if (f.status === "resolved") return f.canResolve ? ["reopen"] : [];
  const elsewhere = f.asked || f.job != null || (f.onCard && !f.canResolve);
  const out: FaultAction[] = [];
  if (f.canResolve && !elsewhere) out.push("give");
  if (f.canResolve && !jobStillRuns(f.job)) out.push("sorted");
  if (f.canJob && !elsewhere && (f.status === "open" || f.status === "acknowledged")) out.push("start");
  if (f.canJob && !elsewhere && f.status === "open") out.push("seen");
  return out;
}
