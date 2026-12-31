import { BILLING_PERIODS, PLANS, type BillingPeriod, type Plan } from "@/lib/entitlements";

/**
 * Which answers on /help are for whom (31 Dec 2026, open request 48). Everybody used to read all of them: a driver met
 * the spending limit and what happens when a payment fails, and read about maps and chat where neither is switched on.
 */
export type HelpReader = "driver" | "mechanic" | "contractor" | "manager" | "owner";

/** Somebody without a role on the farm in use reads what a driver reads; Rapid Rise reads what an owner reads. */
export function helpReader(role: string | null, contractor: boolean): HelpReader {
  if (contractor) return "contractor";
  if (role === "owner" || role === "rr_admin") return "owner";
  return role === "manager" || role === "mechanic" ? role : "driver";
}

/** The screens with a "What is this?" worth reading first, and where each one is. */
export const ANSWER_PAGES = {
  driver: "/driver",
  dashboard: "/dashboard",
  machines: "/machines",
  faults: "/faults",
  jobcards: "/jobcards",
  calendar: "/calendar",
  checklists: "/checklists",
  fuel: "/fuel",
  contractor: "/contractor",
  clients: "/contractor/clients",
  documentsPartner: "/documents",
} as const;
export type AnswerPage = keyof typeof ANSWER_PAGES;

const OFFICE: readonly AnswerPage[] = ["dashboard", "machines", "faults", "jobcards", "calendar", "fuel"];
const PAGES: Record<HelpReader, readonly AnswerPage[]> = {
  driver: ["driver", "faults", "checklists", "fuel"],
  mechanic: ["jobcards", "faults", "machines", "calendar"],
  contractor: ["contractor", "clients", "documentsPartner", "jobcards"],
  manager: OFFICE,
  owner: OFFICE,
};

/** How things work, in keys `help.guide.<topic>Title` and `Body`; the figures are docs/commercial-source.json's. */
export const GUIDE_TOPICS = ["spaces", "payments", "spending", "imports", "exports", "equipment", "devices", "routes", "chat"] as const;
export type GuideTopic = (typeof GUIDE_TOPICS)[number];

const TOPICS: Record<HelpReader, readonly GuideTopic[]> = {
  driver: ["devices", "routes", "chat"],
  mechanic: ["devices", "equipment", "routes", "chat"],
  contractor: ["devices"],
  manager: ["imports", "exports", "equipment", "devices", "routes", "chat"],
  owner: GUIDE_TOPICS,
};

/** What the business in use has: its plan, what it switched on, and what Rapid Rise has released to it. */
export type HelpHas = { dashboard: boolean; fuel: boolean; routes: boolean; chat: boolean };

export function answerPages(reader: HelpReader, has: HelpHas): AnswerPage[] {
  return PAGES[reader].filter((page) => (page === "dashboard" ? has.dashboard : page === "fuel" ? has.fuel : true));
}

export function guideTopics(reader: HelpReader, has: HelpHas): GuideTopic[] {
  return TOPICS[reader].filter((topic) => (topic === "routes" ? has.routes : topic === "chat" ? has.chat : true));
}

/** Words that hold a first sentence and a line for each point, as the page explanations do. */
export function answerLines(words: string): { what: string; does: string[] } {
  const [what = "", ...does] = words.split("\n").map((line) => line.trim()).filter(Boolean);
  return { what, does };
}

/** "Ask for this plan" on /billing: the plan and how it would be paid, or null when the address asks for nothing we sell. */
export function askedPlan(sp: { ask?: string; plan?: string; billing_period?: string }): { plan: Plan; period: BillingPeriod } | null {
  if (sp.ask !== "plan") return null;
  const plan = PLANS.find((p) => p === sp.plan);
  return plan ? { plan, period: BILLING_PERIODS.find((p) => p === sp.billing_period) ?? "monthly" } : null;
}
