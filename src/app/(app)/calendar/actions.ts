"use server";

/**
 * Tasks and reminders on the calendar (28 Dec 2026, open request 47; public.calendar_tasks,
 * 20261228120000). Who may do what is the database's rule (owners and managers any task, anyone
 * their own and the ones given to them); these actions read the form, say what went wrong, and go
 * back to the month the task is in.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCurrentFarmRole } from "@/lib/auth";
import { errorCode } from "@/lib/action-errors";
import { runOnce } from "@/lib/request-claim";
import { readTaskForm } from "@/lib/calendar-tasks";
import { isIsoDate, isUuid } from "@/lib/ids";
import { readRequestId, REQUEST_FIELD } from "@/lib/request-id";

const ANYONE = ["rr_admin", "owner", "manager", "mechanic", "operator"] as const;

/** The month to go back to: the task's own, else the one on screen. */
function monthOf(formData: FormData, date?: string | null): string {
  const m = String(formData.get("month") ?? "");
  if (date && isIsoDate(date)) return date.slice(0, 7);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : "";
}
function back(month: string, query: string, taskId?: string | null): string {
  const q = [month ? `m=${month}` : "", query].filter(Boolean).join("&");
  return `/calendar${q ? `?${q}` : ""}${taskId ? `#task-${taskId}` : ""}`;
}
function refresh() {
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  revalidatePath("/driver");
}

export async function createTask(formData: FormData) {
  return runOnce(
    formData,
    "calendar:task",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(ANYONE, "/calendar?error=forbidden");
      const read = readTaskForm(formData);
      if (!read.ok) redirect(back(monthOf(formData), `error=${read.error}`));
      // The request id is the task's id, so a lost answer retried finds the task it made.
      const id = readRequestId(formData.get(REQUEST_FIELD)) ?? undefined;
      const supabase = await createClient();
      const { error } = await supabase.from("calendar_tasks").insert({
        ...(id ? { id } : {}),
        farm_id: farmId,
        created_by: profile.id,
        ...read.value,
      });
      // The same task again (a replay of a save that landed): it is there, which is the answer.
      if (error && !(error.code === "23505" && id)) {
        redirect(back(monthOf(formData, read.value.due_date), `error=${errorCode(error, "calendar:createTask")}`));
      }
      refresh();
      return back(monthOf(formData, read.value.due_date), "saved=task", id);
    },
    { whileRunning: back(monthOf(formData), "error=still-saving") },
  );
}

export async function updateTask(formData: FormData) {
  await requireCurrentFarmRole(ANYONE, "/calendar?error=forbidden");
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) redirect(back(monthOf(formData), "error=not-found"));
  const read = readTaskForm(formData);
  if (!read.ok) redirect(back(monthOf(formData), `error=${read.error}`, id));
  const supabase = await createClient();
  const { data, error } = await supabase.from("calendar_tasks").update(read.value).eq("id", id).select("id").maybeSingle();
  if (error) redirect(back(monthOf(formData, read.value.due_date), `error=${errorCode(error, "calendar:updateTask")}`, id));
  if (!data) redirect(back(monthOf(formData), "error=not-found"));
  refresh();
  redirect(back(monthOf(formData, read.value.due_date), "saved=task", id));
}

/** Ticked off, or not done after all. A repeating task puts its next one on the calendar. */
export async function toggleTaskDone(formData: FormData) {
  await requireCurrentFarmRole(ANYONE, "/calendar?error=forbidden");
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) redirect(back(monthOf(formData), "error=not-found"));
  const done = String(formData.get("done") ?? "") === "1";
  const supabase = await createClient();
  // The database stamps when and who (app.calendar_task_prepare).
  const { data, error } = await supabase.from("calendar_tasks")
    .update({ done_at: done ? new Date().toISOString() : null }).eq("id", id).select("id").maybeSingle();
  if (error) redirect(back(monthOf(formData), `error=${errorCode(error, "calendar:toggleTaskDone")}`, id));
  if (!data) redirect(back(monthOf(formData), "error=not-found"));
  refresh();
  // Ticked off from the driver's home: back there.
  if (String(formData.get("return_to") ?? "") === "/driver") redirect("/driver?saved=task-done");
  redirect(back(monthOf(formData), done ? "saved=task-done" : "saved=task", id));
}

export async function deleteTask(formData: FormData) {
  const { profile } = await requireCurrentFarmRole(ANYONE, "/calendar?error=forbidden");
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) redirect(back(monthOf(formData), "error=not-found"));
  const supabase = await createClient();
  // A soft delete, not asked back: the row is hidden the moment it is deleted (20261206140000).
  const { error } = await supabase.from("calendar_tasks")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", id);
  if (error) redirect(back(monthOf(formData), `error=${errorCode(error, "calendar:deleteTask")}`, id));
  refresh();
  redirect(back(monthOf(formData), "saved=task-removed"));
}
