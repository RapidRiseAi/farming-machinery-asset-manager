import assert from "node:assert/strict";
import test from "node:test";
import { PRECHECK_CODES, precheckUpload } from "./precheck";
import { refusalFromFailure } from "./server";
import { executable, jpeg, jpegLongMetadata } from "./media-fixtures";
import type { SniffFailure } from "./sniff";

const blob = (b: Uint8Array, type = "image/jpeg") => new Blob([new Uint8Array(b)], { type });

test("the phone judges a photo as the server will, before anything is saved", async () => {
  assert.equal(await precheckUpload(blob(jpeg(4000, 3000)), "photo"), null);
  // The founder's case: a whole original whose frame header lies 2 MB in is accepted.
  assert.equal(await precheckUpload(blob(jpegLongMetadata(4032, 3024, 32)), "photo"), null);
  // Really damaged, not a photo, empty: refused with the server's own code.
  assert.equal(await precheckUpload(blob(jpegLongMetadata(4032, 3024, 32, 1_500_000)), "photo"), "upload-malformed");
  assert.equal(await precheckUpload(blob(executable(), "image/jpeg"), "photo"), "upload-wrong-type");
  assert.equal(await precheckUpload(blob(new Uint8Array(0)), "photo"), "upload-empty");
  assert.equal(await precheckUpload(blob(jpeg(30000, 30000)), "photo"), "upload-too-many-pixels");
});

test("every refusal the phone gives is the one the server gives", () => {
  for (const [reason, code] of Object.entries(PRECHECK_CODES) as Array<[SniffFailure, string]>) {
    assert.equal(refusalFromFailure(reason).code, code, reason);
  }
});
