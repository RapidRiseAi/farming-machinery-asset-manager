import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { Pdf, pdfResponse } from "@/lib/pdf/doc";
import { isUuid } from "@/lib/ids";
import { t, type Lang } from "@/lib/i18n";
import { dateTime, meterReading, localDay } from "@/lib/format";
import { formatChecklistValue, questionOf, type AskedQuestion, type ChecklistFieldType } from "@/lib/checklists";

export const dynamic = "force-dynamic";

type Instance = {
  id: string; farm_id: string; machine_id: string; template_id: string | null; template_name: string; status: string;
  meter_reading: number | null; notes: string | null; performed_by: string | null;
  completed_at: string | null; created_at: string;
};
type Value = { template_field_id: string | null; field_type: string; label: string; value_text: string | null; notes: string | null; attachment_id: string | null };

/**
 * A filled-in checklist as a PDF (founder, 12 December 2026: "make sure the checklist can also be
 * downloaded as a pdf afterwards"): the vehicle, who checked it and when, every answer in order
 * with its note, and the faults it raised. Read as the person asking, so row security decides
 * what they may have. Photos stay in FLEETWISE; the PDF says which answers have one.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; instanceId: string }> }) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const { id: machineId, instanceId } = await params;
  if (!isUuid(machineId) || !isUuid(instanceId)) return new Response("Not found", { status: 404 });
  const locale: Lang = profile.lang;

  const supabase = await createClient();
  const first = await Promise.all([
    supabase.from("checklist_instances")
      .select("id, farm_id, machine_id, template_id, template_name, status, meter_reading, notes, performed_by, completed_at, created_at")
      .eq("id", instanceId).is("deleted_at", null).maybeSingle(),
    supabase.from("machines").select("name, reg_no, meter_type").eq("id", machineId).maybeSingle(),
  ]);
  mustAll(first, "checklist-pdf");
  const instance = first[0].data as Instance | null;
  const machine = first[1].data as { name: string; reg_no: string | null; meter_type: string } | null;
  if (!instance || !machine || instance.machine_id !== machineId) return new Response("Not found", { status: 404 });

  const second = await Promise.all([
    supabase.from("checklist_instance_values").select("template_field_id, field_type, label, value_text, notes, attachment_id")
      .eq("instance_id", instanceId).is("deleted_at", null).order("sort_order"),
    supabase.from("farms").select("name").eq("id", instance.farm_id).maybeSingle(),
    // A checklist raises at most one fault per question: bounded by the template, capped anyway.
    supabase.from("faults").select("description, urgency, status").eq("checklist_instance_id", instanceId).is("deleted_at", null).limit(200),
    // Its questions as they are today, only for "2 of 5" beside a score.
    instance.template_id
      ? supabase.from("checklist_template_fields").select("id, field_type, label, config, fail_when, fail_threshold").eq("template_id", instance.template_id).is("deleted_at", null).limit(500)
      : Promise.resolve({ data: [], error: null }),
  ]);
  // A failed answers read would print an empty checklist that someone files as the record.
  must(second[0], "checklist-pdf:values");
  const values = (second[0].data as Value[] | null) ?? [];
  const farmName = (soft(second[1], "checklist-pdf:farm") as { name: string } | null)?.name ?? "";
  const faults = (soft(second[2], "checklist-pdf:faults") as { description: string; urgency: string; status: string }[] | null) ?? [];
  const asked = (soft(second[3], "checklist-pdf:questions") as AskedQuestion[] | null) ?? [];
  const performer = instance.performed_by
    ? (soft(await supabase.from("users").select("name").eq("id", instance.performed_by).maybeSingle(), "checklist-pdf:performer") as { name: string } | null)?.name ?? null
    : null;

  const pdf = await Pdf.create(`${instance.template_name}, ${machine.name}`);
  pdf.header(`${farmName} · ${t("checklistPdf.title", locale)}`);
  pdf.kv(t("checklistPdf.checklist", locale), instance.template_name);
  pdf.kv(t("checklistPdf.vehicle", locale), `${machine.name}${machine.reg_no ? ` (${machine.reg_no})` : ""}`);
  pdf.kv(t("checklistPdf.when", locale), dateTime(instance.completed_at ?? instance.created_at, locale));
  if (performer) pdf.kv(t("checklistPdf.by", locale), performer);
  if (instance.meter_reading != null) pdf.kv(t("checklistPdf.meter", locale), meterReading(instance.meter_reading, machine.meter_type, locale));
  pdf.kv(t("checklistPdf.status", locale), t(instance.status === "completed" ? "checklists.statusCompleted" : "checklists.statusDraft", locale));

  pdf.heading(t("checklists.results", locale));
  if (values.length === 0) {
    pdf.text(t("checklists.noValues", locale));
  } else {
    const rows: string[][] = [];
    for (const v of values) {
      const ft = v.field_type as ChecklistFieldType;
      if (ft === "section_break") {
        rows.push([v.label.toUpperCase(), "", ""]);
        continue;
      }
      const answer = ft === "photo"
        ? t(v.attachment_id ? "checklistPdf.photoInApp" : "checklists.noPhoto", locale)
        : formatChecklistValue(ft, v.value_text, locale, questionOf(v, asked));
      rows.push([v.label, answer, v.notes ?? ""]);
    }
    pdf.table([t("checklistPdf.question", locale), t("checklistPdf.answer", locale), t("checklistPdf.note", locale)], rows, [230, 120, 149]);
  }

  if (instance.notes) {
    pdf.heading(t("checklistPdf.notes", locale));
    pdf.text(instance.notes);
  }
  if (faults.length) {
    pdf.heading(t("checklistPdf.faults", locale));
    for (const f of faults) pdf.text(`${f.description} (${t(`urgency.${f.urgency}`, locale)})`, { gap: 2 });
  }

  const bytes = await pdf.save();
  const safe = machine.name.replace(/[^A-Za-z0-9-]+/g, "-").slice(0, 40);
  return pdfResponse(bytes, `checklist-${safe}-${localDay(instance.completed_at ?? instance.created_at)}.pdf`);
}
