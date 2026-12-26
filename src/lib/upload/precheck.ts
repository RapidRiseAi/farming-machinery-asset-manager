// Judge a photo on the phone, the way the server will, BEFORE anything is saved with it.
//
// A fault was saved and its photo refused afterwards (25 Dec 2026): the person read an error,
// believed nothing was saved, and the report sat there without its picture. The bytes are the
// same on both sides and so is the judgement (sniff.ts runs in the browser too), so a photo
// the server would refuse is now caught here, with the server's own reason, while the form is
// still open and nothing has been sent. The whole file is read (at most 20 MB), so a frame
// header far into a phone's original is found here as it is on the server.

import { inspect, type SniffFailure } from "./sniff";
import type { UploadCode } from "./protocol";
import type { MediaClass } from "@/lib/limits";

/** The code the browser shows a sentence for, per refusal (the server's refusalFromFailure). */
export const PRECHECK_CODES: Record<SniffFailure, UploadCode> = {
  empty: "upload-empty",
  too_large: "upload-too-large",
  wrong_type: "upload-wrong-type",
  malformed: "upload-malformed",
  too_many_pixels: "upload-too-many-pixels",
  too_long: "upload-too-long",
  unsupported_codec: "upload-unsupported-codec",
  video_not_supported: "upload-video-not-supported",
};

/** Null when the file would be accepted; otherwise the refusal it would get. */
export async function precheckUpload(file: Blob, mediaClass: MediaClass): Promise<UploadCode | null> {
  if (file.size === 0) return "upload-empty";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const judged = inspect(bytes, bytes, bytes.length, mediaClass);
  return judged.ok ? null : PRECHECK_CODES[judged.reason];
}
