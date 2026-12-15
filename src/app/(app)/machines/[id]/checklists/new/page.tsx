import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { isChecklistFieldType, type ChecklistFieldType, ownCopiesReplaceStarters } from "@/lib/checklists";
import { Card } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { withTab } from "@/components/ui/tabs-url";
import { ChecklistForm, type FormTemplate } from "@/components/checklists/checklist-form";
import { isUuid } from "@/lib/ids";

type Machine = { id: string; farm_id: string; name: string; type: string; meter_type: string; current_reading: number | null };
type FieldRow = { id: string; sort_order: number; field_type: string; label: string; required: boolean; help_text: string | null; config: Record<string, unknown> | null };
type TplRow = { id: string; farm_id: string | null; name: string; description: string | null; machine_type: string | null; checklist_template_fields: FieldRow[] | null };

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
    .select("id, farm_id, name, type, meter_type, current_reading")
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
    .select("id, farm_id, name, description, machine_type, checklist_template_fields!checklist_template_fields_template_fk(id, sort_order, field_type, label, required, help_text, config)")
    .is("deleted_at", null)
    .is("checklist_template_fields.deleted_at", null)
    .or(`machine_type.eq.${machine.type},machine_type.is.null`)
    .order("name"), "checklist-new:templates");
  // The business's own copy of a starter replaces it (ownCopiesReplaceStarters, 15 Dec 2026).
  const rows = ownCopiesReplaceStarters((data as TplRow[] | null) ?? [], machine.farm_id);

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
      })),
  }));

  return (
    <PageContainer>
      <PageHeader
        back={{ href: withTab(`/machines/${machine.id}`, "history"), label: machine.name }}
        title={t("checklists.newChecklist", locale)}
        lead={t("checklists.fillHint", locale)}
      />
      <Card>
        <ChecklistForm
          machineId={machine.id}
          farmId={machine.farm_id}
          meterType={machine.meter_type}
          currentReading={machine.current_reading}
          templates={templates}
          initialTemplateId={sp.template}
          locale={locale}
          canCreateTemplates={["owner", "manager", "mechanic", "rr_admin"].includes(profile.role)}
        />
      </Card>
    </PageContainer>
  );
}
