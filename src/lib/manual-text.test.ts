import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { asReadOutput, mostlyText, readPdfText, TEXT_PAGE_MIN_CHARS } from "./manual-text";
import { pagesForIndex } from "./manuals";

const words = (n: number) => "Change the engine oil every 250 hours. ".repeat(n);

test("a text PDF is read page by page, here, for free", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of ["Engine oil: 15W-40, 12.5 litres. Change every 250 hours.", "Hydraulic filter: part 87654321. Torque 45 Nm."]) {
    doc.addPage([400, 300]).drawText(line, { x: 20, y: 250, size: 9, font });
  }
  const read = await readPdfText(new Uint8Array(await doc.save()));
  assert.ok(read, "opened");
  assert.equal(read.total, 2);
  assert.match(read.pages[0].text, /250 hours/);
  assert.match(read.pages[1].text, /87654321/);
  assert.ok(mostlyText(read));
  const indexed = pagesForIndex(asReadOutput(read));
  assert.ok(indexed.ok && indexed.pages.length === 2 && indexed.pages[1].page === 2);
});

test("a scan (pages with no text) goes to the AI reader, even with a typed cover", () => {
  const cover = { page: 1, text: words(3) };
  const blank = (page: number) => ({ page, text: "" });
  assert.equal(mostlyText({ total: 6, pages: [cover, blank(2), blank(3), blank(4), blank(5), blank(6)] }), false);
  assert.equal(mostlyText({ total: 2, pages: [cover, { page: 2, text: "x".repeat(TEXT_PAGE_MIN_CHARS) }] }), true);
  assert.equal(mostlyText({ total: 0, pages: [] }), false);
});

test("a file that is not a PDF is not read as one", async () => {
  assert.equal(await readPdfText(new TextEncoder().encode("not a pdf at all")), null);
});
