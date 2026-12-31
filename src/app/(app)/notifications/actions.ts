"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { notificationUrl } from "@/lib/notifications/format";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { isUuid } from "@/lib/ids";

/**
 * Open an alert: mark it read and go to what it is about.
 *
 * The destination is computed HERE from the stored row, never taken from the form, so
 * a posted value cannot turn this into an open redirect. The row is read under RLS and
 * filtered to the caller, so an id belonging to somebody else simply finds nothing and
 * lands back on the list. A POST rather than a link that marks read on GET, because
 * Next prefetches links and would mark every visible alert read on sight.
 */
export async function openNotification(formData: FormData) {
  const profile = await requireProfile();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/notifications");
  const supabase = await createClient();
  const { data, error: readError } = await supabase
    .from("notifications")
    .select("id, template, payload, read_at")
    .eq("id", id)
    .eq("user_id", profile.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (readError) redirect(`/notifications?error=${errorCode(readError, "app/notifications/actions:openNotification")}`);
  const note = data as { id: string; template: string; payload: Record<string, unknown> | null; read_at: string | null } | null;
  if (!note) redirect("/notifications");
  // The same alert said several times is one row on the page: opening it reads them all. Only the person's own, by
  // row security and by the filter, whatever ids are posted.
  const also = String(formData.get("also") ?? "").split(",").filter(isUuid).slice(0, 100);
  if (note.read_at == null) {
    const { error: markError } = await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .in("id", [note.id, ...also])
      .eq("user_id", profile.id)
      .is("read_at", null);
    // Opening it is what they asked for; a failed "read" mark must not stop that, but we
    // hear of it.
    if (markError) {
      captureError(markError, { where: "app/notifications/actions:openNotification-mark", extra: { code: markError.code ?? null } });
    }
    revalidatePath("/notifications");
  }
  redirect(notificationUrl(note.template, note.payload ?? {}));
}

export async function markAllRead() {
  const profile = await requireProfile();
  const supabase = await createClient();
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", profile.id).is("read_at", null);
  if (error) redirect(`/notifications?error=${errorCode(error, "app/notifications/actions:markAllRead")}`);
  revalidatePath("/notifications");
  redirect("/notifications");
}

function hourOrNull(fd: FormData, k: string): number | null {
  const v = String(fd.get(k) ?? "").trim();
  if (v === "") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 23 ? n : null;
}

/**
 * Per-user notification preferences (FR-14.3): in-app / push / email channel toggles and
 * optional per-user quiet hours (blank = inherit the farm window). Applies only to the
 * caller via the SECURITY DEFINER RPC (0261), never touches role/farm.
 *
 * The form lives in the Alerts card of /account (the one preferences hub), so that is
 * where it lands, with the card in view.
 */
export async function setNotificationPrefs(formData: FormData) {
  await requireProfile();
  const inapp = formData.get("notify_inapp") === "on";
  const push = formData.get("notify_push") === "on";
  const email = formData.get("notify_email") === "on";
  const quietStart = hourOrNull(formData, "quiet_hours_start");
  const quietEnd = hourOrNull(formData, "quiet_hours_end");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_notification_prefs", {
    p_inapp: inapp,
    p_push: push,
    p_email: email,
    p_quiet_start: quietStart,
    p_quiet_end: quietEnd,
  });
  if (error) redirect("/account?error=save-failed#alerts");
  // Tips from FLEETWISE (20261210120000): only an owner's form shows the box, so only then is
  // its absence a "no".
  if (formData.get("nudges_shown") === "1") {
    const tips = await supabase.rpc("set_nudge_pref", { p_on: formData.get("notify_nudges") === "on" });
    if (tips.error) redirect("/account?error=save-failed#alerts");
  }
  revalidatePath("/account");
  revalidatePath("/notifications");
  redirect("/account?saved=alerts#alerts");
}
