// Server-only helper: imported solely from the "use server" machines/actions module,
// which keeps it off the client bundle (mirrors src/lib/fault-media.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { PHOTO_MAX_BYTES as MAX_PHOTO_BYTES } from "@/lib/limits";
import { storeHeldBytes } from "@/lib/upload/server";

/**
 * Upload a machine photo supplied as a base64 `data:` URL (from the add-vehicle form,
 * where the machine, and its storage path, only exists after insert) into the
 * private `machine-photos` bucket and record it in `attachments`.
 *
 * Goes through the upload pipeline as the person (lib/upload/server.ts, storeHeldBytes): the
 * path is reserved and the bytes judged like any upload, and the attachment is saved by
 * upload_commit. Returns the new attachment id, or null on any problem
 * (a missing photo must never block machine creation).
 */
export async function uploadMachinePhotoDataUrl(
  supabase: SupabaseClient,
  farmId: string,
  machineId: string,
  dataUrl: string | null,
  createdBy: string | null,
): Promise<string | null> {
  if (!dataUrl) return null;
  const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  const contentType = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(Buffer.from(m[2], "base64"));
  } catch {
    return null;
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) return null;

  if (!createdBy) return null;
  // Through the upload pipeline (reserved path, judged bytes), as the browser's uploads go: with
  // reserved paths enforced, a direct write with the person's session is refused (11 Dec 2026).
  const stored = await storeHeldBytes(supabase, {
    target: { kind: "machine", id: machineId, farmId, workshopId: null },
    label: "photo", mediaClass: "photo", mime: contentType, data: bytes, userId: createdBy,
  }, { attachmentKind: "photo" });
  return stored.state === "stored" ? stored.recordId : null;
}
