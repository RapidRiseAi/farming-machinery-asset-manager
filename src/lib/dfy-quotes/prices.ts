import { z } from "zod";
import { pricingSchema, type QuoteDraft, type QuoteLine } from "./model";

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
