import { withTab } from "@/components/ui/tabs-url";
import { dateExpiryStatus, licenceTypeLabel, warrantyNeedsAttention } from "@/lib/compliance";
import { daysAgo, whenText } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { treadVerdict } from "@/lib/tyres";
import type { DashData } from "./data";

/**
 * "Needs your attention": one ranked list, worst first, one row per machine. Each thing
 * to do carries where to do it: the exact tab or row, not just the machine page, which
 * used to leave the owner hunting for the action the button had just named.
 *
 * Retired and sold machines drop out, as everywhere. A problem that is on an open job card has somebody on it: it asked
 * for a job card it already had, and counted as one more thing to do (30 Dec 2026). A vehicle that stands still stays on
 * the list until it runs, after the ones nobody is busy with.
 */
export type Attend = {
  key: string;
  rank: number;
  /** Tie-break inside a rank: the deadline or the date it started, oldest first. */
  sortDate: string;
  machineId: string;
  machineName: string;
  detail: string;
  /** A system fact beside the person's words (when it was reported), never run into them. */
  meta?: string;
  status: { kind: "urgency" | "service" | "expiry" | "fine" | "tyre"; value: string };
  ctaLabel: string;
  ctaHref: string;
};
export type AttendGroup = { machineId: string; items: Attend[] };

const URGENCY_RANK: Record<string, number> = { stopped: 0, limping: 3, can_work: 5 };
/** The states of a job card that is still being worked on. */
export const OPEN_JOB = new Set(["reported", "open", "in_progress", "waiting_parts"]);
const capitalise = (s: string) => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

export function buildAttention(d: DashData, locale: Lang, finesAllowed: boolean): { total: number; groups: AttendGroup[] } {
  const now = d.now;
  const active = d.machines.filter((m) => m.status !== "retired" && m.status !== "sold");
  const ids = new Set(active.map((m) => m.id));
  const name = (id: string) => d.machines.find((m) => m.id === id)?.name ?? "-";
  const machineHref = (id: string) => `/machines/${id}`;
  const out: Attend[] = [];

  const jobStatus = new Map(d.jobCards.map((j) => [j.id, j.status]));
  for (const f of d.faults) {
    if (f.status === "resolved" || !ids.has(f.machine_id)) continue;
    const inHand = f.job_card_id != null && OPEN_JOB.has(jobStatus.get(f.job_card_id) ?? "");
    if (inHand && f.urgency !== "stopped") continue;
    out.push({
      key: `f-${f.id}`, rank: inHand ? 3 : URGENCY_RANK[f.urgency ?? ""] ?? 4, sortDate: f.created_at,
      machineId: f.machine_id, machineName: name(f.machine_id),
      detail: capitalise((f.description ?? "").trim()) || t(`urgency.${f.urgency ?? "can_work"}`, locale),
      meta: t("dashboard.reportedOn", locale).replace("{when}", whenText(f.created_at, locale, now)),
      status: { kind: "urgency", value: f.urgency ?? "can_work" },
      ctaLabel: t(inHand ? "work.openJobCard" : "jobcards.startNew", locale), ctaHref: inHand ? `/jobcards/${f.job_card_id}` : `/faults/${f.id}`,
    });
  }
  // A tyre at the legal limit may not be driven on, and a flat one cannot be: said once for the whole vehicle.
  for (const [value, one, many, wrong] of [
    ["replace", "dashboard.tyreWorn", "dashboard.tyresWorn", (x: DashData["tyres"][number]) => treadVerdict(x) === "replace"],
    ["flat", "dashboard.tyreFlat", "dashboard.tyresFlat", (x: DashData["tyres"][number]) => x.latest_pressure_kpa === 0 && treadVerdict(x) !== "replace"],
  ] as const) {
    const per = new Map<string, number>();
    for (const x of d.tyres) if (x.status === "fitted" && x.machine_id && ids.has(x.machine_id) && wrong(x)) per.set(x.machine_id, (per.get(x.machine_id) ?? 0) + 1);
    for (const [machineId, n] of per) {
      out.push({
        key: `t-${value}-${machineId}`, rank: 2, sortDate: "9999-12-31", machineId, machineName: name(machineId),
        detail: t(n === 1 ? one : many, locale).replace("{n}", String(n)), status: { kind: "tyre", value },
        ctaLabel: t("dashboard.ctaTyres", locale), ctaHref: withTab(machineHref(machineId), "servicing"),
      });
    }
  }
  for (const l of d.service) {
    if (!ids.has(l.machine_id) || (l.status !== "overdue" && l.status !== "due_soon")) continue;
    out.push({
      key: `s-${l.machine_id}-${l.task}`, rank: l.status === "overdue" ? 1 : 4, sortDate: l.next_due_date ?? "9999-12-31",
      machineId: l.machine_id, machineName: name(l.machine_id),
      detail: t(l.status === "overdue" ? "dashboard.serviceOverdueDetail" : "dashboard.serviceDueDetail", locale).replace("{task}", l.task),
      status: { kind: "service", value: l.status },
      ctaLabel: t("dashboard.ctaBookService", locale), ctaHref: withTab(machineHref(l.machine_id), "servicing"),
    });
  }
  const expiry = (key: string, machineId: string, label: string, date: string, st: "expiring" | "expired") =>
    out.push({
      key: `e-${key}`, rank: st === "expired" ? 2 : 4, sortDate: date || "9999-12-31",
      machineId, machineName: name(machineId),
      detail: `${label} · ${t(st === "expired" ? "dashboard.expiredOn" : "dashboard.expiresOn", locale).replace("{when}", whenText(date, locale, now))}`,
      status: { kind: "expiry", value: st },
      ctaLabel: t("dashboard.ctaPapers", locale), ctaHref: withTab(machineHref(machineId), "papers"),
    });
  for (const m of active) {
    // Ending soon or just ended; an old ended warranty has nothing left to do.
    const st = warrantyNeedsAttention(m);
    if (st) expiry(`w-${m.id}`, m.id, t("compliance.warranty", locale), m.warranty_expiry_date ?? "", st);
  }
  for (const l of d.licences) {
    if (!ids.has(l.machine_id)) continue;
    const st = dateExpiryStatus(l.expiry_date, l.reminder_lead_days);
    if (st === "expiring" || st === "expired") expiry(`l-${l.id}`, l.machine_id, licenceTypeLabel(l.type, locale), l.expiry_date, st);
  }
  if (finesAllowed) {
    for (const f of d.fines) {
      if (!ids.has(f.machine_id)) continue;
      // Ranked by the legal deadline, not by kind: a nomination due this week outranks a
      // service merely due soon, and an overdue one is nearly as bad as a stopped machine,
      // because the fine transfers to the owner.
      const daysLeft = f.nomination_deadline ? -(daysAgo(f.nomination_deadline, now) ?? 0) : null;
      const label = f.offence || f.notice_number || t("fines.noOffence", locale);
      out.push({
        key: `n-${f.id}`, rank: daysLeft == null ? 6 : daysLeft <= 7 ? 1 : daysLeft <= 30 ? 4 : 6,
        sortDate: f.nomination_deadline ?? "9999-12-31", machineId: f.machine_id, machineName: name(f.machine_id),
        detail: f.nomination_deadline
          ? `${label} · ${t("dashboard.nominationDue", locale).replace("{when}", whenText(f.nomination_deadline, locale, now))}`
          : label,
        status: { kind: "fine", value: f.status },
        ctaLabel: t("dashboard.ctaNominateDriver", locale), ctaHref: `/fines#fine-${f.id}`,
      });
    }
  }
  out.sort((a, b) => a.rank - b.rank || a.sortDate.localeCompare(b.sortDate) || a.machineName.localeCompare(b.machineName));

  // One row per machine. The list is already worst-first, so a machine's first item is its
  // worst, and the group order follows it.
  const groups = new Map<string, Attend[]>();
  for (const a of out) {
    const list = groups.get(a.machineId);
    if (list) list.push(a);
    else groups.set(a.machineId, [a]);
  }
  return { total: out.length, groups: [...groups.entries()].map(([machineId, items]) => ({ machineId, items })) };
}
