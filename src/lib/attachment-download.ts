import "server-only";

import { getProfile } from "@/lib/auth";
import { isUuid } from "@/lib/ids";
import { captureError } from "@/lib/observability";
import { createClient } from "@/lib/supabase/server";

/**
 * One stored paper as a download: a finance document, a vehicle's manual.
 *
 * Both reads go through the caller's own client: the `attachments` row through its policies, the file through its bucket's.
 * So only somebody who may see the paper gets it; anybody else gets a 404 that says nothing about whether it exists.
 */
export async function attachmentDownload(
  id: string,
  what: { parents: string[]; kind?: string; bucket: string; where: string; name: string },
): Promise<Response> {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  if (!isUuid(id)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  let query = supabase.from("attachments").select("storage_path").eq("id", id).in("parent_type", what.parents).is("deleted_at", null);
  if (what.kind) query = query.eq("kind", what.kind);
  const { data, error } = await query.maybeSingle();
  if (error) {
    captureError(error, { where: `${what.where}:row` });
    return new Response("Could not read the document", { status: 500 });
  }
  const path = (data as { storage_path: string | null } | null)?.storage_path;
  if (!path) return new Response("Not found", { status: 404 });

  const file = await supabase.storage.from(what.bucket).download(path);
  if (file.error || !file.data) {
    captureError(file.error ?? new Error("stored document missing"), { where: `${what.where}:file` });
    return new Response("Not found", { status: 404 });
  }
  return new Response(file.data, {
    headers: {
      "Content-Type": file.data.type || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${what.name}-${id.slice(0, 8)}.${path.split(".").pop() ?? "bin"}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
