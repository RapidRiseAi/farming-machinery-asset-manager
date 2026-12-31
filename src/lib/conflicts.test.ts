import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictFieldLabel, conflictTitle, conflictValue, decisionValues, namedIds, typedValue, valueKind } from "./conflicts";

test("each column reads as what it is", () => {
  assert.equal(valueKind("machines", "purchase_price_cents"), "money");
  assert.equal(valueKind("machines", "type"), "enum");
  assert.equal(valueKind("machines", "assigned_operator_id"), "person");
  assert.equal(valueKind("job_cards", "date_in"), "date");
  assert.equal(valueKind("driver_credentials", "issued_on"), "date");
  assert.equal(valueKind("budgets", "period_start"), "date");
  assert.equal(valueKind("recurring_invoices", "auto_send"), "bool");
  assert.equal(valueKind("purchase_orders", "vat_rate_bps"), "percent");
  assert.equal(valueKind("job_card_lines", "qty"), "number");
  assert.equal(valueKind("machines", "reg_no"), "text");
});

test("values are written as people read them, in both languages", () => {
  assert.match(conflictValue("machines", "purchase_price_cents", 125000, "en"), /R\s?1\s?250,00/);
  assert.notEqual(conflictValue("machines", "status", "in_workshop", "en"), "in_workshop");
  assert.equal(conflictValue("machines", "reg_no", null, "en"), "(empty)");
  assert.equal(conflictValue("machines", "reg_no", null, "af"), "(leeg)");
  assert.equal(conflictValue("machines", "assigned_operator_id", "u1", "en", { people: { u1: "Thabo" }, vehicles: {} }), "Thabo");
  assert.equal(conflictValue("recurring_invoices", "auto_send", true, "af"), "Ja");
  assert.equal(conflictFieldLabel("reg_no", "en"), "Registration");
  assert.equal(conflictFieldLabel("some_new_id", "en"), "Some new");
  assert.equal(conflictTitle({ entity: "machines", label: "Hilux" }, "en"), "Hilux");
  assert.equal(conflictTitle({ entity: "job_cards", label: "Oil leak" }, "en"), "Job card: Oil leak");
  assert.equal(conflictTitle({ entity: "nope", label: null }, "en"), "Record");
});

test("a typed value is stored the way the record keeps it", () => {
  assert.deepEqual(typedValue("machines", "purchase_price_cents", "1 250,50"), { ok: true, value: 125050 });
  assert.deepEqual(typedValue("job_card_lines", "qty", "2,5"), { ok: true, value: 2.5 });
  assert.deepEqual(typedValue("job_cards", "date_in", "2026-12-17"), { ok: true, value: "2026-12-17" });
  assert.deepEqual(typedValue("job_cards", "date_in", "17/12/2026"), { ok: false });
  assert.deepEqual(typedValue("machines", "reg_no", "  CA 123  "), { ok: true, value: "CA 123" });
  assert.deepEqual(typedValue("machines", "type", "tractor"), { ok: false }, "a code is chosen, never typed");
  assert.deepEqual(typedValue("machines", "reg_no", ""), { ok: true, value: null });
});

test("the decision is complete or nothing", () => {
  const c = {
    entity: "machines",
    kind: "edit" as const,
    fields: { reg_no: { base: "A", theirs: "B", mine: "C" }, model: { base: "x", theirs: "y", mine: "z" } },
  };
  const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  assert.deepEqual(decisionValues(c, form({ choice_reg_no: "theirs", choice_model: "mine" })), { reg_no: "B", model: "z" });
  assert.deepEqual(decisionValues(c, form({ choice_reg_no: "typed", typed_reg_no: "D", choice_model: "theirs" })), { reg_no: "D", model: "y" });
  assert.equal(decisionValues(c, form({ choice_reg_no: "theirs" })), null, "a field left unchosen");
  assert.deepEqual(decisionValues(c, form({ choice_reg_no: "theirs", typed_reg_no: "E", choice_model: "mine" })), { reg_no: "E", model: "z" }, "typing a value chooses it");
  const d = { entity: "machines", kind: "delete" as const, fields: { name: { base: "a", theirs: "b" } } };
  assert.deepEqual(decisionValues(d, form({ choice: "delete" })), { $delete: true });
  assert.deepEqual(decisionValues(d, form({ choice: "keep" })), { $delete: false });
  assert.equal(decisionValues(d, form({})), null);
});

test("the people and vehicles a clash names are looked up once", () => {
  const u = "11111111-1111-4111-8111-111111111111";
  const v = "22222222-2222-4222-8222-222222222222";
  const ids = namedIds([
    { entity: "machines", fields: { assigned_operator_id: { base: null, theirs: u, mine: u } }, mine_by: "m", theirs_by: "t", resolved_by: null },
    { entity: "recurring_invoices", fields: { partner_client_vehicle_id: { theirs: v } }, mine_by: null, theirs_by: null, resolved_by: null },
  ]);
  assert.deepEqual(ids.people.sort(), ["m", "t", u].sort());
  assert.deepEqual(ids.vehicles, [v]);
});
