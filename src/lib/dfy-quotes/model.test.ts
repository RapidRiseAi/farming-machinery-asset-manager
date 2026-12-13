import test from "node:test";
import assert from "node:assert/strict";
import {
  blankQuote,
  calculateQuote,
  parseQuote,
  type QuoteLine,
} from "./model";
import { SERVICES } from "./catalogue";
import { quotePreset, quoteWarnings } from "./presets";
import { t } from "@/lib/i18n";

const line = (change: Partial<QuoteLine> = {}): QuoteLine => ({
  id: "a",
  service: "custom",
  category: "records",
  title: "Example",
  scope: "",
  basis: "manual",
  quantity: 1,
  frequency: "monthly",
  repeats: 1,
  minutes: 60,
  people: 1,
  humanPercent: 100,
  ...change,
});
test("one staff hour is exactly R500; a blank quote has no minimum or hidden app fee", () => {
  assert.equal(calculateQuote(blankQuote()).standard.grossCents, 0);
  const q = blankQuote();
  q.lines = [line()];
  assert.equal(calculateQuote(q).standard.grossCents, 50_000);
});
test("asset counts, frequency, people and customer contribution determine staff-hours", () => {
  const q = blankQuote();
  q.assets.light = 10;
  q.lines = [
    line({
      basis: "vehicles",
      frequency: "weekly",
      minutes: 6,
      people: 2,
      humanPercent: 50,
    }),
  ];
  const r = calculateQuote(q);
  assert.equal(r.monthlyMinutes, 260);
  assert.equal(r.standard.grossCents, 216_667);
  q.assets.equipment = 50;
  assert.equal(calculateQuote(q).standard.grossCents, r.standard.grossCents);
  q.assets.heavy = 10;
  assert.equal(calculateQuote(q).standard.grossCents, 433_333);
});
test("daily, quarterly, annual and setup work use different periods", () => {
  const q = blankQuote();
  q.workingDays = 20;
  q.lines = [
    line({ minutes: 3, frequency: "working_day" }),
    line({ id: "b", minutes: 180, frequency: "quarterly" }),
    line({ id: "c", minutes: 720, frequency: "yearly" }),
    line({ id: "d", minutes: 120, frequency: "once" }),
  ];
  const r = calculateQuote(q);
  assert.equal(r.monthlyMinutes, 180);
  assert.equal(r.standard.grossCents, 150_000);
  assert.equal(r.oneOff.grossCents, 100_000);
  assert.equal(r.firstMonthCents, 250_000);
});
test("promotion discounts recurring labour and explicit allowance, never setup or pass-through extras", () => {
  const q = blankQuote();
  q.lines = [line(), line({ id: "b", frequency: "once" })];
  q.allowancePercent = 20;
  q.discountPercent = 10;
  q.discountMonths = 3;
  q.extras = [
    {
      id: "x",
      label: "Travel distance",
      quantity: 10,
      unitCents: 500,
      frequency: "monthly",
    },
    {
      id: "y",
      label: "Labels",
      quantity: 1,
      unitCents: 2_000,
      frequency: "once",
    },
  ];
  const r = calculateQuote(q);
  assert.equal(r.standard.grossCents, 65_000);
  assert.equal(r.introductory.grossCents, 59_000);
  assert.equal(r.oneOff.grossCents, 52_000);
  assert.equal(r.firstMonthCents, 111_000);
  assert.equal(r.monthlyMinutes, 72);
});
test("VAT inclusive and exclusive treatments reconcile net, VAT and gross", () => {
  const q = blankQuote();
  q.lines = [line()];
  q.taxMode = "exclusive";
  assert.deepEqual(calculateQuote(q).standard, {
    netCents: 50_000,
    vatCents: 7_500,
    grossCents: 57_500,
  });
  q.taxMode = "inclusive";
  assert.deepEqual(calculateQuote(q).standard, {
    netCents: 43_478,
    vatCents: 6_522,
    grossCents: 50_000,
  });
});
test("no assets has no invented per-asset rate; two staff double a site visit", () => {
  const q = blankQuote();
  q.lines = [line({ category: "visits", people: 2 })];
  assert.equal(calculateQuote(q).standard.grossCents, 100_000);
  assert.equal(calculateQuote(q).perAssetCents, null);
  q.assets.light = 4;
  assert.equal(calculateQuote(q).perAssetCents, 25_000);
});
test("zero human intervention is free; decimal labour rounds at cents, not whole hours", () => {
  const q = blankQuote();
  q.lines = [line({ minutes: 1 })];
  assert.equal(calculateQuote(q).standard.grossCents, 833);
  q.lines[0].humanPercent = 0;
  assert.equal(calculateQuote(q).standard.grossCents, 0);
});
test("bad numbers, duplicate lines and durationless promotions cannot be saved", () => {
  for (const n of [-1, NaN, Infinity]) {
    const q = blankQuote();
    q.lines = [line({ minutes: n })];
    assert.throws(() => parseQuote(q));
  }
  const q = blankQuote();
  q.lines = [line(), line()];
  assert.throws(() => parseQuote(q));
  q.lines = [];
  q.discountPercent = 10;
  assert.throws(() => parseQuote(q));
});
test("catalogue covers the required small and large fleet work, with bilingual scopes", () => {
  assert.equal(new Set(SERVICES.map((s) => s.id)).size, SERVICES.length);
  for (const id of [
    "driver_call",
    "route_plan",
    "route_stop",
    "route_change",
    "dispatch_cover",
    "job_follow",
    "supplier_follow",
    "travel",
    "stock_count",
    "warranty_claim",
  ])
    assert.ok(SERVICES.some((s) => s.id === id));
  for (const s of SERVICES)
    for (const lang of ["en", "af"] as const)
      for (const field of ["title", "scope"]) {
        const k = `dfy.services.${s.id}.${field}`;
        assert.notEqual(t(k, lang), k);
      }
});
test("small farm example is R441.67 for 53 staff-minutes, with no five-vehicle floor", () => {
  const q = quotePreset("small", "en"),
    r = calculateQuote(q);
  assert.equal(r.assets, 3);
  assert.equal(r.monthlyMinutes, 53);
  assert.equal(r.standard.grossCents, 44_167);
  assert.equal(r.perAssetCents, 14_722);
  for (const preset of ["lodge", "fleetPreset"] as const)
    assert.ok(
      calculateQuote(quotePreset(preset, "af")).standard.grossCents > 0,
    );
});
test("overlapping reserved coverage is called out", () => {
  const q = blankQuote();
  q.lines = [
    line({ service: "dispatch_cover", category: "routes" }),
    line({ id: "b", service: "route_plan", category: "routes" }),
  ];
  assert.ok(quoteWarnings(q).includes("coverWarning"));
});

test("line items reconcile to the quoted hours across different asset groups", () => {
  const lodge = calculateQuote(quotePreset("lodge", "en"));
  assert.equal(lodge.monthlyMinutes, 348);
  assert.equal(lodge.standard.grossCents, 290000);
  assert.equal(
    lodge.lines.reduce((s, l) => s + l.cents, 0),
    290000,
  );
  const q = blankQuote();
  q.lines = [
    line({ minutes: 1 }),
    line({ id: "b", minutes: 1 }),
    line({ id: "c", minutes: 1 }),
    line({ id: "d", frequency: "once", minutes: 1 }),
  ];
  const r = calculateQuote(q);
  assert.equal(r.monthlyLabourCents, 2500);
  assert.equal(r.setupLabourCents, 833);
});
test("MAX includes a monthly visit per site and a separate return journey", () => {
  const q = quotePreset("fleetPreset", "en"),
    r = calculateQuote(q);
  assert.equal(r.standard.grossCents, 1548333);
  assert.equal(
    r.lines.find((l) => l.service === "site_visit")?.staffMinutes,
    120,
  );
  assert.equal(r.lines.find((l) => l.service === "travel")?.staffMinutes, 120);
  assert.ok(q.lines.every((l) => !l.scope));
  q.workload.sites = 3;
  assert.equal(
    calculateQuote(q).lines.find((l) => l.service === "travel")?.staffMinutes,
    180,
  );
});
