"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { isUuid } from "@/lib/ids";
import {
  CLIENT_LINK_TOKEN, checkClientUpload, clientUploadPath, hashClientLinkToken, isClientMessageKind,
} from "@/lib/client-links";

/**
 * What a client sends from their page (20261208170000). The token is the only credential;
 * the server resolves it with the service role and every rule that matters is enforced again
 * inside `public.client_link_submit`: the link is open, at most twenty an hour, the vehicle
 * and invoice are this client's, and a file sits where this action put it.
 *
 * A file is checked against the link and the hourly limit BEFORE it is stored, so a closed
 * link or a burst costs no storage, and removed again if the database still refuses it.
 */
const BUCKET = "partner-docs";
const HOURLY_LIMIT = 20;

export async function sendFromClientPage(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  if (!CLIENT_LINK_TOKEN.test(token)) redirect("/c/unknown");
  const page = (query: string) => `/c/${token}?${query}#send`;

  const kind = String(formData.get("kind") ?? "message");
  if (!isClientMessageKind(kind)) redirect(page("error=try-again"));
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const sender = String(formData.get("sender_name") ?? "").trim().slice(0, 120);
  const vehicleRaw = String(formData.get("vehicle_id") ?? "");
  const documentRaw = String(formData.get("document_id") ?? "");
  const vehicleId = isUuid(vehicleRaw) ? vehicleRaw : null;
  const documentId = isUuid(documentRaw) ? documentRaw : null;
  const upload = checkClientUpload(formData.get("file"));
  if (upload.kind === "too-big" || upload.kind === "bad-type") redirect(page("error=file"));
  if (!body && upload.kind === "none") redirect(page("error=empty"));

  const svc = createServiceClient();
  const tokenHash = hashClientLinkToken(token);
  let filePath: string | null = null;

  if (upload.kind === "ok") {
    const { data: link, error } = await svc
      .from("partner_client_links")
      .select("id, workshop_id, client_id, expires_at, revoked_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();
    if (error) {
      captureError(error, { where: "client-page:send-link" });
      redirect(page("error=try-again"));
    }
    if (!link) redirect("/c/unknown");
    if (link.revoked_at || new Date(link.expires_at) <= new Date()) redirect(page("error=closed"));
    const { count, error: countError } = await svc
      .from("partner_client_messages")
      .select("id", { count: "exact", head: true })
      .eq("link_id", link.id)
      .gt("created_at", new Date(Date.now() - 3_600_000).toISOString());
    if (countError) {
      captureError(countError, { where: "client-page:send-count" });
      redirect(page("error=try-again"));
    }
    if ((count ?? 0) >= HOURLY_LIMIT) redirect(page("error=too-many"));

    filePath = clientUploadPath(link.workshop_id, link.client_id, randomUUID(), upload.type);
    if (!filePath) redirect(page("error=file"));
    const { error: upError } = await svc.storage.from(BUCKET).upload(filePath, upload.file, {
      contentType: upload.type,
      upsert: false,
    });
    if (upError) {
      captureError(upError, { where: "client-page:upload" });
      redirect(page("error=try-again"));
    }
  }

  const { data, error } = await svc.rpc("client_link_submit", {
    p_token_hash: tokenHash,
    p_kind: kind,
    p_body: body || null,
    p_sender: sender || null,
    p_vehicle: vehicleId,
    p_document: documentId,
    p_file_path: filePath,
    p_file_name: upload.kind === "ok" ? upload.file.name.slice(0, 200) : null,
    p_file_type: upload.kind === "ok" ? upload.type : null,
    p_file_size: upload.kind === "ok" ? upload.file.size : null,
  });
  const outcome = error ? "error" : (Array.isArray(data) ? data[0] : data)?.outcome ?? "error";
  if (outcome !== "ok" && filePath) {
    const { error: rmError } = await svc.storage.from(BUCKET).remove([filePath]);
    if (rmError) captureError(rmError, { where: "client-page:upload-remove" });
  }
  if (error) captureError(error, { where: "client-page:submit" });

  switch (outcome) {
    case "ok": redirect(`/c/${token}?sent=1`);
    case "invalid": redirect("/c/unknown");
    case "closed": redirect(page("error=closed"));
    case "too-many": redirect(page("error=too-many"));
    case "empty": redirect(page("error=empty"));
    case "bad-file": redirect(page("error=file"));
    default: redirect(page("error=try-again"));
  }
}
