import { z } from "zod";

/** Agreed customer billing rate per staff-hour. */
export const DFY_HOURLY_CENTS = 50_000;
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
const money = number(100_000_000).int();
const text = (max: number) => z.string().trim().max(max);
const lineSchema = z.object({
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
  people: number(50).int().min(1),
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
  visit: count.max(1440),
  travel: count.max(1440),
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
    extras: z
      .array(
        z.object({
          id: text(80).min(1),
          label: text(160).min(1),
          quantity: number(100_000),
          unitCents: money,
          frequency: z.enum(["monthly", "once"]),
        }),
      )
      .max(30),
    allowancePercent: number(50),
    discountPercent: number(100),
    discountMonths: number(36).int(),
    taxMode: z.enum(["none", "exclusive", "inclusive"]),
    taxPercent: number(30),
  })
  .superRefine((q, ctx) => {
    if (new Set(q.lines.map((l) => l.id)).size !== q.lines.length)
      ctx.addIssue({ code: "custom", message: "duplicate_lines" });
    if (new Set(q.extras.map((l) => l.id)).size !== q.extras.length)
      ctx.addIssue({ code: "custom", message: "duplicate_extras" });
    if (q.discountPercent > 0 && q.discountMonths === 0)
      ctx.addIssue({ code: "custom", message: "promotion_duration" });
    if (q.taxMode !== "none" && q.taxPercent === 0)
      ctx.addIssue({ code: "custom", message: "tax_rate" });
  });
export type QuoteDraft = z.infer<typeof draftSchema>;
export type QuoteLine = z.infer<typeof lineSchema>;
export type QuoteExtra = QuoteDraft["extras"][number];

export function parseQuote(value: unknown): QuoteDraft {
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
    extras: [],
    allowancePercent: 0,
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
    q.taxMode === "none"
      ? 0
      : Math.round(
          q.taxMode === "inclusive"
            ? (amount * q.taxPercent) / (100 + q.taxPercent)
            : (amount * q.taxPercent) / 100,
        );
  return {
    netCents: q.taxMode === "inclusive" ? amount - vat : amount,
    vatCents: vat,
    grossCents: q.taxMode === "exclusive" ? amount + vat : amount,
  };
}

/** Sole calculation path for browser, saved snapshots and customer PDF. */
export function calculateQuote(value: QuoteDraft) {
  const q = parseQuote(value);
  const lines = q.lines.map((line) => {
    const units = unitsFor(q, line);
    const occurrences =
      units * line.repeats * frequencyFactor(line.frequency, q.workingDays);
    const minutes =
      (occurrences * line.minutes * line.people * line.humanPercent) / 100;
    return {
      ...line,
      units,
      occurrences,
      staffMinutes: minutes,
      cents: Math.floor((minutes * DFY_HOURLY_CENTS) / 60),
      oneOff: line.frequency === "once",
    };
  });
  const extras = q.extras.map((e) => ({
    ...e,
    cents: Math.round(e.quantity * e.unitCents),
  }));
  const monthly = lines.filter((l) => !l.oneOff),
    setup = lines.filter((l) => l.oneOff);
  const sum = <T>(rows: T[], get: (row: T) => number) =>
    rows.reduce((n, row) => n + get(row), 0);
  // Round each pool once. Award the remaining cents to the largest fractional
  // remainders so splitting a service into multiple lines cannot increase its price.
  for (const pool of [monthly, setup]) {
    const ideal = (l: (typeof lines)[number]) =>
      (l.staffMinutes * DFY_HOURLY_CENTS) / 60;
    const missing =
      Math.round((sum(pool, (l) => l.staffMinutes) * DFY_HOURLY_CENTS) / 60) -
      sum(pool, (l) => l.cents);
    const ordered = [...pool].sort(
      (a, b) => ideal(b) - b.cents - (ideal(a) - a.cents),
    );
    for (const row of ordered.slice(0, missing)) row.cents++;
  }
  const monthlyLabourCents = sum(monthly, (l) => l.cents);
  const setupLabourCents = sum(setup, (l) => l.cents);
  const allowanceCents = Math.round(
    (monthlyLabourCents * q.allowancePercent) / 100,
  );
  const monthlyExtrasCents = sum(
    extras.filter((e) => e.frequency === "monthly"),
    (e) => e.cents,
  );
  const setupExtrasCents = sum(
    extras.filter((e) => e.frequency === "once"),
    (e) => e.cents,
  );
  // Promotion applies only to recurring labour and its explicitly agreed allowance.
  const discountCents = Math.round(
    ((monthlyLabourCents + allowanceCents) * q.discountPercent) / 100,
  );
  const standard = tax(
    monthlyLabourCents + allowanceCents + monthlyExtrasCents,
    q,
  );
  const introductory = tax(
    monthlyLabourCents + allowanceCents + monthlyExtrasCents - discountCents,
    q,
  );
  const oneOff = tax(setupLabourCents + setupExtrasCents, q);
  const assets = unitsFor(q, { basis: "assets", quantity: 0 });
  const monthlyMinutes =
    sum(monthly, (l) => l.staffMinutes) * (1 + q.allowancePercent / 100);
  const setupMinutes = sum(setup, (l) => l.staffMinutes);
  const result = {
    lines,
    extras,
    monthlyLabourCents,
    setupLabourCents,
    allowanceCents,
    monthlyExtrasCents,
    setupExtrasCents,
    discountCents,
    standard,
    introductory,
    oneOff,
    assets,
    monthlyMinutes,
    setupMinutes,
    firstMonthCents: introductory.grossCents + oneOff.grossCents,
    perAssetCents: assets ? Math.round(standard.grossCents / assets) : null,
  };
  if (
    [standard.grossCents, introductory.grossCents, oneOff.grossCents].some(
      (n) => !Number.isSafeInteger(n) || n > 1_000_000_000,
    )
  ) {
    throw new Error("quote_too_large");
  }
  return result;
}
export type QuoteCalculation = ReturnType<typeof calculateQuote>;
