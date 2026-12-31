"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getFarmPlan, requireFarmRole, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { errorCode } from "@/lib/action-errors";
import { runOnce } from "@/lib/request-claim";
import { isUuid } from "@/lib/ids";
import { PDF_MAX_BYTES, PHOTO_MAX_BYTES } from "@/lib/limits";
import { configuredManualReader, pagesForIndex, runManualRead, type IndexPage, type ManualReadRefusal } from "@/lib/manuals";
import { asReadOutput, mostlyText, readPdfText } from "@/lib/manual-text";
import { gatewayManualReader, MANUAL_AI_MAX_PAGES, MANUAL_AI_READER_NAME } from "@/lib/manual-reader";
import { planAllows } from "@/lib/entitlements";
import { holdBudget, settleHold } from "@/lib/ai-usage/ledger";
import { sniffContainer } from "@/lib/upload/sniff";
import { withTab } from "@/components/ui/tabs-url";

/**
 * Making an asset's manual searchable (task B5, 20261121120000). Owners and managers; Complete with
 * the manual_questions flag. A text PDF is read on our server, free (17 Dec 2026, manual-text.ts); a
 * scanned one, or a photo, by the AI reader inside a hold on the owner's spending limit (its first
 * MANUAL_AI_MAX_PAGES pages). Then the server stores the text (public.manual_index_put). The file is
 * read from where it already is; nothing is copied, so nothing is stored or charged twice.
 */
async function gate(form: FormData) {
  const profile = await requireProfile();
  const machineId = String(form.get("machine_id") ?? "");
  if (!isUuid(machineId)) redirect("/machines?error=not-found");
  const back = `/machines/${machineId}`;
  const supabase = await createClient();
  // The vehicle's own farm, not the one being used: with two farms its manuals were "not a manual of this vehicle".
  const { data, error } = await supabase.from("machines").select("farm_id").eq("id", machineId).is("deleted_at", null).maybeSingle();
  if (error) redirect(withTab(`${back}?error=${errorCode(error, "manuals:machine")}`, "papers"));
  const farmId = (data as { farm_id: string } | null)?.farm_id;
  if (!farmId) redirect("/machines?error=not-found");
  await requireFarmRole(farmId, ["owner", "manager", "rr_admin"], withTab(`${back}?error=forbidden`, "papers"), profile);
  return { profile, farmId, machineId, back, supabase };
}

const REFUSALS: Record<ManualReadRefusal, string> = {
  plan: "manual-questions-off",
  spend_refused: "import-extraction-spend",
  provider_failed: "import-extraction-failed",
};

export async function indexManual(form: FormData) {
  return runOnce(form, "manuals:index", async () => {
    const { profile, farmId, machineId, back, supabase } = await gate(form);
    const attachmentId = String(form.get("attachment_id") ?? "");
    const title = String(form.get("title") ?? "").trim();
    if (!isUuid(attachmentId) || !title) redirect(withTab(`${back}?error=manual-invalid`, "papers"));
    const { data: available } = await supabase.rpc("manual_questions_available", { p_farm: farmId });
    if (available !== true) redirect(withTab(`${back}?error=manual-questions-off`, "papers"));

    // The person's own session must see the document (its policies decide), and it must be this
    // asset's document.
    const { data: doc, error: docError } = await supabase.from("attachments")
      .select("id, farm_id, parent_type, parent_id, kind, storage_path")
      .eq("id", attachmentId).is("deleted_at", null).maybeSingle();
    if (docError) redirect(withTab(`${back}?error=${errorCode(docError, "manuals:document")}`, "papers"));
    const row = doc as { farm_id: string; parent_type: string; parent_id: string; kind: string; storage_path: string | null } | null;
    if (!row || row.farm_id !== farmId || row.parent_type !== "machine" || row.parent_id !== machineId || row.kind !== "doc" || !row.storage_path) {
      redirect(withTab(`${back}?error=manual-not-a-manual`, "papers"));
    }

    const service = createServiceClient();
    const { data: blob, error: fileError } = await service.storage.from("machine-docs").download(row.storage_path);
    if (fileError || !blob) redirect(withTab(`${back}?error=import-extraction-failed`, "papers"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const type = sniffContainer(bytes.subarray(0, 64));
    if (!type || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(type)) redirect(withTab(`${back}?error=manual-not-a-manual`, "papers"));
    if (bytes.length > (type === "application/pdf" ? PDF_MAX_BYTES : PHOTO_MAX_BYTES)) redirect(withTab(`${back}?error=upload-too-large`, "papers"));

    const plan = await getFarmPlan(farmId);
    if (!plan || !planAllows(plan, "voice_ai")) redirect(withTab(`${back}?error=manual-questions-off`, "papers"));

    // A text PDF's words are in the file: read here, free, no hold.
    let pages: IndexPage[] | null = null;
    let provider = "pdf_text";
    let partial = false;
    if (type === "application/pdf") {
      const read = await readPdfText(bytes);
      if (read && mostlyText(read)) {
        const indexed = pagesForIndex(asReadOutput(read));
        if (indexed.ok) pages = indexed.pages;
      }
    }
    // A scan or a photo: the AI reader, inside the owner's spending limit.
    if (!pages) {
      const reader = configuredManualReader(process.env, {
        [MANUAL_AI_READER_NAME]: () => gatewayManualReader({ farmId, userId: profile.id }),
      });
      if (!reader) redirect(withTab(`${back}?error=manual-scanned-off`, "papers"));
      const result = await runManualRead({
        reader,
        input: { bytes, contentType: type },
        plan,
        hold: (units, model) => holdBudget({ farmId, userId: profile.id, feature: "ai_answer", model, units }),
        settle: settleHold,
      });
      if (!result.ok) redirect(withTab(`${back}?error=${REFUSALS[result.reason]}`, "papers"));
      pages = result.pages;
      provider = reader.name;
      partial = type === "application/pdf" && pages.length >= MANUAL_AI_MAX_PAGES;
    }
    const { error } = await service.rpc("manual_index_put", {
      p_attachment: attachmentId,
      p_title: title.slice(0, 80),
      p_provider: provider,
      p_pages: pages,
      p_by: profile.id,
    });
    if (error) redirect(withTab(`${back}?error=${errorCode(error, "manuals:index")}`, "papers"));
    revalidatePath(back);
    return withTab(`${back}?manual=${partial ? "indexed-part" : "indexed"}`, "papers");
  }, { whileRunning: "/machines?error=still-saving" });
}

/** The manual itself, taken off the vehicle; what the assistant read from it goes with it (attachments_manual_index). */
export async function deleteManual(form: FormData) {
  const { back, supabase, farmId, machineId, profile } = await gate(form);
  const attachmentId = String(form.get("attachment_id") ?? "");
  if (!isUuid(attachmentId)) redirect(withTab(`${back}?error=manual-invalid`, "papers"));
  // Not asked back: the select policy hides the row the moment it is soft-deleted.
  const { error } = await supabase.from("attachments")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", attachmentId).eq("farm_id", farmId).eq("parent_type", "machine").eq("parent_id", machineId).eq("kind", "doc");
  if (error) redirect(withTab(`${back}?error=${errorCode(error, "manuals:delete")}`, "papers"));
  revalidatePath(back);
  redirect(withTab(`${back}?manual=deleted`, "papers"));
}

export async function removeManual(form: FormData) {
  const { back, supabase } = await gate(form);
  const attachmentId = String(form.get("attachment_id") ?? "");
  if (!isUuid(attachmentId)) redirect(withTab(`${back}?error=manual-invalid`, "papers"));
  const { error } = await supabase.rpc("manual_index_remove", { p_attachment: attachmentId });
  if (error) redirect(withTab(`${back}?error=${errorCode(error, "manuals:remove")}`, "papers"));
  revalidatePath(back);
  redirect(withTab(`${back}?manual=removed`, "papers"));
}
