import assert from "node:assert/strict";
import test from "node:test";
import { workbookRows } from "./sheet-file";
import { buildXlsx, gridSheet } from "./xlsx";

const xml = (grid: (string | number)[][]) => buildXlsx([gridSheet("Sheet", grid)]).toString("utf8");

test("a grid becomes a sheet: headings bold, amounts numbers, days dates, look-alikes left as words", () => {
  const s = xml([["Date", "Reference", "Charged (R)"], ["2026-12-29", "0004", "2462.50"], [], ["Summary", "Amount (R)"], ["Bills", 3]]);
  assert.match(s, /<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Date/);
  assert.match(s, /<c r="A2" s="3"><v>46385<\/v>/);
  assert.match(s, /<c r="B2" s="0" t="inlineStr"><is><t xml:space="preserve">0004/);
  assert.match(s, /<c r="C2" s="2"><v>2462.5<\/v>/);
  assert.match(s, /<c r="A4" s="1"/);
  assert.match(s, /<c r="B5" s="0"><v>3<\/v>/);
});

test("columns are wide enough for what is in them, and a note does not stretch its column", () => {
  const s = xml([["DRAFT, laid out as the SARS diesel logbook, have your accountant check it before you claim"], ["Date", "Machine", "Litres"], ["2026-12-29", "Isuzu FTR 850 (cooler truck)", "1234567.5"]]);
  const widths = [...s.matchAll(/<col min="\d+" max="\d+" width="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.equal(widths.length, 3);
  assert.ok(widths[0] < 15, `the note's column is ${widths[0]}`);
  assert.ok(widths[1] >= 28);
});

test("and it reads back as it was", async () => {
  const grid = [["Date", "Reference", "Charged (R)"], ["2026-12-29", "0004", "2462.50"]];
  assert.deepEqual(await workbookRows(new Uint8Array(buildXlsx([gridSheet("a", grid)]))), [grid[0], ["2026-12-29", "0004", "2462.5"]]);
});
