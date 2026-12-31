import { t, type Lang } from "@/lib/i18n";
import { num } from "@/lib/format";

/**
 * What an open AI health note says, in a sentence: its detail is the figures the check found (`health.ts`, `nightly.ts`)
 * and was printed on the admin page as the database keeps it, {"total":12,"failed":9}. A kind with no sentence here, or
 * a detail without the figures its sentence needs, still says everything it holds, as "word: value".
 */
export function healthLine(kind: string, detail: Record<string, unknown>, locale: Lang): string {
  const n = (key: string, places = 0) => {
    const v = detail[key];
    return typeof v === "number" && Number.isFinite(v) ? num(v, places) : null;
  };
  // A price is a tiny part of a dollar: its own digits, never rounded away.
  const usd = (key: string) => (typeof detail[key] === "number" ? `$${Number((detail[key] as number).toPrecision(6))}` : null);
  const say = (key: string, values: Record<string, string | null>): string | null => {
    let out = t(`aiUsage.admin.say.${key}`, locale);
    for (const [name, value] of Object.entries(values)) {
      if (value == null) return null;
      out = out.replace(`{${name}}`, () => value);
    }
    return out;
  };
  const said =
    kind === "model_failures" ? say("modelFailures", { failed: n("failed"), total: n("total") })
    : kind === "holds_clamped" ? say("holdsClamped", { clamped: n("clamped"), rows: n("rows") })
    : kind === "low_credit" ? say("lowCredit", { balance: usd("balance_usd"), threshold: usd("threshold_usd") })
    : kind === "no_credit" ? say("noCredit", { n: n("calls_refused") })
    : kind === "price_pending" ? say("pricePending", { proposed: usd("proposed"), current: usd("current") })
    : kind === "fx_stale" ? say("fxStale", { proposed: n("proposed", 2), current: n("current", 2) })
    : kind === "model_unpriced" ? say("modelUnpriced", {})
    : kind === "voice_underreported" ? say("voiceUnderreported", { tokens: n("tokens"), seconds: n("reported_seconds"), characters: n("characters") })
    : null;
  if (said) return said;
  return Object.entries(detail)
    .filter(([, value]) => value != null && value !== "")
    .map(([key, value]) => `${key.replace(/_/g, " ")}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
    .join(", ");
}
