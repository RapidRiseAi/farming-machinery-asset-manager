import { getProfile, machineAllows } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { rands } from "@/lib/money";
import { Pdf, pdfResponse } from "@/lib/pdf/doc";
import { isUuid } from "@/lib/ids";
import { localDay, enumLabel, meterReading, shortDate } from "@/lib/format";
import { statusLabel, typeLabel } from "@/lib/machine-options";

export const dynamic = "force-dynamic";

type Machine = {
  id: string; farm_id: string; name: string; type: string; make: string | null; model: string | null; year: number | null;
  serial_no: string | null; reg_no: string | null; meter_type: string; current_reading: number | null;
  current_reading_date: string | null; status: string; profile: string;
};
type JC = { id: string; type: string; status: string; total_cents: number; date_out: string | null; created_at: string };
type Plan = { task: string; interval_hours: number | null; interval_months: number | null; last_done_reading: number | null; last_done_date: string | null; next_due_reading: number | null; next_due_date: string | null; status: string };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "machine";
/** This file is printed in English, for a buyer or an auditor. */
const PLAN_STATUS: Record<string, string> = { ok: "OK", due_soon: "Due soon", overdue: "Overdue" };
const dash = (v: unknown) => (v == null || v === "" ? "-" : String(v));

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const data = must(await supabase
    .from("machines")
    .select("id, farm_id, name, type, make, model, year, serial_no, reg_no, meter_type, current_reading, current_reading_date, status, profile")
    .eq("id", id).is("deleted_at", null).maybeSingle(), "machine-file:machine");
  const m = data as Machine | null;
  if (!m) return new Response("Not found", { status: 404 });
  const costsVisible = await canViewFarmCosts(supabase, m.farm_id);
  // Spend is a record; cost per hour is total cost of ownership arithmetic: Professional, and
  // never for support equipment (20261114090200).
  const perHourVisible = costsVisible && (await machineAllows(m, "tco", profile));

  // A failed read would print "No job cards" and a lifetime spend of R0 as the machine's
  // service book; a 500 is the honest answer.
  const results = await Promise.all([
    readAll(() => supabase.from("job_cards_visible").select("id, type, status, total_cents, date_out, created_at").eq("machine_id", id).is("deleted_at", null).order("created_at", { ascending: false })),
    supabase.from("service_plan_lines").select("task, interval_hours, interval_months, last_done_reading, last_done_date, next_due_reading, next_due_date, status").eq("machine_id", id).is("deleted_at", null).order("created_at"),
    readAll(() => supabase.from("faults").select("description, urgency, status, created_at").eq("machine_id", id).is("deleted_at", null).order("created_at", { ascending: false })),
    supabase.from("meter_readings").select("reading, reading_date, source").eq("machine_id", id).is("deleted_at", null).order("reading_date", { ascending: false }).limit(30),
    supabase.from("watch_items").select("text, status").eq("machine_id", id).order("created_at", { ascending: false }),
  ]);
  mustAll(results, "machine-file");
  const [{ data: jcData }, { data: planData }, { data: faultData }, { data: readingData }, { data: watchData }] = results;
  const jobCards = (jcData as JC[] | null) ?? [];
  const plan = (planData as Plan[] | null) ?? [];
  const faults = (faultData as { description: string | null; urgency: string | null; status: string; created_at: string }[] | null) ?? [];
  const readings = (readingData as { reading: number; reading_date: string; source: string }[] | null) ?? [];
  const watch = (watchData as { text: string; status: string }[] | null) ?? [];

  const totalSpend = jobCards.reduce((a, j) => a + (j.total_cents || 0), 0);
  const perHour = m.meter_type === "hours" && m.current_reading && m.current_reading > 0 ? Math.round(totalSpend / m.current_reading) : null;

  const pdf = await Pdf.create(`Machine file, ${m.name}`);
  pdf.header("Service book & history");

  // An interval, a reading done and one due are all in the vehicle's own unit: "250h" on a bakkie was 250 kilometres.
  const at = (value: number | null) => (value == null ? null : meterReading(value, m.meter_type, "en"));
  const on = (day: string | null) => (day ? shortDate(day, "en") : null);
  const both = (...parts: (string | null)[]) => parts.filter(Boolean).join(", ") || "-";

  pdf.kv("Type", typeLabel(m.type, "en"));
  pdf.kv("Make / model / year", `${dash(m.make)} ${m.model ?? ""} ${m.year ? `(${m.year})` : ""}`.trim());
  pdf.kv("Serial / VIN", dash(m.serial_no));
  pdf.kv("Registration", dash(m.reg_no));
  pdf.kv("Status", statusLabel(m.status, "en"));
  pdf.kv("Current meter", both(at(m.current_reading), on(m.current_reading_date)));

  pdf.heading("Lifetime stats");
  if (costsVisible) pdf.kv("Total spend (ex-VAT)", rands(totalSpend));
  pdf.kv("Job cards", String(jobCards.length));
  if (perHourVisible) pdf.kv("Cost per hour", perHour != null ? rands(perHour) : "-");

  pdf.heading("Service plan");
  if (plan.length === 0) pdf.text("No service plan.");
  else pdf.table(
    ["Task", "Interval", "Last done", "Next due", "Status"],
    plan.map((l) => [
      l.task,
      both(at(l.interval_hours), l.interval_months ? `${l.interval_months} ${l.interval_months === 1 ? "month" : "months"}` : null),
      both(at(l.last_done_reading), on(l.last_done_date)),
      both(at(l.next_due_reading), on(l.next_due_date)),
      PLAN_STATUS[l.status] ?? l.status.replace(/_/g, " "),
    ]),
    [150, 90, 105, 105, 49],
  );

  pdf.heading("Job card history");
  if (jobCards.length === 0) pdf.text("No job cards.");
  else if (costsVisible) pdf.table(
    ["Date", "Type", "Status", "Total"],
    jobCards.map((j) => [shortDate(j.date_out ?? localDay(j.created_at), "en"), enumLabel("jobType", j.type, "en"), enumLabel("jobStatus", j.status, "en"), rands(j.total_cents)]),
    [110, 160, 130, 99],
    [false, false, false, true],
  );
  else pdf.table(
    ["Date", "Type", "Status"],
    jobCards.map((j) => [shortDate(j.date_out ?? localDay(j.created_at), "en"), enumLabel("jobType", j.type, "en"), enumLabel("jobStatus", j.status, "en")]),
    [130, 210, 159],
  );

  pdf.heading("Problems reported");
  if (faults.length === 0) pdf.text("None.");
  else pdf.table(
    ["Date", "Problem", "Urgency", "Status"],
    faults.map((f) => [shortDate(localDay(f.created_at), "en"), dash(f.description), enumLabel("urgency", f.urgency, "en"), enumLabel("faultStatus", f.status, "en")]),
    [80, 250, 90, 79],
  );

  pdf.heading("Recent meter readings");
  if (readings.length === 0) pdf.text("No readings.");
  else pdf.table(
    ["Date", "Reading", "Source"],
    readings.map((r) => [shortDate(r.reading_date, "en"), at(r.reading) ?? "-", enumLabel("meterSource", r.source, "en")]),
    [140, 200, 159],
  );

  if (watch.filter((w) => w.status === "open").length > 0) {
    pdf.heading("Open watch items");
    for (const w of watch.filter((x) => x.status === "open")) pdf.text(`- ${w.text}`);
  }

  const bytes = await pdf.save();
  return pdfResponse(bytes, `machine-file-${slug(m.name)}.pdf`);
}
