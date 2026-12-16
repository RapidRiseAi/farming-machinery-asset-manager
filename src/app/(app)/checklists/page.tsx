import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { currentFarmId, requireProfile } from "@/lib/auth";
import { ownCopiesReplaceStarters } from "@/lib/checklists";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { typeLabel } from "@/lib/machine-options";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { ChecklistIcon, CopyIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteChecklistTemplate, duplicateChecklistTemplate } from "./actions";
import { num, relativeDate } from "@/lib/format";

type TemplateRow = {
  id: string;
  farm_id: string | null;
  name: string;
  description: string | null;
  machine_type: string | null;
  updated_at: string;
  checklist_template_fields: { id: string }[] | null;
};

type RecentRow = {
  id: string;
  machine_id: string;
  template_name: string;
  status: string;
  completed_at: string | null;
  created_at: string;
  machines: { name: string } | { name: string }[] | null;
};

type SP = { error?: string; saved?: string };

function machineName(r: RecentRow): string {
  const m = Array.isArray(r.machines) ? r.machines[0] : r.machines;
  return m?.name ?? "-";
}

export default async function ChecklistsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const canManageFarm = ["owner", "manager", "mechanic"].includes(profile.role);
  const isAdmin = profile.role === "rr_admin";
  const canCreate = canManageFarm || isAdmin;
  // Filling one in is for the people who check the vehicles (the same roles as
  // /machines/[id]/checklists/new). It used to be reachable only from a machine's own page,
  // and the founder could not find it from here (10 December 2026).
  const canFill = ["owner", "manager", "mechanic", "workshop", "operator"].includes(profile.role);

  const supabase = await createClient();
  const farmId = canFill && profile.role !== "workshop" ? await currentFarmId(profile) : null;
  let recentQ = supabase
    .from("checklist_instances")
    .select("id, machine_id, template_name, status, completed_at, created_at, machines!checklist_instances_machine_fk(name)")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(8);
  if (farmId) recentQ = recentQ.eq("farm_id", farmId);
  // A failed read would say "no templates yet" (and hide what was filled in).
  const [tplRes, recentRes] = await Promise.all([
    supabase
      .from("checklist_templates")
      .select("id, farm_id, name, description, machine_type, updated_at, checklist_template_fields!checklist_template_fields_template_fk(id)")
      .is("deleted_at", null)
      .is("checklist_template_fields.deleted_at", null)
      .order("name"),
    canFill ? recentQ : Promise.resolve({ data: [], error: null }),
  ]);
  // The business's own copy of a starter replaces it (ownCopiesReplaceStarters): two lists with
  // one name were filled in the wrong way round on 12 Dec 2026.
  const templates = ownCopiesReplaceStarters((must(tplRes, "checklists:templates") as TemplateRow[] | null) ?? [], profile.role === "workshop" ? "any" : farmId);
  const recent = (must(recentRes, "checklists:recent") as RecentRow[] | null) ?? [];

  // A global row is editable only by RR admin; a farm row by that farm's crew (RLS also enforces).
  const canEditRow = (tpl: TemplateRow) => (tpl.farm_id == null ? isAdmin : canManageFarm);

  const closeLabel = t("ui.close", locale);

  return (
    <PageContainer>
      {/* The New template link was once a hand-rolled copy of the primary button whose
          `py-2` made it about 36px tall. `buttonVariants` carries the 48px phone floor. */}
      <PageHeader
        title={t("checklists.title", locale)}
        lead={t("checklists.subtitle", locale)}
        infoKey="checklists"
        locale={locale}
        actions={
          canFill || canCreate ? (
            <>
              {canFill ? (
                <Link href="/checklists/fill" className={buttonVariants({ variant: "primary" })}>
                  <ChecklistIcon className="text-lg" />
                  {t("checklists.fillButton", locale)}
                </Link>
              ) : null}
              {canCreate ? (
                <Link href="/checklists/new" className={buttonVariants({ variant: canFill ? "secondary" : "primary" })}>
                  <PlusIcon className="text-lg" />
                  {t("checklists.newTemplate", locale)}
                </Link>
              ) : null}
            </>
          ) : undefined
        }
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      {/* A partner fills in the business's checklists but does not write them (16 Dec 2026: the
          founder, signed in as a partner, looked for Create and found only Fill in). */}
      <Flash tone="info" message={profile.role === "workshop" ? t("checklists.partnerFillsOnly", locale) : undefined} />

      {recent.length > 0 ? (
        <section aria-labelledby="checklists-recent" data-span="full">
          <h2 id="checklists-recent" className="section-mark text-lg font-bold tracking-tight text-ink">
            {t("checklists.recentTitle", locale)}
          </h2>
          <ul className="mt-3 flex flex-col divide-y divide-sand-100 rounded-2xl border border-sand-200 bg-surface px-4">
            {recent.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/machines/${r.machine_id}/checklists/${r.id}`}
                  className="focus-ring flex min-h-[56px] items-center gap-3 rounded py-2.5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-sand-900">{r.template_name}</span>
                    <span className="block truncate text-sm text-sand-500">
                      {machineName(r)} · {relativeDate(r.completed_at ?? r.created_at, locale)}
                    </span>
                  </span>
                  <Badge tone={r.status === "draft" ? "warning" : "ok"}>
                    {r.status === "draft" ? t("checklists.statusDraft", locale) : t("checklists.statusCompleted", locale)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canFill && recent.length > 0 && templates.length > 0 ? (
        <h2 className="section-mark text-lg font-bold tracking-tight text-ink">{t("checklists.templatesTitle", locale)}</h2>
      ) : null}

      {templates.length === 0 ? (
        <Card>
          <EmptyState
            title={t("checklists.empty", locale)}
            hint={canCreate ? t("checklists.emptyHint", locale) : undefined}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {templates.map((tpl) => {
            const fieldCount = (tpl.checklist_template_fields ?? []).length;
            const editable = canEditRow(tpl);
            // A template this person cannot edit (the shared library, for a farm) can
            // still be copied into their own farm and changed there.
            const copyable = !editable && canCreate;
            return (
              <Card key={tpl.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="min-w-0 break-words font-semibold text-sand-900">
                        {editable ? (
                          <Link
                            href={`/checklists/${tpl.id}/edit`}
                            className="focus-ring rounded hover:underline"
                          >
                            {tpl.name}
                          </Link>
                        ) : (
                          tpl.name
                        )}
                      </h2>
                      <Badge tone={tpl.farm_id == null ? "info" : "neutral"}>
                        {tpl.farm_id == null ? t("checklists.scopeGlobal", locale) : t("checklists.scopeFarm", locale)}
                      </Badge>
                      {tpl.machine_type ? <Badge tone="neutral">{typeLabel(tpl.machine_type, locale)}</Badge> : null}
                    </div>
                    {tpl.description ? <p className="mt-1 text-sm text-sand-600">{tpl.description}</p> : null}
                    <p className="mt-1 text-xs text-sand-500">
                      {t("checklists.fieldCount", locale).replace("{n}", num(fieldCount))} ·{" "}
                      {t("checklists.updated", locale)} {relativeDate(tpl.updated_at, locale)}
                    </p>
                    {/* The everyday buttons in sight (12 Dec 2026: on a computer the founder could not
                        find how to edit a template, it sat behind the "..." alone). */}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {canFill && fieldCount > 0 ? (
                        <Link
                          href={`/checklists/fill?template=${tpl.id}`}
                          className={buttonVariants({ variant: "secondary", size: "sm" })}
                        >
                          <ChecklistIcon />
                          {t("checklists.fillIn", locale)}
                        </Link>
                      ) : null}
                      {editable ? (
                        <Link href={`/checklists/${tpl.id}/edit`} className={buttonVariants({ variant: "ghost", size: "sm" })} data-template-edit="">
                          <EditIcon />
                          {t("checklists.editTemplate", locale)}
                        </Link>
                      ) : copyable ? (
                        <form action={duplicateChecklistTemplate}>
                          <input type="hidden" name="id" value={tpl.id} />
                          <SubmitButton variant="ghost" size="sm" leftIcon={<CopyIcon />}>
                            {t("checklists.copyToEdit", locale)}
                          </SubmitButton>
                        </form>
                      ) : null}
                    </div>
                  </div>
                  {/* Every action on this template behind one button, titled with it.
                      These were three loose buttons, one of them 32px tall. */}
                  {editable ? (
                    <ActionMenu
                      title={tpl.name}
                      label={t("common.actions", locale)}
                      closeLabel={closeLabel}
                    >
                      <Link href={`/checklists/${tpl.id}/edit`} className={menuItemClass()}>
                        {t("common.edit", locale)}
                      </Link>
                      <form action={duplicateChecklistTemplate}>
                        <input type="hidden" name="id" value={tpl.id} />
                        <SubmitButton look="menuItem" leftIcon={<CopyIcon />}>
                          {t("checklists.duplicate", locale)}
                        </SubmitButton>
                      </form>
                      <ConfirmDialog
                        action={deleteChecklistTemplate}
                        triggerLook="menuItem"
                        triggerIcon={<TrashIcon />}
                        triggerLabel={t("common.delete", locale)}
                        title={t("confirm.deleteChecklistTemplateTitle", locale).replace("{template}", tpl.name)}
                        intro={t("confirm.deleteChecklistTemplateIntro", locale)}
                        consequencesTitle={t("confirm.whatHappens", locale)}
                        consequences={[
                          t("confirm.deleteChecklistTemplateEffect1", locale),
                          t("confirm.deleteChecklistTemplateEffect2", locale),
                        ]}
                        footnote={t("confirm.softDeleteNote", locale)}
                        confirmLabel={t("confirm.deleteChecklistTemplateYes", locale)}
                        cancelLabel={t("confirm.keepIt", locale)}
                        closeLabel={closeLabel}
                      >
                        <input type="hidden" name="id" value={tpl.id} />
                      </ConfirmDialog>
                    </ActionMenu>
                  ) : copyable ? (
                    <ActionMenu
                      title={tpl.name}
                      label={t("common.actions", locale)}
                      closeLabel={closeLabel}
                    >
                      <form action={duplicateChecklistTemplate}>
                        <input type="hidden" name="id" value={tpl.id} />
                        <SubmitButton look="menuItem" leftIcon={<CopyIcon />}>
                          {t("checklists.copyToFarm", locale)}
                        </SubmitButton>
                      </form>
                    </ActionMenu>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
