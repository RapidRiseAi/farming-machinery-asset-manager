import { z } from "zod";

/** Agreed customer billing rate per hour of work, regardless of how many people share the task. */
export const DFY_HOURLY_CENTS = 50_000;
export const KM_CENTS = 500;
export const QUOTE_VERSION = 1;
export const BASIS = [
  "manual",
  "assets",
  "vehicles",
  "light",
  "heavy",
  "equipment",
  "trailers",
  "drivers",
  "sites",
  "jobs",
  "trips",
  "documents",
  "fuel",
  "checks",
  "routes",
  "stops",
  "suppliers",
  "stock",
] as const;
export type Basis = (typeof BASIS)[number];
export const FREQUENCIES = [
  "monthly",
  "weekly",
  "working_day",
  "quarterly",
  "yearly",
  "once",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const CATEGORIES = [
  "setup",
  "records",
  "maintenance",
  "faults",
  "jobs",
  "partners",
  "parts",
  "fuel",
  "drivers",
  "routes",
  "compliance",
  "finance",
  "reporting",
  "visits",
  "systems",
] as const;
export type Category = (typeof CATEGORIES)[number];
export const AUDIENCES = [
  "owner",
  "mechanic",
  "finance",
  "driver",
  "partner",
  "existing",
] as const;

const number = (max: number) => z.number().finite().min(0).max(max);
const count = number(100_000).int();
const distance = number(100_000).refine((km) =>
  Number.isInteger(Number((km * 100).toFixed(8))),
);
const text = (max: number) => z.string().trim().max(max);
const money = number(1_000_000_000).int();
export const pricingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("hour"), cents: number(DFY_HOURLY_CENTS).int() }),
  z.object({ mode: z.literal("unit"), cents: money }),
  z.object({ mode: z.literal("total"), cents: money }),
]);
export type Pricing = z.infer<typeof pricingSchema>;
const lineSchema = z.object({
  pricing: pricingSchema.optional(),
  id: text(80).min(1),
  service: text(80).min(1),
  category: z.enum(CATEGORIES),
  title: text(160).min(1),
  scope: text(1_500),
  basis: z.enum(BASIS),
  quantity: number(100_000),
  frequency: z.enum(FREQUENCIES),
  repeats: number(1_000),
  minutes: number(10_080),

  humanPercent: number(100),
});
export const callSchema = z.object({
  // -1 is unanswered, 0 means the customer handles this area.
  notes: z.string().max(2000).optional(),
  example: z.boolean().optional(),
  choices: z.array(z.number().int().min(-1).max(4)).length(12),
  bookings: count,
  quotes: count,
  changes: count,
  invoices: count,
  visit: number(1440),

  tanks: count,
  movements: count,
  readings: count,
});
export type CallAnswers = z.infer<typeof callSchema>;
const draftSchema = z
  .object({
    version: z.literal(QUOTE_VERSION),
    call: callSchema.optional(),
    customer: text(160),
    contact: text(200),
    reference: text(80),
    validUntil: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/),
    requirements: text(4_000),
    exclusions: text(4_000),
    serviceHours: text(300),
    assets: z.object({
      light: count,
      heavy: count,
      equipment: count,
      trailers: count,
    }),
    workload: z.object({
      drivers: count,
      sites: count,
      jobs: count,
      trips: count,
      documents: count,
      fuel: count,
      checks: count,
      routes: count,
      stops: count,
      suppliers: count,
      stock: count,
    }),
    workingDays: number(31).int().min(1),
    lines: z.array(lineSchema).max(160),
    monthlyKm: distance.default(0),
    setupKm: distance.default(0),
    previousPricing: z.boolean().optional(),
    promotionName: text(64).optional(),
    discountCents: money.optional(),
    ongoingDiscount: z.boolean().optional(),
    setupDiscountPercent: number(100).optional(),
    setupDiscountCents: money.optional(),
    discountPercent: number(100),
    discountMonths: number(36).int(),
    taxMode: z.enum(["none", "inclusive"]),
    taxPercent: number(30),
  })
  .superRefine((q, ctx) => {
    if (new Set(q.lines.map((l) => l.id)).size !== q.lines.length)
      ctx.addIssue({ code: "custom", message: "duplicate_lines" });
    if (
      (q.discountPercent && q.discountCents) ||
      (q.setupDiscountPercent && q.setupDiscountCents)
    )
      ctx.addIssue({ code: "custom", message: "duplicate_discount" });
    if (q.ongoingDiscount && q.discountMonths !== 0)
      ctx.addIssue({ code: "custom", message: "ambiguous_duration" });
    if (
      (q.discountPercent || q.discountCents) &&
      !q.ongoingDiscount &&
      q.discountMonths === 0
    )
      ctx.addIssue({ code: "custom", message: "promotion_duration" });
    if (q.taxMode !== "none" && q.taxPercent === 0)
      ctx.addIssue({ code: "custom", message: "tax_rate" });
  });
export type QuoteDraft = z.infer<typeof draftSchema>;
export type QuoteLine = z.infer<typeof lineSchema>;

export function parseQuote(value: unknown): QuoteDraft {
  // Import prior drafts without charging old travel time or guessing distance.
  // Keep the entered labour times, but retire headcount, markups and flat fees.
  if (value && typeof value === "object") {
    const input = value as Record<string, unknown>;
    const legacy =
      input.monthlyKm === undefined ||
      input.taxMode === "exclusive" ||
      !!input.allowancePercent ||
      (Array.isArray(input.extras) && input.extras.length > 0);
    const parsed = draftSchema.parse({
      ...input,
      ...(legacy ? { previousPricing: true } : {}),
      taxMode: input.taxMode === "exclusive" ? "none" : input.taxMode,
    });
    if (parsed.lines.some((l) => l.service === "travel")) {
      parsed.lines = parsed.lines.filter((l) => l.service !== "travel");
      parsed.previousPricing = true;
    }
    return parsed;
  }
  return draftSchema.parse(value);
}
export function blankQuote(): QuoteDraft {
  return {
    version: 1,
    customer: "",
    contact: "",
    reference: "",
    validUntil: "",
    requirements: "",
    exclusions: "",
    serviceHours: "",
    assets: { light: 0, heavy: 0, equipment: 0, trailers: 0 },
    workload: {
      drivers: 0,
      sites: 1,
      jobs: 0,
      trips: 0,
      documents: 0,
      fuel: 0,
      checks: 0,
      routes: 0,
      stops: 0,
      suppliers: 0,
      stock: 0,
    },
    workingDays: 22,
    lines: [],
    monthlyKm: 0,
    setupKm: 0,
    discountPercent: 0,
    discountMonths: 0,
    taxMode: "none",
    taxPercent: 15,
  };
}
export function unitsFor(
  q: QuoteDraft,
  line: Pick<QuoteLine, "basis" | "quantity">,
): number {
  const a = q.assets;
  if (line.basis === "manual") return line.quantity;
  if (line.basis === "assets")
    return a.light + a.heavy + a.equipment + a.trailers;
  if (line.basis === "vehicles") return a.light + a.heavy;
  if (line.basis in a) return a[line.basis as keyof typeof a];
  return q.workload[line.basis as keyof QuoteDraft["workload"]];
}
export function frequencyFactor(
  frequency: Frequency,
  workingDays: number,
): number {
  switch (frequency) {
    case "weekly":
      return 52 / 12;
    case "working_day":
      return workingDays;
    case "quarterly":
      return 1 / 3;
    case "yearly":
      return 1 / 12;
    default:
      return 1;
  }
}
function tax(amount: number, q: QuoteDraft) {
  const vat =
    q.taxMode === "inclusive"
      ? Math.round((amount * q.taxPercent) / (100 + q.taxPercent))
      : 0;
  return { netCents: amount - vat, vatCents: vat, grossCents: amount };
}

// Unit prices are for a fully handled item. A partial workload reduces
// both billable minutes and the portion of that unit price charged.
export function labourAmount(
  minutes: number,
  occurrences: number,
  humanPercent: number,
  pricing?: Pricing,
) {
  const share = humanPercent / 100;
  const staffMinutes = minutes * occurrences * share;
  const cap = (staffMinutes * DFY_HOURLY_CENTS) / 60;
  const quoted =
    pricing?.mode === "unit"
      ? pricing.cents * occurrences * share
      : pricing?.mode === "total"
        ? pricing.cents
        : (staffMinutes * (pricing?.cents ?? DFY_HOURLY_CENTS)) / 60;
  const amount = Math.min(quoted, cap);
  return { staffMinutes, amount, limited: quoted - cap > 0.000001 };
}

/** Sole calculation path for browser, saved snapshots and customer PDF. */
export function calculateQuote(value: QuoteDraft) {
  const q = parseQuote(value);
  const lines = q.lines.map((line) => {
    const units = unitsFor(q, line);
    const occurrences =
      units * line.repeats * frequencyFactor(line.frequency, q.workingDays);
    const price = labourAmount(
      line.minutes,
      occurrences,
      line.humanPercent,
      line.pricing,
    );
    return {
      ...line,
      units,
      occurrences,
      ...price,
      cents: Math.floor(price.amount),
      oneOff: line.frequency === "once",
    };
  });
  const monthly = lines.filter((l) => !l.oneOff),
    setup = lines.filter((l) => l.oneOff);
  const sum = <T>(rows: T[], get: (row: T) => number) =>
    rows.reduce((n, row) => n + get(row), 0);
  // Round each pool once. Award the remaining cents to the largest fractional
  // remainders so splitting a service into multiple lines cannot increase its price.
  for (const pool of [monthly, setup]) {
    const missing =
      Math.floor(Number(sum(pool, (l) => l.amount).toFixed(7))) -
      sum(pool, (l) => l.cents);
    const ordered = [...pool].sort(
      (a, b) => b.amount - b.cents - (a.amount - a.cents),
    );
    for (const row of ordered.slice(0, missing)) row.cents++;
  }
  const monthlyLabourCents = sum(monthly, (l) => l.cents);
  const setupLabourCents = sum(setup, (l) => l.cents);
  const monthlyTravelCents = Math.round(q.monthlyKm * KM_CENTS);
  const setupTravelCents = Math.round(q.setupKm * KM_CENTS);
  // Re-evaluate negotiated amounts when the workload changes. Travel is never discounted.
  const saving = (labour: number, percent = 0, fixed = 0) =>
    Math.min(labour, fixed || Math.round((labour * percent) / 100));
  const discountCents = saving(
    monthlyLabourCents,
    q.discountPercent,
    q.discountCents,
  );
  const setupDiscountCents = saving(
    setupLabourCents,
    q.setupDiscountPercent,
    q.setupDiscountCents,
  );
  const standard = tax(monthlyLabourCents + monthlyTravelCents, q);
  const introductory = tax(
    monthlyLabourCents + monthlyTravelCents - discountCents,
    q,
  );
  const oneOff = tax(
    setupLabourCents + setupTravelCents - setupDiscountCents,
    q,
  );
  const recurringCents = q.ongoingDiscount
    ? introductory.grossCents
    : standard.grossCents;
  const assets = unitsFor(q, { basis: "assets", quantity: 0 });
  const monthlyMinutes = sum(monthly, (l) => l.staffMinutes);
  const setupMinutes = sum(setup, (l) => l.staffMinutes);
  const result = {
    lines,

    monthlyLabourCents,
    setupLabourCents,
    monthlyTravelCents,
    setupTravelCents,
    discountCents,
    setupDiscountCents,
    recurringCents,
    standard,
    introductory,
    oneOff,
    assets,
    monthlyMinutes,
    setupMinutes,
    firstMonthCents: introductory.grossCents + oneOff.grossCents,
    perAssetCents: assets ? Math.round(recurringCents / assets) : null,
  };
  if (
    [
      standard.grossCents,
      introductory.grossCents,
      setupLabourCents + setupTravelCents,
      oneOff.grossCents,
    ].some((n) => !Number.isSafeInteger(n) || n > 1_000_000_000)
  ) {
    throw new Error("quote_too_large");
  }
  return result;
}
export type QuoteCalculation = ReturnType<typeof calculateQuote>;
