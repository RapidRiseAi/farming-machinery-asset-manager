/** What the dashboard says needs somebody: a list of things to do, not of things that are. */
import assert from "node:assert/strict";
import test from "node:test";
import { buildAttention } from "./attention";
import type { DashData } from "./data";

const NOW = new Date("2026-12-30T08:00:00Z");
const machine = (id: string, status = "active"): DashData["machines"][number] => ({
  id, name: id.toUpperCase(), status, meter_type: "hours", current_reading: 100, current_reading_date: "2026-12-01",
  warranty_expiry_date: null, warranty_expiry_hours: null, assigned_operator_id: null,
});
const fault = (id: string, machine_id: string, urgency: string, job_card_id: string | null = null): DashData["faults"][number] =>
  ({ id, machine_id, description: id, urgency, status: "open", created_at: "2026-12-20T08:00:00Z", job_card_id });
const job = (id: string, status: string): DashData["jobCards"][number] =>
  ({ id, machine_id: "a", type: "repair", status, total_cents: null, date_in: null, date_out: null });
const tyre = (machine_id: string, mm: number | null, kpa: number | null = null, status: DashData["tyres"][number]["status"] = "fitted"): DashData["tyres"][number] =>
  ({ tyre_id: `${machine_id}${mm}${kpa}${status}`, machine_id, status, latest_tread_mm: mm, new_tread_mm: 12, latest_pressure_kpa: kpa });
const data = (over: Partial<DashData>): DashData => ({
  now: NOW, machines: [machine("a"), machine("b"), machine("gone", "sold")],
  service: [], faults: [], jobCards: [], costs: [], fuel: [], licences: [], fines: [], tyres: [], ...over,
});
const items = (over: Partial<DashData>) => buildAttention(data(over), "en", true).groups.flatMap((g) => g.items);

test("a problem somebody is busy with does not ask for a job card", () => {
  const faults = [fault("lamp", "a", "can_work", "j1"), fault("noise", "a", "can_work")];
  const out = items({ faults, jobCards: [job("j1", "in_progress")] });
  assert.deepEqual(out.map((i) => [i.detail, i.ctaHref]), [["Noise", "/faults/noise"]]);
  // The job was closed and the problem is still open: somebody has to look again.
  assert.deepEqual(items({ faults, jobCards: [job("j1", "completed")] }).length, 2);
});

test("a vehicle that stands still stays on the list, behind the ones nobody is busy with", () => {
  const out = items({
    faults: [fault("engine", "a", "stopped", "j1"), fault("gearbox", "b", "stopped")], jobCards: [job("j1", "waiting_parts")],
  });
  assert.deepEqual(out.map((i) => [i.detail, i.ctaHref]), [["Gearbox", "/faults/gearbox"], ["Engine", "/jobcards/j1"]]);
});

test("worn and flat tyres are one line a vehicle", () => {
  const out = items({ tyres: [tyre("a", 0.9), tyre("a", 1), tyre("a", 9, 0), tyre("a", 9, 240), tyre("b", null), tyre("gone", 0.2), tyre("b", 0.4, null, "scrapped")] });
  assert.deepEqual(out.map((i) => i.detail), ["2 tyres are at the legal limit", "1 tyre is flat"]);
  assert.ok(out.every((i) => i.ctaHref === "/machines/a?tab=servicing"));
});
