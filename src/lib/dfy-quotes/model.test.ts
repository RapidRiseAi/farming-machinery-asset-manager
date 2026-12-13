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
  humanPercent: 100,
  ...change,
});
test("one staff hour is exactly R500; a blank quote has no minimum or hidden app fee", () => {
  assert.equal(calculateQuote(blankQuote()).standard.grossCents, 0);
  const q = blankQuote();
  q.lines = [line()];
  assert.equal(calculateQuote(q).standard.grossCents, 50_000);
});
test("asset counts, frequency and customer contribution determine billable time", () => {
  const q = blankQuote();
  q.assets.light = 10;
  q.lines = [
    line({
      basis: "vehicles",
      frequency: "weekly",
      minutes: 6,

      humanPercent: 50,
    }),
  ];
  const r = calculateQuote(q);
  assert.equal(r.monthlyMinutes, 130);
  assert.equal(r.standard.grossCents, 108_333);
  q.assets.equipment = 50;
  assert.equal(calculateQuote(q).standard.grossCents, r.standard.grossCents);
  q.assets.heavy = 10;
  assert.equal(calculateQuote(q).standard.grossCents, 216_666);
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
test("discount only applies to monthly labour. Distance is always R5 per km", () => {
  const q = blankQuote();
  q.lines = [line(), line({ id: "b", frequency: "once" })];
  q.monthlyKm = 40;
  q.setupKm = 10.5;
  q.discountPercent = 10;
  q.discountMonths = 3;
  const r = calculateQuote(q);
  assert.equal(r.standard.grossCents, 70000);
  assert.equal(r.introductory.grossCents, 65000);
  assert.equal(r.oneOff.grossCents, 55250);
  assert.equal(r.firstMonthCents, 120250);
  assert.equal(r.monthlyMinutes, 60);
  assert.throws(() => parseQuote({ ...q, monthlyKm: -1 }));
});
test("prior headcounts, flat charges, travel time, markups and tax additions never inflate an hour", () => {
  const draft = {
    ...blankQuote(),
    taxMode: "exclusive",
    extras: [{ label: "Travel", unitCents: 150000, quantity: 1 }],
    allowancePercent: 20,
    lines: [{ ...line(), people: 3 }, line({ id: "drive", service: "travel" })],
  };
  const q = parseQuote(draft);
  assert.equal(q.previousPricing, true);
  assert.equal(calculateQuote(q).standard.grossCents, 50000);
  assert.equal(q.lines.length, 1);
  q.taxMode = "inclusive";
  assert.deepEqual(calculateQuote(q).standard, {
    netCents: 43478,
    vatCents: 6522,
    grossCents: 50000,
  });
});
test("one site hour costs R500 with no automatic vehicle charge", () => {
  const q = blankQuote();
  q.lines = [line({ category: "visits" })];
  assert.equal(calculateQuote(q).standard.grossCents, 50000);
  assert.equal(calculateQuote(q).perAssetCents, null);
  q.assets.light = 4;
  assert.equal(calculateQuote(q).perAssetCents, 12_500);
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
test("small farm example is R283.33 for 34 minutes, with no five-vehicle floor", () => {
  const q = quotePreset("small", "en"),
    r = calculateQuote(q);
  assert.equal(r.assets, 3);
  assert.equal(r.monthlyMinutes, 34);
  assert.equal(r.standard.grossCents, 28_333);
  assert.equal(r.perAssetCents, 9_444);
  for (const preset of ["lodge", "fleetPreset"] as const)
    assert.ok(
      calculateQuote(quotePreset(preset, "af")).standard.grossCents > 0,
    );
});
test("overlapping active coverage is called out", () => {
  const q = blankQuote();
  q.lines = [
    line({ service: "dispatch_cover", category: "routes" }),
    line({ id: "b", service: "route_plan", category: "routes" }),
  ];
  assert.ok(quoteWarnings(q).includes("coverWarning"));
});

test("line items reconcile to the quoted hours across different asset groups", () => {
  const lodge = calculateQuote(quotePreset("lodge", "en"));
  assert.equal(lodge.monthlyMinutes, 138);
  assert.equal(lodge.standard.grossCents, 115000);
  assert.equal(
    lodge.lines.reduce((s, l) => s + l.cents, 0),
    115000,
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
test("a monthly visit is per site but the actual distance is billed once", () => {
  const q = quotePreset("fleetPreset", "en");
  q.monthlyKm = 40;
  const r = calculateQuote(q);
  assert.equal(r.standard.grossCents, 626666);
  assert.equal(r.monthlyTravelCents, 20000);
  assert.equal(
    r.lines.find((l) => l.service === "site_visit")?.staffMinutes,
    120,
  );
  assert.ok(!r.lines.some((l) => l.service === "travel"));
  q.workload.sites = 3;
  assert.equal(calculateQuote(q).monthlyTravelCents, 20000);
});
test("no task can raise the hourly rate above R500 and three hours cost R1,500", () => {
  for (const minutes of [1, 2, 15, 20, 45, 60, 90, 120, 180]) {
    const q = blankQuote();
    q.lines = [line({ minutes })];
    assert.ok(calculateQuote(q).monthlyLabourCents <= (minutes * 50000) / 60);
    if (minutes === 180)
      assert.equal(calculateQuote(q).monthlyLabourCents, 150000);
  }
});

test("monthly offers and one-off waivers preserve travel, VAT and the regular price", () => {
  const q = blankQuote();
  q.lines = [
    line({ minutes: 45 }),
    line({ id: "once", frequency: "once", minutes: 48 }),
  ];
  q.monthlyKm = 40;
  q.setupKm = 6;
  q.taxMode = "inclusive";
  q.discountPercent = 10;
  q.discountMonths = 3;
  q.setupDiscountPercent = 100;
  q.promotionName = "Launch";
  const r = calculateQuote(parseQuote(JSON.parse(JSON.stringify(q))));
  assert.equal(r.discountCents, 3750);
  assert.equal(r.setupDiscountCents, 40000);
  assert.equal(r.recurringCents, 57500);
  assert.equal(r.introductory.grossCents, 53750);
  assert.equal(r.oneOff.grossCents, 3000);
  assert.equal(r.firstMonthCents, 56750);
  assert.equal(r.introductory.vatCents, Math.round((53750 * 15) / 115));
  assert.equal(r.oneOff.vatCents, Math.round((3000 * 15) / 115));
});
test("fixed ongoing discounts follow edited work and never reduce distance charges", () => {
  const q = blankQuote();
  q.assets.light = 2;
  q.lines = [line(), line({ id: "setup", frequency: "once", minutes: 15 })];
  q.monthlyKm = 40;
  q.setupKm = 8;
  q.discountCents = 12550;
  q.ongoingDiscount = true;
  q.setupDiscountCents = 20000;
  const r = calculateQuote(q);
  assert.equal(r.recurringCents, 57450);
  assert.equal(r.perAssetCents, 28725);
  assert.equal(r.oneOff.grossCents, 4000);
  assert.equal(r.firstMonthCents, 61450);
  q.lines[0].minutes = 5;
  const reduced = calculateQuote(q);
  assert.equal(reduced.introductory.grossCents, 20000);
  assert.equal(reduced.firstMonthCents, 24000);
});
test("invalid and overlapping promotion instructions cannot be saved", () => {
  const q = blankQuote();
  for (const offer of [
    { discountCents: 100 },
    { discountCents: 100, discountPercent: 5, discountMonths: 2 },
    { setupDiscountPercent: 25, setupDiscountCents: 10 },
    { setupDiscountPercent: 101 },
    { discountCents: -1 },
    { discountCents: 1.2 },
    { discountMonths: 1, ongoingDiscount: true },
    { discountMonths: 37 },
    { promotionName: "x".repeat(65) },
  ])
    assert.throws(() => parseQuote({ ...q, ...offer }));
});
