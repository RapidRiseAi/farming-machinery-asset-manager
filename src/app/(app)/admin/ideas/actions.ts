"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { errorCode } from "@/lib/action-errors";
import { isUuid } from "@/lib/ids";
import { IDEA_STATUSES } from "@/lib/ideas";

/**
 * Rapid Rise answers an idea or problem (20261209200000): a status and, optionally, a note
 * the sender reads. `public.decide_feedback` checks Rapid Rise itself and tells the sender in
 * the app; saying the same thing twice tells them once.
 */
export async function decideIdea(formData: FormData): Promise<void> {
  await requireRole(["rr_admin"]);
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  const reply = String(formData.get("reply") ?? "").trim().slice(0, 2000);
  const back = String(formData.get("back") ?? "/admin/ideas");
  const to = back.startsWith("/admin/ideas") ? back : "/admin/ideas";
  const join = to.includes("?") ? "&" : "?";
  if (!isUuid(id) || !(IDEA_STATUSES as readonly string[]).includes(status)) redirect(`${to}${join}error=idea-failed`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_feedback", { p_id: id, p_status: status, p_reply: reply || null });
  if (error) redirect(`${to}${join}error=${errorCode(error, "admin/ideas:decide", "idea-failed")}`);
  revalidatePath("/admin/ideas");
  revalidatePath("/admin");
  redirect(`${to}${join}saved=1#idea-${id}`);
}

/**
 * Rapid Rise's own assessment of an idea (worth it for them and for us, cost, size, risk):
 * typed here, or written by the on-demand ideas report (docs/ops/WORKERS.md). Only Rapid Rise
 * can read it (feedback_assessments_sel).
 */
export async function saveAssessment(formData: FormData): Promise<void> {
  const profile = await requireRole(["rr_admin"]);
  const id = String(formData.get("id") ?? "");
  const assessment = String(formData.get("assessment") ?? "").trim().slice(0, 12000);
  const back = String(formData.get("back") ?? "/admin/ideas");
  const to = back.startsWith("/admin/ideas") ? back : "/admin/ideas";
  const join = to.includes("?") ? "&" : "?";
  if (!isUuid(id) || !assessment) redirect(`${to}${join}error=idea-failed`);

  const supabase = await createClient();
  const { error } = await supabase
    .from("feedback_assessments")
    .upsert({ feedback_id: id, assessment, assessed_at: new Date().toISOString(), assessed_by: profile.id }, { onConflict: "feedback_id" });
  if (error) redirect(`${to}${join}error=${errorCode(error, "admin/ideas:assess", "idea-failed")}`);
  revalidatePath("/admin/ideas");
  redirect(`${to}${join}saved=1#idea-${id}`);
}
