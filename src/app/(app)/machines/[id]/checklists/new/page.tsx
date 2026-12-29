import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { lastReadingLine } from "@/lib/format";
import { isChecklistFieldType, type ChecklistFieldType, type FailRule, ownCopiesReplaceStarters, usableBy } from "@/lib/checklists";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { withTab } from "@/components/ui/tabs-url";
import { ChecklistForm, type FormTemplate } from "@/components/checklists/checklist-form";
import { isUuid } from "@/lib/ids";

type Machine = { id: string; farm_id: string; name: string; type: string; meter_type: string; current_reading: number | null; current_reading_date: string | null };
type FieldRow = { id: string; sort_order: number; field_type: string; label: string; required: boolean; help_text: string | null; config: Record<string, unknown> | null } & FailRule;
type TplRow = { id: string; farm_id: string | null; workshop_id: string | null; accepted_at: string | null; name: string; description: string | null; machine_type: string | null; checklist_template_fields: FieldRow[] | null };

export default async function NewMachineChecklistPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ template?: string }>;
}) {
  const profile = await requireRole(["owner", "manager", "mechanic", "workshop", "operator"]);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;

  const supabase = await createClient();
  const m = must(await supabase
    .from("machines")
    .select("id, farm_id, name, type, meter_type, current_reading, current_reading_date")
    .eq("id", id)
    .maybeSingle(), "checklist-new:machine");
  const machine = m as Machine | null;
  if (!machine) notFound();

  // Templates usable for this machine: global (farm_id null via RLS) + own-farm, whose
  // machine_type matches the machine or is unset (any type). Mirrors the service-template
  // load on the machine detail page.
  // A failed read would offer no checklists to fill, as if the farm had none.
  const data = must(await supabase
    .from("checklist_templates")
    .select("id, farm_id, workshop_id, accepted_at, name, description, machine_type, checklist_template_fields!checklist_template_fields_template_fk(id, sort_order, field_type, label, required, help_text, config, fail_when, fail_threshold)")
    .is("deleted_at", null)
    .is("checklist_template_fields.deleted_at", null)
    .or(`machine_type.eq.${machine.type},machine_type.is.null`)
    .order("name"), "checklist-new:templates");
  // The business's own copy of a starter replaces it (ownCopiesReplaceStarters, 15 Dec 2026).
  // Only this machine's business's lists and the library: a partner working for several businesses
  // reads all of theirs. A partner's unaccepted list is offered to that partner only (20261216110000).
  const rows = usableBy(
    ownCopiesReplaceStarters(((data as TplRow[] | null) ?? []).filter((r) => r.farm_id == null || r.farm_id === machine.farm_id), machine.farm_id),
    profile.role === "workshop" ? profile.workshop_id : null,
  );

  const templates: FormTemplate[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    fields: (r.checklist_template_fields ?? [])
      .filter((f) => isChecklistFieldType(f.field_type))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((f) => ({
        id: f.id,
        sort_order: f.sort_order,
        field_type: f.field_type as ChecklistFieldType,
        label: f.label,
        required: f.required,
        help_text: f.help_text,
        config: f.config,
        fail_when: f.fail_when,
        fail_threshold: f.fail_threshold,
      })),
  }));

  return (
    <PageContainer size="narrow">
      <PageHeader
        back={{ href: withTab(`/machines/${machine.id}`, "history"), label: machine.name }}
        title={t("checklists.fillTitle", locale)}
        meta={machine.name}
      />
      <ChecklistForm
        machineId={machine.id}
        farmId={machine.farm_id}
        meterType={machine.meter_type}
        lastReading={lastReadingLine(machine.current_reading, machine.meter_type, machine.current_reading_date, locale)}
        backHref={profile.role === "operator" ? "/driver" : `/machines/${machine.id}`}
        templates={templates}
        initialTemplateId={sp.template}
        locale={locale}
        canCreateTemplates={["owner", "manager", "mechanic", "rr_admin"].includes(profile.role)}
      />
    </PageContainer>
  );
}
