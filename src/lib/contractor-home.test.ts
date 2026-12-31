import { test } from "node:test";
import assert from "node:assert/strict";
import { billedPerCustomer, homeMoney, homeWork, type HomeDoc } from "./contractor-home";
import { customerMoney } from "./partner-docs";
import { WORK_STATUSES, workTurn } from "./work";

let n = 0;
const doc = (over: Partial<HomeDoc>): HomeDoc => ({
  id: `d${++n}`, kind: "invoice", status: "sent", number: `INV-${n}`, total_cents: 100_000, amount_paid_cents: 0,
  due_date: "2027-01-31", corrects_document_id: null, quote_id: null, work_request_id: null,
  farm_id: null, partner_client_id: "c1", bill_to_name: "De Hoek", ...over,
});

test("late counts only what is still owed on invoices past their day, less their credit notes", () => {
  const late = doc({ due_date: "2026-12-30", amount_paid_cents: 30_000, status: "part_paid" });
  const m = homeMoney([
    late,
    doc({ kind: "credit_note", total_cents: 20_000, due_date: null, corrects_document_id: late.id }),
    doc({ due_date: "2026-12-31" }),                       // due today is not late
    doc({ due_date: "2026-11-01", status: "paid", amount_paid_cents: 100_000 }),
    doc({ due_date: "2026-11-01", status: "draft" }),
  ], "2026-12-31");
  assert.equal(m.lateCents, 50_000);
  assert.deepEqual(m.late.map((d) => d.id), [late.id]);
});

test("an invoice its credit note settled is not late", () => {
  const inv = doc({ due_date: "2026-11-01" });
  const m = homeMoney([inv, doc({ kind: "credit_note", corrects_document_id: inv.id, due_date: null })], "2026-12-31");
  assert.equal(m.lateCents, 0);
  assert.equal(m.late.length, 0);
});

test("owed is the documents list's own sum", () => {
  const docs = [doc({}), doc({ status: "part_paid", amount_paid_cents: 40_000 }), doc({ status: "draft" }), doc({ kind: "quote" })];
  assert.equal(homeMoney(docs, "2026-12-31").owedCents, customerMoney(docs).owedCents);
  assert.equal(homeMoney(docs, "2026-12-31").owedCents, 160_000);
});

test("an accepted quote is named until an invoice was made from it, or a request carries it", () => {
  const billed = doc({ kind: "quote", status: "accepted" });
  const open = doc({ kind: "quote", status: "accepted" });
  const onRequest = doc({ kind: "quote", status: "accepted", work_request_id: "w1" });
  const m = homeMoney([billed, open, onRequest, doc({ quote_id: billed.id, status: "draft" })], "2026-12-31");
  assert.deepEqual(m.toInvoice.map((d) => d.id), [open.id]);
  assert.equal(m.drafts.length, 1);
});

test("quotes still waiting for a yes add up", () => {
  const m = homeMoney([doc({ kind: "quote", total_cents: 5_000 }), doc({ kind: "quote", total_cents: 7_000 }), doc({ kind: "quote", status: "accepted" })], "2026-12-31");
  assert.equal(m.waiting.length, 2);
  assert.equal(m.waitingCents, 12_000);
});

test("what each customer was billed: a farm, a client and a one-time customer stay apart, drafts and quotes left out", () => {
  const rows = billedPerCustomer([
    doc({ total_cents: 10_000 }), doc({ total_cents: 20_000, status: "paid", amount_paid_cents: 20_000 }),
    doc({ farm_id: "f1", partner_client_id: null, bill_to_name: "Rivierplaas", total_cents: 90_000 }),
    doc({ partner_client_id: null, bill_to_name: "Jan", total_cents: 5_000 }),
    doc({ status: "draft", total_cents: 999_999 }), doc({ kind: "quote", total_cents: 999_999 }),
  ]);
  assert.deepEqual(rows, [
    { key: "farm:f1", name: "Rivierplaas", billedCents: 90_000, owedCents: 90_000 },
    { key: "client:c1", name: "De Hoek", billedCents: 30_000, owedCents: 10_000 },
    { key: "name:Jan", name: "Jan", billedCents: 5_000, owedCents: 5_000 },
  ]);
});

test("every open request stands in exactly one list, and in the one its turn says", () => {
  const all = WORK_STATUSES.filter((s) => s !== "closed").map((status) => ({ status, priority: "normal", updated_at: "2026-12-01", created_at: "2026-12-01" }));
  const { needs, busy, waiting } = homeWork(all);
  assert.deepEqual([...needs, ...busy, ...waiting].map((r) => r.status).sort(), all.map((r) => r.status).sort());
  for (const r of [...needs, ...busy]) assert.equal(workTurn({ status: r.status, workshop_id: "w" }, "contractor"), "yours");
  for (const r of waiting) assert.equal(workTurn({ status: r.status, workshop_id: "w" }, "contractor"), "theirs");
});

test("the most urgent request comes first, then the newest", () => {
  const r = (id: string, priority: string, updated_at: string) => ({ id, status: "requested", priority, updated_at, created_at: updated_at });
  const { needs } = homeWork([r("old", "normal", "2026-12-01"), r("new", "normal", "2026-12-20"), r("urgent", "urgent", "2026-11-01"), r("low", "low", "2026-12-30")]);
  assert.deepEqual(needs.map((x) => x.id), ["urgent", "new", "old", "low"]);
});
