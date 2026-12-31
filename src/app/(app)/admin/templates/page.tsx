import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { MACHINE_TYPES, TYPE_LABELS, defaultMeterFor } from "@/lib/machine-options";
import { createTemplate, updateTemplate, deleteTemplate } from "./actions";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PlusIcon, TrashIcon, EditIcon } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { num } from "@/lib/format";
import { RowHead } from "@/components/ui/row-head";

type Line = { task: string; interval_hours: number | null; interval_months: number | null };
type Template = { id: string; name: string; machine_type: string | null; lines: Line[] };

/** What this kind of vehicle's meter counts: a bakkie's 10 000 is kilometres, a tractor's 250 is hours. */
const unitOf = (type: string | null) => {
  if (!type) return "hours or km";
  const meter = defaultMeterFor(type);
  return meter === "km" ? "km" : meter === "hours" ? "hours" : "hours or km";
};

/** One line, read as a sentence: "every 250 hours or 12 months". */
const intervalText = (l: Line, unit: string): string => {
  const parts = [
    l.interval_hours != null ? `${num(l.interval_hours)} ${unit}` : null,
    l.interval_months != null ? `${num(l.interval_months)} month${l.interval_months === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return parts.length === 0 ? "no interval set" : `every ${parts.join(" or ")}`;
};

const LINES_HINT = "One task on each line: Task | hours or km | months. The first number counts what the vehicle's own meter counts: km for a bakkie or truck, hours for a tractor. Leave out a number that does not apply.";

const linesToText = (lines: Line[]) =>
  lines.map((l) => `${l.task} | ${l.interval_hours ?? ""} | ${l.interval_months ?? ""}`).join("\n");

export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  // The profile was discarded here, so this page had no locale to translate with.
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();

  // Global library templates (farm_id null).
  // A failed read showed "No global templates yet" and invited a duplicate library.
  const data = must(
    await supabase.from("service_templates").select("id, name, machine_type, lines").is("farm_id", null).is("deleted_at", null).order("name"),
    "admin-templates:list",
  );
  const templates = (data as Template[] | null) ?? [];

  const typeSelect = (id: string, def: string) => (
    <Select id={id} name="machine_type" defaultValue={def}>
      <option value="">Any vehicle</option>
      {MACHINE_TYPES.map((ty) => (
        <option key={ty} value={ty}>{TYPE_LABELS[ty]}</option>
      ))}
    </Select>
  );

  const newTemplate = (
    <DialogForm
      trigger="New template"
      triggerIcon={<PlusIcon />}
      title="New template"
      description="Every business can put it on a vehicle."
      closeLabel="Close"
    >
      <form action={createTemplate}>
        <DialogFields>
          <Field label="Name" htmlFor="tpl-name" required><Input id="tpl-name" name="name" required placeholder="Tractor, standard" /></Field>
          <Field label="Kind of vehicle" htmlFor="tpl-type">{typeSelect("tpl-type", "")}</Field>
          <div className="sm:col-span-2">
            <Field label="Tasks" htmlFor="tpl-lines" hint={LINES_HINT} required>
              <Textarea id="tpl-lines" name="lines" required rows={5} placeholder={"Engine oil + filter | 250 | 12\nHydraulic service | 500 | 24"} />
            </Field>
          </div>
        </DialogFields>
        <DialogActions cancelLabel="Cancel">
          <SubmitButton>Create template</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="default">
      <PageHeader
        title={t("nav.adminTemplates", locale)}
        meta={templates.length > 0 ? `${num(templates.length)} template${templates.length === 1 ? "" : "s"}` : undefined}
        lead="Any business can put one of these on a vehicle, so its service plan starts filled in."
        locale={locale}
        actions={newTemplate}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      {templates.length === 0 ? (
        <EmptyState title="No templates yet" hint="Add the tasks a service of a kind of vehicle needs, once, for every business." />
      ) : (
        <ul className="flex flex-col gap-3">
          {templates.map((tpl) => (
            <li key={tpl.id}>
              <Card>
                {/* Edit and delete, behind one button, like every other row in the
                    product. It was a `<details>` holding a three-field form plus the
                    delete, so each template shipped its editor to keep it hidden. */}
                <RowHead
                  menu={
                  <ActionMenu
                    title={tpl.name}
                    label={`Actions for ${tpl.name}`}
                    closeLabel="Close"
                  >
                    <DialogForm
                      triggerLook="menuItem" triggerIcon={<EditIcon />}
                      trigger="Edit"
                      title="Edit template"
                      description={tpl.name}
                      closeLabel="Close"
                    >
                      <form action={updateTemplate}>
                        <input type="hidden" name="id" value={tpl.id} />
                        <DialogFields>
                          <Field label="Name" htmlFor={`n-${tpl.id}`} required><Input id={`n-${tpl.id}`} name="name" required defaultValue={tpl.name} /></Field>
                          <Field label="Kind of vehicle" htmlFor={`t-${tpl.id}`}>{typeSelect(`t-${tpl.id}`, tpl.machine_type ?? "")}</Field>
                          <div className="sm:col-span-2">
                            <Field label="Tasks" htmlFor={`l-${tpl.id}`} hint={LINES_HINT} required>
                              <Textarea id={`l-${tpl.id}`} name="lines" required rows={6} defaultValue={linesToText(tpl.lines ?? [])} />
                            </Field>
                          </div>
                        </DialogFields>
                        <DialogActions cancelLabel="Cancel">
                          <SubmitButton variant="primary">Save</SubmitButton>
                        </DialogActions>
                      </form>
                    </DialogForm>

                    <ConfirmDialog
                      action={deleteTemplate}
                      triggerLook="menuItem"
                      triggerIcon={<TrashIcon />}
                      triggerLabel="Delete template"
                      title={`Delete the “${tpl.name}” service template?`}
                      intro="Every business can use this template."
                      consequencesTitle="What happens when you press it"
                      consequences={[
                        "No business can put it on a vehicle again",
                        "Vehicles that already have it keep their service plans",
                      ]}
                      footnote="Nothing is really erased, it stops showing in the library and stays in the history."
                      confirmLabel="Yes, delete the template"
                      cancelLabel="Never mind"
                      closeLabel="Close"
                    >
                      <input type="hidden" name="id" value={tpl.id} />
                    </ConfirmDialog>
                  </ActionMenu>
                  }
                >
                  <h2 className="break-words font-semibold text-ink">{tpl.name}</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">For: {tpl.machine_type ? TYPE_LABELS[tpl.machine_type] ?? tpl.machine_type : "any vehicle"}</p>
                </RowHead>
                    {(tpl.lines ?? []).length === 0 ? (
                      <p className="mt-1 text-sm text-sand-500">No tasks yet.</p>
                    ) : (
                      <ul className="mt-2 flex flex-col gap-1 text-sm">
                        {(tpl.lines ?? []).map((l, i) => (
                          <li key={i} className="flex flex-wrap justify-between gap-x-3">
                            <span className="min-w-0 break-words text-sand-900">{l.task}</span>
                            <span className="tnum text-sand-500">{intervalText(l, unitOf(tpl.machine_type))}</span>
                          </li>
                        ))}
                      </ul>
                    )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
