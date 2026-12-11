// Server-only helper: imported solely from the "use server" checklists actions module,
// which keeps it off the client bundle (mirrors src/lib/machine-photo.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { soft } from "@/lib/supabase/must";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { captureError } from "@/lib/observability";
import { PHOTO_MAX_BYTES as MAX_PHOTO_BYTES } from "@/lib/limits";
import { storeHeldBytes } from "@/lib/upload/server";

/**
 * Upload a checklist photo-field image supplied as a base64 `data:` URL (ferried
 * through the fill server action, since the instance, and its storage path, only
 * exists after insert) into the private `checklist-photos` bucket and record it in
 * `attachments` (parent_type=checklist_instance).
 *
 * Runs on the RLS-bound server client, writing under `{farm_id}/{instance_id}/…` so the
 * farm-scoped storage RLS (0291) governs reads. Returns the new attachment id, or null
 * on any problem (a bad photo must never block saving the checklist).
 */
export async function uploadChecklistPhotoDataUrl(
  supabase: SupabaseClient,
  farmId: string,
  instanceId: string,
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
    target: { kind: "checklist_instance", id: instanceId, farmId, workshopId: null },
    label: "photo", mediaClass: "photo", mime: contentType, data: bytes, userId: createdBy,
  }, { attachmentKind: "photo" });
  // Best effort, as documented above, but heard of: a lost photo is otherwise invisible.
  if (stored.state !== "stored") {
    captureError(new Error(`checklist photo refused: ${stored.code}`), { where: "checklist-media:upload", farmId });
    return null;
  }
  return stored.recordId;
}

/** Batch-sign checklist photo storage paths → short-lived signed URLs. */
export async function signChecklistPhotos(
  supabase: SupabaseClient,
  paths: (string | null)[],
): Promise<(string | null)[]> {
  const { urls, error } = await signedUrlsByPath(supabase, "checklist-photos", paths, 3600);
  // soft: a photo that will not sign shows as missing; the answers beside it still stand.
  if (error) soft({ data: null, error }, "checklist-media:sign");
  return paths.map((p) => (p && urls.get(p)) || null);
}
