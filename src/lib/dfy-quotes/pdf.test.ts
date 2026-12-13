import assert from "node:assert/strict";
import test from "node:test";
import {
  PDFDocument,
  PDFArray,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";
import { startCall } from "./call";
import { quotePdf } from "./pdf";
import { quotePreset } from "./presets";
import { calculateQuote } from "./model";
import { totals } from "./presentation";

test("the quote can render a full customer PDF in both languages", async () => {
  for (const lang of ["af", "en"] as const) {
    const q = quotePreset("fleetPreset", lang);
    q.customer = "Example test";
    q.taxMode = "inclusive";
    q.discountPercent = 10;
    q.discountMonths = 2;
    q.setupKm = 60;
    const result = calculateQuote(q);
    const summary = totals(q, result, lang);
    assert.equal(summary.at(-1)?.[1], result.introductory.grossCents + 30_000);
    const pdf = await PDFDocument.load(await quotePdf(q, lang, "2026-12-13"));
    assert.ok(pdf.getPageCount() >= 2);
  }
});

test("custom scope and pricing are in the PDF but private notes are absent", async () => {
  const q = startCall("small", "en");
  q.customer = "Green Valley";
  q.call!.notes = "NeverPublishThis";
  q.monthlyKm = 40;
  q.lines.push({
    ...q.lines[0],
    id: "extra",
    service: "custom",
    basis: "manual",
    quantity: 2,
    title: "Index records",
    scope: "Include two folders",
    frequency: "once",
    minutes: 30,
    pricing: { mode: "hour", cents: 40000 },
  });
  const pdf = await PDFDocument.load(await quotePdf(q, "en", "2026-12-13"));
  assert.equal(pdf.getPageCount(), 1);
  const content = pdf.getPage(0).node.Contents();
  assert.ok(content instanceof PDFArray);
  const stream = content.lookup(0, PDFRawStream);
  const ops = Buffer.from(decodePDFRawStream(stream).decode()).toString(
    "latin1",
  );
  const strings = Array.from(ops.matchAll(/<([a-f0-9]+)> Tj/gi), (m) =>
    Buffer.from(m[1], "hex").toString("latin1"),
  );
  for (const expected of [
    "Green Valley",
    "Index records",
    "Include two folders",
    "R400,00",
    "R483,33",
    "R883,33",
    "40 km × R5/km",
  ])
    assert.ok(strings.includes(expected), expected);
  assert.ok(!strings.join("").includes("NeverPublishThis"));
});

test("long custom descriptions and text without spaces paginate safely", async () => {
  const q = startCall("small", "af");
  q.customer = "W".repeat(160);
  q.reference = "B".repeat(80);
  q.contact = "A".repeat(200);
  q.requirements = "onderhoud".repeat(400);
  q.exclusions = "C".repeat(4000);
  q.lines[0].title = "W".repeat(160);
  q.lines[0].scope = "Werk\n".repeat(280);
  const pdf = await PDFDocument.load(await quotePdf(q, "af", "2026-12-13"));
  assert.ok(pdf.getPageCount() > 5);
});

test("customer PDF shows named offer, end of promotion and total savings", async () => {
  const q = startCall("small", "en");
  q.customer = "Sample";
  q.promotionName = "Launch offer";
  q.discountPercent = 10;
  q.discountMonths = 3;
  q.monthlyKm = 40;
  q.lines.push({
    ...q.lines[0],
    id: "one",
    service: "custom",
    title: "Scan documents",
    basis: "manual",
    quantity: 1,
    frequency: "once",
    minutes: 48,
  });
  q.setupDiscountPercent = 100;
  const pdf = await PDFDocument.load(await quotePdf(q, "en", "2026-12-13"));
  const content = pdf.getPage(0).node.Contents();
  assert.ok(content instanceof PDFArray);
  const ops = Buffer.from(
    decodePDFRawStream(content.lookup(0, PDFRawStream)).decode(),
  ).toString("latin1");
  const text = Array.from(ops.matchAll(/<([a-f0-9]+)> Tj/gi), (m) =>
    Buffer.from(m[1], "hex").toString("latin1"),
  ).join(" ");
  for (const expected of [
    "Launch offer",
    "Months 1 to 3",
    "From month 4",
    "R455,00",
    "R483,33",
    "-R400,00",
    "R484,99",
  ])
    assert.ok(text.includes(expected), expected);
});
