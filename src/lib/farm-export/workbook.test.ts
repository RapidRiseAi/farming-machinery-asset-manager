import assert from "node:assert/strict";
import test from "node:test";

import { workbookRows } from "@/lib/sheet-file";
import { buildXlsx, type XlsxCell, type XlsxSheet } from "@/lib/xlsx";

import { SHEET_ROWS, columnTitle, contentsWorkbook, inReadingOrder, recordWorkbooks, recordsSheet } from "./workbook";

const TRACTOR = "a4000000-0000-4000-9000-000000000001";
const PIETER = "a4000000-0000-4000-9000-000000000002";
const GONE = "a4000000-0000-4000-9000-000000000003";
const names = new Map([[TRACTOR, "JD 6155M"], [PIETER, "Pieter Botha"]]);

const words = (sheet: XlsxSheet) => sheet.rows[0].map((c) => (c && c.kind === "text" ? c.value : c));
const column = (sheet: XlsxSheet, title: string): XlsxCell[] => sheet.rows.slice(1).map((r) => r[words(sheet).indexOf(title)]);

test("a heading says what stands under it, and in what it is counted", () => {
  assert.equal(columnTitle("machine_id"), "Vehicle");
  assert.equal(columnTitle("created_at"), "Created");
  assert.equal(columnTitle("price_per_l_cents"), "Price per litre (R)");
  assert.equal(columnTitle("total_ex_vat_cents"), "Total without VAT (R)");
  assert.equal(columnTitle("vat_rate_bps"), "VAT rate (%)");
  assert.equal(columnTitle("tread_mm"), "Tread (mm)");
  assert.equal(columnTitle("id"), "Id");
});

test("a record is written for the person who reads it: names, rand, days and times, plain words", () => {
  const sheet = recordsSheet("fuel_issues", [
    { id: GONE, farm_id: "x", machine_id: TRACTOR, by_user: PIETER, date: "2026-12-29", created_at: "2026-12-29T22:30:00Z", litres: 84.5, price_per_l_cents: 2145, vat_rate_bps: 1500, activity: "land_preparation", eligible: true, note: "in_progress", deleted_at: null, client_uuid: "k" },
    { id: TRACTOR, farm_id: "x", machine_id: GONE, by_user: null, date: null, created_at: null, litres: null, price_per_l_cents: null, vat_rate_bps: null, activity: null, eligible: false, note: null, deleted_at: null, client_uuid: "l" },
  ], names);
  assert.equal(sheet.name, "Drawn");
  assert.deepEqual(column(sheet, "Vehicle"), [{ kind: "text", value: "JD 6155M" }, { kind: "text", value: GONE }], "an id without a name stays, so that nothing is lost");
  assert.deepEqual(column(sheet, "By"), [{ kind: "text", value: "Pieter Botha" }, null]);
  assert.deepEqual(column(sheet, "Date")[0], { kind: "date", value: "2026-12-29" });
  assert.deepEqual(column(sheet, "Created")[0], { kind: "moment", value: "2026-12-29T22:30:00Z" });
  assert.deepEqual(column(sheet, "Price per litre (R)")[0], { kind: "number", value: 21.45, money: true });
  assert.deepEqual(column(sheet, "VAT rate (%)")[0], { kind: "number", value: 15 });
  assert.deepEqual(column(sheet, "Activity")[0], { kind: "text", value: "Land preparation" });
  assert.deepEqual(column(sheet, "Eligible").map((c) => c && c.value), ["Yes", "No"]);
  assert.deepEqual(column(sheet, "Note")[0], { kind: "text", value: "in_progress" }, "what somebody typed is left as it is");
  // Only the app needs these, and a column with nothing in it says nothing.
  assert.ok(!words(sheet).some((w) => /farm|client|deleted/i.test(String(w))));
  assert.equal(words(sheet).at(-1), "Id");
});

test("the newest record stands first, lists go by name, and lines stand under what they belong to", () => {
  const ids = (table: string, rows: Record<string, unknown>[]) => inReadingOrder(table, rows, names).map((r) => r.id);
  assert.deepEqual(ids("cost_entries", [{ id: 1, occurred_on: "2026-01-05" }, { id: 2, occurred_on: "2026-12-05" }, { id: 3, occurred_on: "2026-06-05" }]), [2, 3, 1]);
  assert.deepEqual(ids("job_cards", [
    { id: 1, date_in: "2026-01-05", created_at: "2026-01-05T08:00:00Z" }, { id: 2, date_in: null, created_at: "2026-03-01T08:00:00Z" }, { id: 3, date_in: "2026-02-05", created_at: "2026-02-05T08:00:00Z" },
  ]), [2, 3, 1], "a job that was not taken in yet stands under the day it was made");
  assert.deepEqual(ids("machines", [{ id: 1, name: "Truck 10", current_reading_date: "2026-12-01" }, { id: 2, name: "bakkie", current_reading_date: "2026-01-01" }, { id: 3, name: "Truck 9", current_reading_date: null }]), [2, 3, 1]);
  assert.deepEqual(ids("service_plan_lines", [{ id: 1, machine_id: GONE, task: "Oil" }, { id: 2, machine_id: TRACTOR, task: "Tyres" }, { id: 3, machine_id: TRACTOR, task: "Air filter" }]), [1, 3, 2]);
  assert.deepEqual(ids("checklist_instance_values", [{ id: 1, instance_id: "b", sort_order: 10 }, { id: 2, instance_id: "a", sort_order: 1 }, { id: 3, instance_id: "b", sort_order: 9 }]), [2, 3, 1]);
});

test("two columns that would have one heading keep their whole names", () => {
  const sheet = recordsSheet("work_requests", [{ accepted_at: "2026-12-01T08:00:00Z", accepted_by: PIETER, accepted: true }], names);
  assert.equal(new Set(words(sheet)).size, 3);
});

test("the workbooks open again with what was put in them", async () => {
  const files = recordWorkbooks(new Map([
    ["machines", [{ id: TRACTOR, name: "JD 6155M", year: 2019 }]],
    ["fuel_issues", [{ id: GONE, machine_id: TRACTOR, litres: 84.5, created_at: "2026-12-29T22:30:00Z" }]],
    ["budgets", []],
  ]), 1, names);
  assert.deepEqual(files.map((f) => f.name), ["excel/Vehicles.xlsx", "excel/Fuel.xlsx"]);
  assert.deepEqual(await workbookRows(files[0].bytes), [["Name", "Year", "Id"], ["JD 6155M", "2019", TRACTOR]]);
  const [head, row] = await workbookRows(files[1].bytes) as string[][];
  assert.deepEqual(head, ["Vehicle", "Litres", "Created", "Id"]);
  assert.equal(row[0], "JD 6155M");
  assert.match(row[2], /^2026-12-30/, "half past ten at night in London is the next day here");
});

test("more rows than a sheet should hold go on in a workbook of their own, and a later part says so", () => {
  const rows = Array.from({ length: SHEET_ROWS + 2 }, (_, i) => ({ id: String(i), litres: 1 }));
  assert.deepEqual(recordWorkbooks(new Map([["fuel_issues", rows]]), 2, names).map((f) => f.name), ["excel/Fuel (part 2).xlsx", "excel/Drawn 2 (part 2).xlsx"]);
});

test("a pasted note with a character that Excel refuses does not spoil the workbook", async () => {
  const bytes = buildXlsx([recordsSheet("faults", [{ description: `Oil${String.fromCharCode(12)} leak <front>`, id: "1" }], names)], { pack: true });
  assert.deepEqual((await workbookRows(new Uint8Array(bytes)))[1][0], "Oil leak <front>");
});

test("what is in it, for somebody who opens the list in Excel", async () => {
  const bytes = contentsWorkbook({
    tables: [{ name: "fuel_issues", rows: 12, status: "ok" }, { name: "budgets", rows: 0, status: "unavailable" }, { name: "tyres", rows: 0, status: "ok" }],
    files: [{ archive_path: "files/photo.jpg", size: 1_234_567, part: 2 }],
    missing: [{ bucket: "manual-files", reason: "not_found" }],
    omitted: ["Staff chat"],
  });
  assert.deepEqual(await workbookRows(new Uint8Array(bytes)), [
    ["Workbook", "Sheet", "Records", "Note"],
    ["Costs", "Budgets", "0", "Not for you to read"],
    ["Fuel", "Drawn", "12"],
  ]);
});
