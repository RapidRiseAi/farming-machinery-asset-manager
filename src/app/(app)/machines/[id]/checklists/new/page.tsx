import { notFound, redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, soft } from "@/lib/supabase/must";
import { t, type Lang } from "@/lib/i18n";
import { lastReadingLine, localDay, todayLocal, whenText } from "@/lib/format";
import { shiftDay } from "@/lib/days";
import {
  firstChecklist, isChecklistFieldType, openAnswers, ownCopiesReplaceStarters, usableBy,
  type ChecklistFieldType, type FailRule, type OpenAnswer,
} from "@/lib/checklists";
import { signChecklistPhotos } from "@/lib/checklist-media";
import { figureBox } from "@/lib/typed-number";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { withTab } from "@/components/ui/tabs-url";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { checklistOutcome } from "@/components/checklists/outcome";
import { ChecklistForm, type ChecklistDraft, type FormTemplate } from "@/components/checklists/checklist-form";
import { isUuid } from "@/lib/ids";
import { inReadersWords, starterText } from "@/lib/checklist-starters";

type Machine = { id: string; farm_id: string; name: string; type: string; meter_type: string; current_reading: number | null; current_reading_date: string | null };
type FieldRow = { id: string; sort_order: number; field_type: string; label: string; required: boolean; help_text: string | null; config: Record<string, unknown> | null } & FailRule;
type TplRow = { id: string; farm_id: string | null; workshop_id: string | null; accepted_at: string | null; name: string; description: string | null; machine_type: string | null; checklist_template_fields: FieldRow[] | null };
type Unfinished = {
  id: string; machine_id: string; template_id: string | null; template_name: string; status: string; meter_reading: number | null; notes: string | null;
  checklist_instance_values: (OpenAnswer & { sort_order: number })[] | null;
};

type Filled = {
  id: string; template_id: string | null; template_name: string; status: string; performed_by: string | null; created_at: string;
  users: { name: string } | { name: string }[] | null;
};

/** An unfinished checklist older than this is history: the vehicle has been checked again since. */
const UNFINISHED_DAYS = 3;

const TEMPLATE_COLUMNS =
  "id, farm_id, workshop_id, accepted_at, name, description, machine_type, checklist_template_fields!checklist_template_fields_template_fk(id, sort_order, field_type, label, required, help_text, config, fail_when, fail_threshold)";

/** A ready-made one is asked, and kept, in the words of the person filling it in. */
const toForm = (r: TplRow, locale: Lang): FormTemplate => ({
  id: r.id,
  name: inReadersWords(r, locale).name,
  description: inReadersWords(r, locale).description,
  fields: (r.checklist_template_fields ?? [])
    .filter((f): f is FieldRow & { field_type: ChecklistFieldType } => isChecklistFieldType(f.field_type))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((f) => ({
      id: f.id,
      sort_order: f.sort_order,
      field_type: f.field_type,
      label: r.farm_id == null ? starterText(f.label, locale) : f.label,
      required: f.required,
      help_text: r.farm_id == null ? starterText(f.help_text, locale) : f.help_text,
      config: f.config,
      fail_when: f.fail_when,
      fail_threshold: f.fail_threshold,
    })),
});

/**
 * Filling in a checklist on one vehicle: a new one, or with `?draft=` one that was kept to finish later, by whoever has
 * the vehicle in front of them now.
 */
export default async function NewMachineChecklistPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ template?: string; draft?: string }>;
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

  let templates: FormTemplate[] = [];
  let first: string | undefined;
  let draft: ChecklistDraft | undefined;
  let unfinished: { id: string; template_name: string; created_at: string; who: string | null } | undefined;

  if (sp.draft && isUuid(sp.draft)) {
    const open = must(await supabase
      .from("checklist_instances")
      .select("id, machine_id, template_id, template_name, status, meter_reading, notes, checklist_instance_values!checklist_instance_values_instance_fk(id, template_field_id, sort_order, field_type, label, value_text, notes, attachment_id)")
      .eq("id", sp.draft)
      .eq("machine_id", machine.id)
      .is("deleted_at", null)
      .is("checklist_instance_values.deleted_at", null)
      .maybeSingle(), "checklist-new:draft") as Unfinished | null;
    if (!open) notFound();
    // Finished in the meantime, by this person on another screen or by somebody else: there it is.
    if (open.status !== "draft") redirect(`/machines/${machine.id}/checklists/${open.id}`);
    const said = [...(open.checklist_instance_values ?? [])].sort((a, b) => a.sort_order - b.sort_order);
    // Its own checklist, whatever else fits this vehicle by now. Removed since, its answers still say what it asked.
    const own = open.template_id
      ? (must(await supabase
          .from("checklist_templates")
          .select(TEMPLATE_COLUMNS)
          .eq("id", open.template_id)
          .is("deleted_at", null)
          .is("checklist_template_fields.deleted_at", null)
          .maybeSingle(), "checklist-new:draft-template") as TplRow | null)
      : null;
    const form: FormTemplate = own ? toForm(own, locale) : {
      id: open.template_id ?? "",
      name: open.template_name,
      description: null,
      fields: said
        .filter((v): v is typeof v & { field_type: ChecklistFieldType } => isChecklistFieldType(v.field_type))
        .map((v) => ({
          id: v.id, asked_id: v.template_field_id, sort_order: v.sort_order, field_type: v.field_type, label: v.label,
          required: false, help_text: null, config: null, fail_when: null, fail_threshold: null,
        })),
    };
    const { answers, notes, photos } = openAnswers(said, own ? form.fields : null);
    const taken = Object.entries(photos);
    const paths = new Map(
      taken.length > 0
        ? ((must(await supabase.from("attachments").select("id, storage_path").in("id", taken.map(([, a]) => a)).is("deleted_at", null), "checklist-new:draft-photos") ?? []) as { id: string; storage_path: string | null }[])
            .map((a) => [a.id, a.storage_path] as const)
        : [],
    );
    const urls = await signChecklistPhotos(supabase, taken.map(([, a]) => paths.get(a) ?? null));
    draft = {
      id: open.id,
      answers,
      notes,
      photos: Object.fromEntries(taken.flatMap(([question, attachmentId], i) => (paths.has(attachmentId) ? [[question, { url: urls[i], attachmentId }]] : []))),
      meterReading: figureBox(open.meter_reading),
      overallNotes: open.notes ?? "",
    };
    templates = [form];
    first = form.id;
  } else {
    // Templates usable for this machine: global (farm_id null via RLS) + own-farm, whose
    // machine_type matches the machine or is unset (any type). Mirrors the service-template
    // load on the machine detail page.
    const [listed, filled] = await Promise.all([
      supabase
        .from("checklist_templates")
        .select(TEMPLATE_COLUMNS)
        .is("deleted_at", null)
        .is("checklist_template_fields.deleted_at", null)
        .or(`machine_type.eq.${machine.type},machine_type.is.null`)
        .order("name"),
      supabase
        .from("checklist_instances")
        .select("id, template_id, template_name, status, performed_by, created_at, users!checklist_instances_performed_by_fkey(name)")
        .eq("machine_id", machine.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    // A failed read would offer no checklists to fill, as if the farm had none.
    const data = must(listed, "checklist-new:templates");
    // The business's own copy of a starter replaces it (ownCopiesReplaceStarters, 15 Dec 2026).
    // Only this machine's business's lists and the library: a partner working for several businesses
    // reads all of theirs. A partner's unaccepted list is offered to that partner only (20261216110000).
    const rows = usableBy(
      ownCopiesReplaceStarters(((data as TplRow[] | null) ?? []).filter((r) => r.farm_id == null || r.farm_id === machine.farm_id), machine.farm_id),
      profile.role === "workshop" ? profile.workshop_id : null,
    );
    // The ones for this type of vehicle first, then those for any.
    templates = [...rows.filter((r) => r.machine_type != null), ...rows.filter((r) => r.machine_type == null)].map((r) => toForm(r, locale));
    // Which one was used last only chooses where the form opens, and what is still unfinished is only offered.
    const last = (soft(filled, "checklist-new:last") ?? []) as unknown as Filled[];
    first = firstChecklist(templates.map((tpl) => tpl.id), { asked: sp.template, last, userId: profile.id });
    const since = shiftDay(todayLocal(), -UNFINISHED_DAYS);
    const open = last.find((r) => r.status === "draft" && localDay(r.created_at) >= since);
    if (open) unfinished = { ...open, who: (Array.isArray(open.users) ? open.users[0] : open.users)?.name ?? null };
  }

  return (
    <PageContainer size="narrow">
      <PageHeader
        back={{ href: withTab(`/machines/${machine.id}`, "history"), label: machine.name }}
        title={t("checklists.fillTitle", locale)}
        meta={machine.name}
      />
      {/* "Finish later" is only worth something when the next person at the vehicle sees it waiting. */}
      {unfinished ? (
        <RowList>
          <LinkRow
            href={`/machines/${machine.id}/checklists/new?draft=${unfinished.id}`}
            title={t("checklists.carryOn", locale)}
            sub={unfinished.template_name}
            badges={checklistOutcome("draft", 0, locale)}
            meta={unfinished.who
              ? t("checklists.startedBy", locale).replace("{name}", () => unfinished.who ?? "").replace("{when}", whenText(unfinished.created_at, locale))
              : whenText(unfinished.created_at, locale)}
          />
        </RowList>
      ) : null}
      {/* Its own form for each one carried on with: "Carry on" is a tap on this same page, and without the key the empty
          form already standing here kept its own answers (none) and would have saved them as another checklist. */}
      <ChecklistForm
        key={draft?.id ?? "new"}
        machineId={machine.id}
        farmId={machine.farm_id}
        userId={profile.id}
        meterType={machine.meter_type}
        lastReading={lastReadingLine(machine.current_reading, machine.meter_type, machine.current_reading_date, locale)}
        backHref={profile.role === "operator" ? "/driver" : `/machines/${machine.id}`}
        templates={templates}
        initialTemplateId={first}
        asked={Boolean(sp.template) && first === sp.template}
        draft={draft}
        locale={locale}
        canCreateTemplates={["owner", "manager", "mechanic", "rr_admin"].includes(profile.role)}
      />
    </PageContainer>
  );
}
