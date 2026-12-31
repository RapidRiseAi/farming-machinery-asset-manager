import { notFound, redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { ratingMax, isChecklistFieldType, type ChecklistFieldType } from "@/lib/checklists";
import { Card } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ChecklistTemplateBuilder } from "@/components/checklists/template-builder";
import { isUuid } from "@/lib/ids";
import { figureBox } from "@/lib/typed-number";

type FieldRow = {
  id: string;
  sort_order: number;
  field_type: string;
  label: string;
  required: boolean;
  help_text: string | null;
  fail_when: string | null;
  fail_threshold: number | null;
  fail_urgency: string | null;
  fail_opens_job: boolean | null;
  config: Record<string, unknown> | null;
};
type TemplateRow = {
  id: string;
  farm_id: string | null;
  workshop_id: string | null;
  accepted_at: string | null;
  name: string;
  description: string | null;
  machine_type: string | null;
  checklist_template_fields: FieldRow[] | null;
};

export default async function EditChecklistTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireRole(["owner", "manager", "mechanic", "rr_admin", "workshop"]);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const supabase = await createClient();
  // A failed read is the error screen, not a 404 for a template that exists.
  const data = must(await supabase
    .from("checklist_templates")
    .select("id, farm_id, workshop_id, accepted_at, name, description, machine_type, checklist_template_fields!checklist_template_fields_template_fk(id, sort_order, field_type, label, required, help_text, config, fail_when, fail_threshold, fail_urgency, fail_opens_job)")
    .eq("id", id)
    .is("deleted_at", null)
    .is("checklist_template_fields.deleted_at", null)
    .maybeSingle(), "checklist-template-edit");
  const tpl = data as TemplateRow | null;
  if (!tpl) notFound();

  const isGlobal = tpl.farm_id == null;
  // Global templates are RR-admin-only; a farm template is its own farm's crew.
  if (isGlobal && profile.role !== "rr_admin") redirect("/checklists?error=forbidden");
  // A partner changes only its own checklist until the business accepts it; the business changes a
  // partner's checklist once it has accepted it (20261216110000).
  if (profile.role === "workshop" && (tpl.workshop_id !== profile.workshop_id || tpl.accepted_at)) redirect("/checklists?error=forbidden");
  if (profile.role !== "workshop" && profile.role !== "rr_admin" && tpl.workshop_id && !tpl.accepted_at) redirect("/checklists?error=forbidden");

  const initialFields = (tpl.checklist_template_fields ?? [])
    .filter((f) => isChecklistFieldType(f.field_type))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((f) => ({
      id: f.id,
      field_type: f.field_type as ChecklistFieldType,
      label: f.label,
      required: f.required,
      help_text: f.help_text ?? "",
      rating_max: ratingMax(f.config),
      // A field saved before defect rules existed simply has none.
      fail_when: (f.fail_when ?? "") as "" | "checked" | "unchecked" | "below" | "above",
      fail_threshold: figureBox(f.fail_threshold),
      fail_urgency: (f.fail_urgency ?? "limping") as "can_work" | "limping" | "stopped",
      fail_opens_job: f.fail_opens_job === true,
    }));

  return (
    <PageContainer>
      <PageHeader
        title={t("checklists.editTemplate", locale)}
        lead={t("checklists.builderHint", locale)}
        back={{ href: "/checklists", label: t("checklists.title", locale) }}
      />
      <Card>
        <ChecklistTemplateBuilder
          mode="edit"
          locale={locale}
          templateId={tpl.id}
          isGlobal={isGlobal}
          initialName={tpl.name}
          initialDescription={tpl.description ?? ""}
          initialMachineType={tpl.machine_type ?? ""}
          initialFields={initialFields}
        />
      </Card>
    </PageContainer>
  );
}
