/**
 * A health score per business for Rapid Rise's farm list (10 December 2026): one number, a
 * level, and the reasons, so "at risk" always says why. Pure and tested; the page passes the
 * figures it already reads (admin_farm_activity, admin_people_signins, the farm's status).
 *
 * Out of 100, less for each sign that a customer is drifting away:
 *   suspended for payment             -40
 *   no vehicles added                 -30
 *   never used / quiet 30 / 14 / 7 d  -30 / -35 / -20 / -10   (last change of any kind)
 *   nobody signed in this week        -15
 *   only one person on it             -10   (the team was never invited)
 *   no job cards this month            -5
 * 75 and up is healthy, 50 to 74 worth watching, under 50 at risk. A closed business has no
 * score.
 */

export type FarmHealthInput = {
  status: string;
  machines: number;
  people: number;
  signedIn7d: number;
  jobsThisMonth: number;
  /** Days since the last change of any kind; null when nothing was ever recorded. */
  daysQuiet: number | null;
};

export type HealthReason = "suspended" | "noVehicles" | "neverUsed" | "quiet30" | "quiet14" | "quiet7" | "nobodySignedIn" | "onePerson" | "noJobs";
export type HealthLevel = "healthy" | "watch" | "risk";
export type FarmHealth = { score: number; level: HealthLevel; reasons: HealthReason[] } | null;

const SCORED = new Set(["active", "trial", "suspended"]);

export function farmHealth(f: FarmHealthInput): FarmHealth {
  if (!SCORED.has(f.status)) return null;
  const reasons: [HealthReason, number][] = [];
  if (f.status === "suspended") reasons.push(["suspended", 40]);
  if (f.machines <= 0) reasons.push(["noVehicles", 30]);
  if (f.daysQuiet == null) reasons.push(["neverUsed", 30]);
  else if (f.daysQuiet >= 30) reasons.push(["quiet30", 35]);
  else if (f.daysQuiet >= 14) reasons.push(["quiet14", 20]);
  else if (f.daysQuiet >= 7) reasons.push(["quiet7", 10]);
  if (f.people > 0 && f.signedIn7d <= 0) reasons.push(["nobodySignedIn", 15]);
  if (f.people <= 1) reasons.push(["onePerson", 10]);
  if (f.jobsThisMonth <= 0) reasons.push(["noJobs", 5]);
  const score = Math.max(0, 100 - reasons.reduce((s, [, n]) => s + n, 0));
  const level: HealthLevel = score >= 75 ? "healthy" : score >= 50 ? "watch" : "risk";
  // The biggest reasons first.
  return { score, level, reasons: reasons.sort((a, b) => b[1] - a[1]).map(([r]) => r) };
}
