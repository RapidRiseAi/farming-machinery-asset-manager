"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { withTab } from "@/components/ui/tabs-url";
import { errorCode } from "@/lib/action-errors";
import { todayLocal } from "@/lib/format";
import { captureError } from "@/lib/observability";
import { isIsoDate } from "@/lib/ids";
import { runOnce } from "@/lib/request-claim";
import { readRequestId, REQUEST_FIELD } from "@/lib/request-id";

/**
 * Run the service engine for this machine now, so a plan just added, edited, marked done or
 * applied shows its real status at once (20261206130000), not at the next meter reading or
 * overnight: until 6 Dec 2026 a machine past its service read OK until the next night. A
 * failure is reported rather than shown: the save stood, and the nightly pass corrects it.
 */
async function refreshServiceStatus(supabase: Awaited<ReturnType<typeof createClient>>, machineId: string, where: string) {
  const { error } = await supabase.rpc("service_plan_refresh", { p_machine: machineId });
  if (error) captureError(error, { where });
}

function numOrNull(fd: FormData, k: string): number | null {
  const v = String(fd.get(k) ?? "").trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function strOrNull(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

/** Add `months` to an ISO date (yyyy-mm-dd), returning ISO. */
function addMonths(dateStr: string, months: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/**
 * What a plan line may be (28 Dec 2026, open request 47): an interval of more than nothing (0 was
 * due the moment it was done, and overdue for ever), a last service that is a real date and not
 * in the future, and a last reading that is not above what the meter reads now (log the reading
 * first). The error code, or null when it holds.
 */
function lineProblem(opts: {
  interval_hours: number | null;
  interval_months: number | null;
  last_done_reading: number | null;
  last_done_date: string | null;
  currentReading: number | null;
  today: string;
}): string | null {
  if (opts.interval_hours == null && opts.interval_months == null) return "Set+an+hour+or+month+interval";
  if ((opts.interval_hours != null && opts.interval_hours <= 0) || (opts.interval_months != null && opts.interval_months <= 0))
    return "service-interval-positive";
  if (opts.last_done_date != null && (!isIsoDate(opts.last_done_date) || opts.last_done_date > opts.today)) return "service-done-future";
  if (opts.last_done_reading != null && (opts.last_done_reading < 0
    || (opts.currentReading != null && opts.last_done_reading > opts.currentReading))) return "service-last-above-meter";
  return null;
}

/** The meter now, for lineProblem. A failed read is reported and the check skipped: the save stands. */
async function meterNow(supabase: Awaited<ReturnType<typeof createClient>>, machineId: string): Promise<number | null> {
  const { data, error } = await supabase.from("machines").select("current_reading").eq("id", machineId).maybeSingle();
  if (error) captureError(error, { where: "service:meter-now" });
  return (data as { current_reading: number | null } | null)?.current_reading ?? null;
}

/** Derive next-due reading/date from last-done + interval. The "ok" saved with it is a
 *  placeholder: refreshServiceStatus asks the engine for the real status straight after. */
function nextDue(opts: {
  interval_hours: number | null;
  interval_months: number | null;
  last_done_reading: number | null;
  last_done_date: string | null;
}) {
  const next_due_reading =
    opts.interval_hours != null && opts.last_done_reading != null
      ? opts.last_done_reading + opts.interval_hours
      : null;
  const next_due_date =
    opts.interval_months != null && opts.last_done_date != null
      ? addMonths(opts.last_done_date, opts.interval_months)
      : null;
  return { next_due_reading, next_due_date };
}

export async function addServiceLine(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  const machineId = String(formData.get("machine_id") ?? "");
  const farmId = String(formData.get("farm_id") ?? "");
  const task = strOrNull(formData, "task");
  const interval_hours = numOrNull(formData, "interval_hours");
  const interval_months = numOrNull(formData, "interval_months");
  if (!machineId || !farmId || !task) redirect(withTab(`/machines/${machineId}?error=Task+is+required`, "servicing"));
  const last_done_reading = numOrNull(formData, "last_done_reading");
  const last_done_date = strOrNull(formData, "last_done_date");
  const supabase = await createClient();
  void profile;
  const addProblem = lineProblem({ interval_hours, interval_months, last_done_reading, last_done_date,
    currentReading: last_done_reading != null ? await meterNow(supabase, machineId) : null, today: todayLocal() });
  if (addProblem) redirect(withTab(`/machines/${machineId}?error=${addProblem}`, "servicing"));
  const due = nextDue({ interval_hours, interval_months, last_done_reading, last_done_date });

  const { error } = await supabase.from("service_plan_lines").insert({
    farm_id: farmId,
    machine_id: machineId,
    task,
    interval_hours,
    interval_months,
    last_done_reading,
    last_done_date,
    ...due,
    status: "ok",
  });
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/service-actions:addServiceLine")}`, "servicing"));
  await refreshServiceStatus(supabase, machineId, "service:add:refresh");
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=service`, "servicing"));
}

export async function updateServiceLine(formData: FormData) {
  await requireRole(["owner", "manager"]);
  const machineId = String(formData.get("machine_id") ?? "");
  const id = String(formData.get("id") ?? "");
  const task = strOrNull(formData, "task");
  const interval_hours = numOrNull(formData, "interval_hours");
  const interval_months = numOrNull(formData, "interval_months");
  if (!id || !task) redirect(withTab(`/machines/${machineId}?error=Task+is+required`, "servicing"));

  const last_done_reading = numOrNull(formData, "last_done_reading");
  const last_done_date = strOrNull(formData, "last_done_date");
  const supabase = await createClient();
  const editProblem = lineProblem({ interval_hours, interval_months, last_done_reading, last_done_date,
    currentReading: last_done_reading != null ? await meterNow(supabase, machineId) : null, today: todayLocal() });
  if (editProblem) redirect(withTab(`/machines/${machineId}?error=${editProblem}`, "servicing"));
  const due = nextDue({ interval_hours, interval_months, last_done_reading, last_done_date });

  const { error } = await supabase
    .from("service_plan_lines")
    .update({ task, interval_hours, interval_months, last_done_reading, last_done_date, ...due })
    .eq("id", id);
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/service-actions:updateServiceLine")}`, "servicing"));
  await refreshServiceStatus(supabase, machineId, "service:update:refresh");
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=service`, "servicing"));
}

export async function deleteServiceLine(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  const machineId = String(formData.get("machine_id") ?? "");
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(withTab(`/machines/${machineId}?error=Missing+id`, "servicing"));
  const supabase = await createClient();
  const { error } = await supabase
    .from("service_plan_lines")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/service-actions:deleteServiceLine")}`, "servicing"));
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=service`, "servicing"));
}

type TemplateLine = { task: string; interval_hours?: number | null; interval_months?: number | null };

/** Apply a service template: one plan line per template line.
 *
 *  Last done is what the person says it was (the dialog asks, both optional). It used to be
 *  seeded as "done today at the current reading" for every line, which put a service on
 *  record that never happened (6 Dec 2026 test-farm run). Left empty now, nothing is claimed:
 *  last done stays empty and the FIRST due point is counted from today's reading and date,
 *  which the engine keeps as the stored next due until a service is recorded. */
export async function applyTemplate(formData: FormData) {
  await requireRole(["owner", "manager"]);
  const machineId = String(formData.get("machine_id") ?? "");
  const farmId = String(formData.get("farm_id") ?? "");
  const templateId = String(formData.get("template_id") ?? "");
  if (!machineId || !farmId || !templateId) redirect(withTab(`/machines/${machineId}?error=Pick+a+template`, "servicing"));

  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("service_templates").select("lines").eq("id", templateId).maybeSingle(),
    supabase.from("machines").select("current_reading").eq("id", machineId).maybeSingle(),
    // What the machine already has (repeat-tap follow-up): a template applied twice, by a
    // double tap or on purpose, added every line again. A machine's plan holds one line
    // per task, so a task already there is skipped.
    supabase.from("service_plan_lines").select("id, task").eq("machine_id", machineId).is("deleted_at", null).limit(500),
  ]);
  // A failed machine read would seed every line with no last-done reading, so no hour
  // interval would ever fall due.
  const readError = results.find((result) => result.error)?.error;
  if (readError) redirect(withTab(`/machines/${machineId}?error=${errorCode(readError, "machines:apply-template:reads")}`, "servicing"));
  const [{ data: tpl }, { data: mach }, { data: existingLines }] = results;
  const existingTasks = new Set(((existingLines ?? []) as { task: string }[]).map((l) => l.task.trim().toLowerCase()));
  const lines = ((tpl as { lines: TemplateLine[] } | null)?.lines ?? []) as TemplateLine[];
  if (lines.length === 0) redirect(withTab(`/machines/${machineId}?error=Template+has+no+lines`, "servicing"));

  // The farm's day: before 02:00 in South Africa the UTC date is still yesterday.
  const today = todayLocal();
  const currentReading = (mach as { current_reading: number | null } | null)?.current_reading ?? null;
  const givenDate = strOrNull(formData, "last_done_date");
  const givenReading = numOrNull(formData, "last_done_reading");
  // A last service cannot be in the future, or above what the meter reads now.
  if (
    (givenDate != null && (!isIsoDate(givenDate) || givenDate > today)) ||
    (givenReading != null && (givenReading < 0 || (currentReading != null && givenReading > currentReading)))
  ) {
    redirect(withTab(`/machines/${machineId}?error=bad-request`, "servicing"));
  }

  // A task once, even when the template itself names it twice.
  const fresh = lines.filter((l) => {
    const task = String(l.task ?? "").trim().toLowerCase();
    if (!task || existingTasks.has(task)) return false;
    existingTasks.add(task);
    return true;
  });
  const rows = fresh.map((l) => {
    const interval_hours = l.interval_hours ?? null;
    const interval_months = l.interval_months ?? null;
    const last_done_reading = interval_hours != null ? givenReading : null;
    const last_done_date = interval_months != null ? givenDate : null;
    // From the last service when it was given, else from now (a start, not a service).
    const due = nextDue({
      interval_hours,
      interval_months,
      last_done_reading: last_done_reading ?? currentReading,
      last_done_date: last_done_date ?? today,
    });
    return {
      farm_id: farmId,
      machine_id: machineId,
      // The template it came from: one machine holds each template task once, in the
      // database (20261119120000), so two presses at once cannot double the plan.
      template_id: templateId,
      task: l.task,
      interval_hours,
      interval_months,
      last_done_reading,
      last_done_date,
      ...due,
      status: "ok",
    };
  });

  // Everything already on the machine: nothing to add, and saying so is the honest answer.
  if (rows.length === 0) redirect(withTab(`/machines/${machineId}?saved=template`, "servicing"));
  const { error } = await supabase.from("service_plan_lines").insert(rows);
  // Another press applied this template first: the plan already holds its tasks, which is
  // the honest answer to this press too.
  if (error?.code === "23505" && /service_plan_lines_template_once/.test(`${error.message ?? ""} ${(error as { details?: string }).details ?? ""}`)) {
    revalidatePath(`/machines/${machineId}`);
    redirect(withTab(`/machines/${machineId}?saved=template`, "servicing"));
  }
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/service-actions:applyTemplate")}`, "servicing"));
  await refreshServiceStatus(supabase, machineId, "service:template:refresh");
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=template`, "servicing"));
}

/**
 * A service done, on record (28 Dec 2026, open request 47). "Mark done" only rewrote the plan line,
 * so the service was in no history and on no job card, and its bill and parts had nowhere to go.
 * public.record_service_done (20261228100000) makes it one completed scheduled-service job card
 * covering the tasks ticked; completing it resets each task, logs the reading and moves the meter,
 * as for any card. The request id is the card's id, so a lost answer retried finds the card it made
 * instead of making a second.
 */
export async function recordServiceDone(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const back = (q: string) => withTab(`/machines/${machineId}?${q}`, "servicing");
  return runOnce(
    formData,
    "service:done",
    async () => {
      await requireRole(["owner", "manager"]);
      const lines = formData.getAll("line_id").map(String).filter(Boolean);
      if (!machineId) redirect("/machines?error=not-found");
      if (lines.length === 0) redirect(back("error=service-done-no-task"));
      const date = strOrNull(formData, "done_date") ?? todayLocal();
      if (!isIsoDate(date) || date > todayLocal()) redirect(back("error=service-done-future"));
      const supabase = await createClient();
      const { data, error } = await supabase.rpc("record_service_done", {
        p_machine: machineId,
        p_lines: lines,
        p_reading: numOrNull(formData, "done_reading"),
        p_date: date,
        p_note: strOrNull(formData, "note"),
        p_capture: readRequestId(formData.get(REQUEST_FIELD)),
      });
      if (error) redirect(back(`error=${errorCode(error, "service:done")}`));
      revalidatePath(`/machines/${machineId}`);
      revalidatePath("/jobcards");
      revalidatePath("/calendar");
      return back(`saved=service-done&job=${encodeURIComponent(String(data ?? ""))}`);
    },
    { whileRunning: back("error=still-saving") },
  );
}
