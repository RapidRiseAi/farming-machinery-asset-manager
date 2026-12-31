import assert from "node:assert/strict";
import test from "node:test";
import { lifetimeReading, onOneMeter, replacementsByMachine } from "./meter-life";
import { costPerMeter, repairCents, spentCents, summariseCosts } from "./cost";

const quad = { machine_id: "quad", replaced_on: "2026-12-28", previous_reading: "1453.0", new_reading: "12.0" };

test("a new meter does not make the vehicle new", () => {
  assert.equal(lifetimeReading(12, [quad]), 1453);
  assert.equal(lifetimeReading(30, [quad]), 1471);
  // A second-hand cluster that shows more than the vehicle ever did.
  assert.equal(lifetimeReading(90_100, [{ replaced_on: "2026-01-01", previous_reading: 50_000, new_reading: 90_000 }]), 50_100);
  // Nobody could read the old one: only what the new one says is known.
  assert.equal(lifetimeReading(30, [{ replaced_on: "2026-01-01", previous_reading: null, new_reading: 0 }]), 30);
  assert.equal(lifetimeReading(null, [quad]), null);
  assert.equal(lifetimeReading(4806, []), 4806);
  // R146 360 over the quad's life, not over the twelve hours of its new meter.
  assert.equal(costPerMeter(14_636_000, 12), 1_219_667);
  assert.equal(costPerMeter(14_636_000, lifetimeReading(12, [quad])), 10_073);
});

test("use over a replacement is what it was, also with both readings on the same day", () => {
  const readings = [
    { reading: 1430, reading_date: "2026-11-30" }, { reading: 1453, reading_date: "2026-12-28" },
    { reading: 12, reading_date: "2026-12-28" }, { reading: 20, reading_date: "2026-12-30" }, { reading: null, reading_date: "2026-12-31" },
  ];
  assert.deepEqual(onOneMeter(readings, [quad]).map((r) => r.reading), [1430, 1453, 1453, 1461, null]);
  assert.deepEqual(onOneMeter(readings, []), readings);
  assert.deepEqual([...replacementsByMachine([quad, { ...quad, machine_id: "other" }]).keys()], ["quad", "other"]);
});

test("insurance is not a repair, and a vehicle's own price is not what it cost this month", () => {
  const rows = [
    { type: "purchase", source_type: "machine", amount_cents: 150_000_000 },
    { type: "other", source_type: "asset_contract", amount_cents: 2_268_000 },
    { type: "other", source_type: "job_card_line", amount_cents: 40_000 },
    { type: "parts", source_type: "job_card_line", amount_cents: 400_000 },
    { type: "labour", source_type: "job_card_line", amount_cents: 100_000 },
    { type: "invoice", source_type: "partner_document", amount_cents: 872_000 },
    { type: "fuel", source_type: "fuel_issue", amount_cents: 1_000_000 },
    { type: "something new", source_type: null, amount_cents: 1 },
  ];
  const { total, breakdown } = summariseCosts(rows);
  assert.equal(breakdown.contract, 2_268_000);
  assert.equal(breakdown.other, 40_001);
  assert.equal(repairCents(breakdown), 400_000 + 100_000 + 872_000 + 40_001);
  assert.equal(total, 154_680_001);
  assert.equal(spentCents(rows), 4_680_001);
});
