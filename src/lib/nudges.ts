/**
 * Customer nudges, shown to customers as "Tips from FLEETWISE" (20261210120000).
 *
 * The rules live in SQL (`app.customer_nudge_candidates`): which business is due which tip, at
 * most one a week, each kind once. This file is the app's half: where each tip opens, and which
 * templates are tips, so the email and push paths treat them as their own kind of message.
 *
 * Tips go to OWNERS, in the app and by email (to anyone whose `users.notify_nudges` is on, even
 * with alert emails off: a tip that only waits in the app never reaches the owner who stopped
 * opening it). Never by push. Each email carries its own signed "Stop these tips" link.
 */

import { setupSteps, type SetupStep } from "@/lib/setup-steps";

export const NUDGE_KINDS = ["trial_ending", "setup", "quiet", "unused_feature"] as const;
export type NudgeKind = (typeof NUDGE_KINDS)[number];

/** The features a tip may point at, in the order SQL offers them. */
export const NUDGE_FEATURES = ["fuel", "checklists", "trips"] as const;
export type NudgeFeature = (typeof NUDGE_FEATURES)[number];

const FEATURE_HREF: Record<NudgeFeature, string> = {
  fuel: "/fuel",
  checklists: "/checklists",
  trips: "/trips",
};

export const nudgeTemplate = (kind: NudgeKind): string => `nudge_${kind}`;

export function isNudgeTemplate(template: string): boolean {
  return nudgeKindOf(template) !== null;
}

export function nudgeKindOf(template: string): NudgeKind | null {
  return NUDGE_KINDS.find((k) => template === nudgeTemplate(k)) ?? null;
}

export function isNudgeFeature(value: unknown): value is NudgeFeature {
  return typeof value === "string" && (NUDGE_FEATURES as readonly string[]).includes(value);
}

export function isSetupStep(value: unknown): value is SetupStep["key"] {
  return typeof value === "string" && /^step[1-4]$/.test(value);
}

/** Where a tip opens: the step's own button, the feature's page, Billing, or Help. */
export function nudgeUrl(template: string, payload: Record<string, unknown>): string {
  switch (nudgeKindOf(template)) {
    case "trial_ending":
      return "/billing";
    case "setup": {
      // The same destination /onboarding's button for that step opens; the counts do not
      // change where a step's button goes.
      const step = setupSteps({ machines: 0, plans: 0, qrLabelsDone: false, users: 0 })
        .find((s) => s.key === payload.step);
      return step?.cta ?? "/onboarding";
    }
    case "quiet":
      return "/help";
    case "unused_feature":
      return isNudgeFeature(payload.feature) ? FEATURE_HREF[payload.feature] : "/notifications";
    default:
      return "/notifications";
  }
}
