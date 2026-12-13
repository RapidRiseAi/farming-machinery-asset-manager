import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { quotePdf } from "./pdf";
import { quotePreset } from "./presets";
import { calculateQuote } from "./model";
import { totals } from "./presentation";

test("the quote can render a full customer PDF in both languages", async () => {
  for (const lang of ["af", "en"] as const) {
    const q = quotePreset("fleetPreset", lang);
    q.customer = "Example test";
    q.taxMode = "exclusive";
    q.discountPercent = 10;
    q.discountMonths = 2;
    q.extras = [
      {
        id: "x",
        label: "Transport",
        frequency: "once",
        quantity: 3,
        unitCents: 10_000,
      },
    ];
    const result = calculateQuote(q);
    const summary = totals(q, result, lang);
    assert.equal(summary.at(-1)?.[1], result.introductory.grossCents + 34_500);
    const pdf = await PDFDocument.load(await quotePdf(q, lang, "2026-12-13"));
    assert.ok(pdf.getPageCount() >= 2);
  }
});
