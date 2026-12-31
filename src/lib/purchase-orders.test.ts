import assert from "node:assert/strict";
import test from "node:test";
import { exVatCents, parseRandsToCents } from "./money";
import { expectedInvoiceCents, nextOrderNumber, orderInvoiced, orderText, typedOrderLines } from "./purchase-orders";

const typed = (rows: Record<string, string>[], more: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const row of rows) for (const name of ["line_description", "line_part_no", "line_qty", "line_unit_price"]) fd.append(name, row[name] ?? "");
  for (const [name, value] of Object.entries(more)) fd.append(name, value);
  return typedOrderLines(fd, 1500, parseRandsToCents, exVatCents);
};

test("several items in one save, and a row nobody began is not an item", () => {
  assert.deepEqual(
    typed([
      { line_description: "Oil filter", line_part_no: "RE504836", line_qty: "6", line_unit_price: "289" },
      { line_qty: "1" },
      { line_description: "Hydraulic oil", line_qty: "2,5" },
    ]),
    {
      lines: [
        { description: "Oil filter", part_no: "RE504836", qty_ordered: 6, unit_price_cents: 28900 },
        // The price is often not known yet when the order is made on the phone.
        { description: "Hydraulic oil", part_no: null, qty_ordered: 2.5, unit_price_cents: 0 },
      ],
    },
  );
  assert.deepEqual(typed([{ line_description: "Belt", line_qty: "1", line_unit_price: "115" }], { lines_incl_vat: "on" }), {
    lines: [{ description: "Belt", part_no: null, qty_ordered: 1, unit_price_cents: 10000 }],
  });
});

test("an item needs a name and how many", () => {
  assert.deepEqual(typed([{ line_part_no: "RE504836", line_qty: "1" }]), { error: "po-needDescription" });
  for (const line_unit_price of ["1,2345", "abc", "-5"]) assert.deepEqual(typed([{ line_description: "Belt", line_qty: "1", line_unit_price }]), { error: "line-price" }, line_unit_price);
  for (const line_qty of ["", "0", "-2", "x"]) assert.deepEqual(typed([{ line_description: "Belt", line_qty }]), { error: "po-needQty" }, line_qty);
  assert.deepEqual(typed(Array.from({ length: 51 }, () => ({ line_description: "Belt", line_qty: "1" }))), { error: "too-many-lines" });
});

test("a page from before several items could be typed still saves its one", () => {
  const fd = new FormData();
  for (const [name, value] of [["description", "Belt"], ["part_no", ""], ["qty_ordered", "2"], ["unit_price", "115,00"], ["price_incl_vat", "on"]]) fd.append(name, value);
  assert.deepEqual(typedOrderLines(fd, 1500, parseRandsToCents, exVatCents), {
    lines: [{ description: "Belt", part_no: null, qty_ordered: 2, unit_price_cents: 10000 }],
  });
});

const ordered = { subtotal_cents: 911400, vat_rate_bps: 1500 };
const lines = [
  { unit_price_cents: 28900, qty_ordered: 6, qty_received: 4 },
  { unit_price_cents: 184500, qty_ordered: 4, qty_received: 0 },
];

test("what a supplier has invoiced of an order, and what is left", () => {
  assert.deepEqual(orderInvoiced(ordered, lines, []), { invoicedCents: 0, leftCents: 911400, compared: true, complete: false });
  assert.deepEqual(orderInvoiced(ordered, lines, [{ amount_cents: 115600 }]), { invoicedCents: 115600, leftCents: 795800, compared: true, complete: false });
  // Their VAT can round a few cents away: that is not an invoice still to come.
  assert.equal(orderInvoiced(ordered, lines, [{ amount_cents: 911399 }]).complete, true);
  // An item without a price: nothing to compare with, so one invoice settles it.
  const unpriced = [...lines, { unit_price_cents: 0, qty_ordered: 1, qty_received: 0 }];
  assert.deepEqual(orderInvoiced(ordered, unpriced, [{ amount_cents: 500 }]), { invoicedCents: 500, leftCents: 910900, compared: false, complete: true });
});

test("the next invoice is expected for what has arrived and is not billed yet, else for what is left", () => {
  assert.equal(expectedInvoiceCents(ordered, lines, []), Math.round(4 * 28900 * 1.15));
  assert.equal(expectedInvoiceCents(ordered, lines, [{ amount_cents: 115600 }]), Math.round(795800 * 1.15));
  assert.equal(expectedInvoiceCents(ordered, lines, [{ amount_cents: 911400 }]), 0);
  // More arrived than was ordered: they are billed for what was ordered.
  assert.equal(expectedInvoiceCents({ subtotal_cents: 28900, vat_rate_bps: 0 }, [{ unit_price_cents: 28900, qty_ordered: 1, qty_received: 5 }], []), 28900);
});

test("the next order number follows the newest one's own pattern", () => {
  assert.equal(nextOrderNumber([]), "PO-0001");
  assert.equal(nextOrderNumber([null, "by phone"]), "PO-0001");
  assert.equal(nextOrderNumber(["PO 214", "PO 213"]), "PO 215");
  assert.equal(nextOrderNumber(["PO 214", "PO 220", "JOB-9"]), "PO 221");
  assert.equal(nextOrderNumber(["PO-0099"]), "PO-0100");
});

test("the order written out for the supplier says prices only where one was agreed, and a total only when all have one", () => {
  const items = [
    { description: "Oil filter", part_no: "RE504836", qty_ordered: 6, unit_price_cents: 28900 },
    { description: "Hydraulic oil 20 L", part_no: null, qty_ordered: 2.5, unit_price_cents: 0 },
  ];
  const order = { reference: "PO 214", expected_date: "2026-12-27", subtotal_cents: 173400 };
  const from = { name: "Agri Trek", phone: "022 487 1100" };
  const some = orderText(order, items, { contact_person: "Elna", account_number: "AT-77" }, from, "en");
  assert.match(some, /^Hi Elna,/);
  assert.match(some, /1\. 6 x Oil filter \(RE504836\), R289,00 each/);
  assert.match(some, /2\. 2,5 x Hydraulic oil 20 L\n/);
  assert.match(some, /PO 214/);
  assert.match(some, /AT-77/);
  assert.match(some, /Agri Trek\n022 487 1100$/);
  assert.doesNotMatch(some, /R1.734,00|[{}]/);
  const all = orderText(order, [items[0]], null, from, "af");
  assert.match(all, /R1.734,00/);
  assert.doesNotMatch(all, /[{}]|po\.message/);
});
