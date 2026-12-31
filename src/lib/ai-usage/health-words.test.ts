import assert from "node:assert/strict";
import test from "node:test";
import { healthLine } from "./health-words";

const FOUND: [string, Record<string, unknown>][] = [
  ["model_failures", { total: 12, failed: 9 }],
  ["holds_clamped", { rows: 40, clamped: 6 }],
  ["low_credit", { balance_usd: 1.42, threshold_usd: 5 }],
  ["no_credit", { calls_refused: 3 }],
  ["price_pending", { proposed: 0.0000012, current: 0.0000004 }],
  ["fx_stale", { proposed: 24.1, current: 17.35, day: "2026-12-29" }],
  ["model_unpriced", { reason: "not in the Gateway list and no price on file" }],
  ["voice_underreported", { farm_id: "f", tokens: 14, reported_seconds: 3, characters: 0 }],
];

test("every kind the nightly checks raise reads as a sentence in both languages", () => {
  for (const locale of ["en", "af"] as const) {
    for (const [kind, detail] of FOUND) {
      const line = healthLine(kind, detail, locale);
      assert.match(line, /[.]$/, `${locale} ${kind}: ${line}`);
      assert.doesNotMatch(line, /[{}_"]|aiUsage/, `${locale} ${kind}: ${line}`);
    }
  }
  assert.match(healthLine("model_failures", { total: 12, failed: 9 }, "en"), /9 of 12/);
  assert.match(healthLine("price_pending", { proposed: 0.0000012, current: 0.0000004 }, "en"), /\$0\.0000012/);
});

test("a kind without a sentence, or without its figures, still says what it holds", () => {
  assert.equal(healthLine("gateway_auth", { status: 403, message: "Free tier users do not have access" }, "en"), "status: 403, message: Free tier users do not have access");
  assert.equal(healthLine("model_failures", { asked: 12, last_error: "rate limited" }, "en"), "asked: 12, last error: rate limited");
  assert.equal(healthLine("something_new", {}, "en"), "");
});
