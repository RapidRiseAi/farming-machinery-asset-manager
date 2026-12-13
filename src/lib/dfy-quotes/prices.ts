import { LIMITS } from "@/lib/limits";
import { editableServices } from "./catalogue";
import { z } from "zod";
import {
  DFY_HOURLY_CENTS,
  pricingSchema,
  type QuoteDraft,
  type QuoteLine,
} from "./model";

const defaultSchema = z.object({
  minutes: z.number().finite().min(0).max(10080),
  pricing: pricingSchema.refine((p) => p.mode !== "total").optional(),
});
export type ServicePrice = Pick<QuoteLine, "minutes" | "pricing">;
export type PriceList = Record<string, ServicePrice>;
export function readPrices(raw: string | null): PriceList {
  return raw
    ? z
        .record(z.string().regex(/^[a-z][a-z_0-9]*$/), defaultSchema)
        .parse(JSON.parse(raw))
    : {};
}
export function withPrice(line: QuoteLine, prices: PriceList) {
  const setting = Object.hasOwn(prices, line.service)
    ? prices[line.service]
    : undefined;
  return setting
    ? { ...line, minutes: setting.minutes, pricing: setting.pricing }
    : line;
}
export function priceNewQuote(q: QuoteDraft, prices: PriceList): QuoteDraft {
  const lines = q.lines.map((l) => withPrice(l, prices));
  const site = lines.find((l) => l.service === "site_visit");
  const call =
    q.call && prices.site_visit
      ? { ...q.call, visit: site?.minutes ?? prices.site_visit.minutes }
      : q.call;
  return { ...q, lines, call };
}
export function setLinePrice(
  q: QuoteDraft,
  id: string,
  price: ServicePrice,
): QuoteDraft {
  const lines = q.lines.map((line) =>
    line.id === id
      ? { ...line, minutes: price.minutes, pricing: price.pricing }
      : line,
  );
  const call =
    q.call && id === "call-site_visit"
      ? { ...q.call, visit: price.minutes }
      : q.call;
  return { ...q, lines, call };
}

export type PriceBook = { revision: number; prices: PriceList };
export function fullPrices(prices: PriceList): PriceList {
  return Object.fromEntries(
    editableServices.map(({ id, minutes }) => [id, prices[id] ?? { minutes }]),
  );
}

// Persist complete versions, including unchanged services. Keep scenario-specific
// times (e.g. a short pilot visit) unless an admin explicitly customised them.
export function bookOverrides(data: unknown): PriceList {
  const prices = z.record(z.string(), defaultSchema.strict()).parse(data);
  if (Object.keys(prices).length !== editableServices.length)
    throw new Error("invalid_service_count");
  const overrides: PriceList = {};
  for (const { id, minutes } of editableServices) {
    const item = prices[id];
    if (!item || item.minutes > 1440) throw new Error("invalid_service");
    if (
      item.pricing?.mode === "unit" &&
      item.pricing.cents >
        Math.floor(Number(((item.minutes * DFY_HOURLY_CENTS) / 60).toFixed(7)))
    )
      throw new Error("invalid_unit_rate");
    if (item.minutes !== minutes || item.pricing) overrides[id] = item;
  }
  return overrides;
}
export function priceFile(prices: PriceList) {
  return JSON.stringify(
    { format: "fleetwise-prices-v1", services: fullPrices(prices) },
    null,
    2,
  );
}
export function importPriceFile(raw: string) {
  if (new TextEncoder().encode(raw).length > LIMITS.dfyPriceBookBytes.value)
    throw new Error("invalid_size");
  const parsed = JSON.parse(raw);
  if (parsed?.format !== "fleetwise-prices-v1")
    throw new Error("invalid_format");
  return bookOverrides(parsed.services);
}
