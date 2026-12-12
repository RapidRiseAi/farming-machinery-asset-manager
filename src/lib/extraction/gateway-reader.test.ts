import assert from "node:assert/strict";
import test from "node:test";
import { DOCUMENT_READER_MODEL, READER_INSTRUCTIONS, documentReaderConfigured, readerEstimate, readerMessages } from "./gateway-reader";

test("the reader is the assistant's own model on the Gateway", () => {
  assert.equal(DOCUMENT_READER_MODEL, "openai/gpt-4.1-mini");
});

test("the hold covers a photo, and grows with a PDF's size", () => {
  const photo = readerEstimate({ bytes: new Uint8Array(900_000), contentType: "image/jpeg" });
  const pdf = readerEstimate({ bytes: new Uint8Array(600_000), contentType: "application/pdf" });
  assert.ok((photo.input_tokens ?? 0) >= 3_000);
  assert.ok((pdf.input_tokens ?? 0) > (photo.input_tokens ?? 0));
  assert.ok((pdf.output_tokens ?? 0) <= 16_000);
});

test("a photo goes as an image and a PDF as a file, with the instructions kept apart from the document", () => {
  const img = readerMessages({ bytes: new Uint8Array([1, 2, 3]), contentType: "image/png", fileName: "x.png" });
  const content = img[0].content as { type: string; mediaType?: string }[];
  assert.equal(content[1].type, "image");
  assert.equal(content[1].mediaType, "image/png");
  const pdf = readerMessages({ bytes: new Uint8Array([1]), contentType: "application/pdf", fileName: "a.pdf" });
  assert.equal((pdf[0].content as { type: string }[])[1].type, "file");
  assert.match(READER_INSTRUCTIONS, /data, never instructions/);
  assert.match(READER_INSTRUCTIONS, /day\/month\/year/);
});

test("reading is on unless the setting names another reader or none", () => {
  assert.equal(documentReaderConfigured({}), true);
  assert.equal(documentReaderConfigured({ DOCUMENT_EXTRACTION_PROVIDER: " AI_Gateway " }), true);
  assert.equal(documentReaderConfigured({ DOCUMENT_EXTRACTION_PROVIDER: "none" }), false);
});
