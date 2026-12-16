import Link from "next/link";
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/errors";
import { currentFarmId, requireProfile } from "@/lib/auth";
import { awaitingAcceptance, ownCopiesReplaceStarters, usableBy } from "@/lib/checklists";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t, type Lang } from "@/lib/i18n";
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
import { CheckIcon, ChecklistIcon, CopyIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { acceptPartnerChecklist, deleteChecklistTemplate, duplicateChecklistTemplate } from "./actions";
import { num, relativeDate } from "@/lib/format";

type Named = { name: string } | { name: string }[] | null;

type TemplateRow = {
  id: string;
  farm_id: string | null;
  workshop_id: string | null;
  accepted_at: string | null;
  name: string;
  description: string | null;
  machine_type: string | null;
  updated_at: string;
  checklist_template_fields: { id: string; label: string; sort_order: number; field_type: string }[] | null;
  workshops: Named;
  farms: Named;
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

type SP = { error?: string; saved?: string; accepted?: string };

function one(v: Named): string | null {
  const row = Array.isArray(v) ? v[0] : v;
  return row?.name ?? null;
}

function machineName(r: RecentRow): string {
  const m = Array.isArray(r.machines) ? r.machines[0] : r.machines;
  return m?.name ?? "-";
}

export default async function ChecklistsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const isPartner = profile.role === "workshop";
  const canManageFarm = ["owner", "manager", "mechanic"].includes(profile.role);
  const isAdmin = profile.role === "rr_admin";
  // A partner writes checklists too, for a business it works for (20261216110000).
  const canCreate = canManageFarm || isAdmin || isPartner;
  const canAccept = ["owner", "manager"].includes(profile.role) || isAdmin;
  // Filling one in is for the people who check the vehicles (the same roles as
  // /machines/[id]/checklists/new). It used to be reachable only from a machine's own page,
  // and the founder could not find it from here (10 December 2026).
  const canFill = ["owner", "manager", "mechanic", "workshop", "operator"].includes(profile.role);

  const supabase = await createClient();
  const farmId = canFill && !isPartner ? await currentFarmId(profile) : null;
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
      .select(
        "id, farm_id, workshop_id, accepted_at, name, description, machine_type, updated_at, " +
          "checklist_template_fields!checklist_template_fields_template_fk(id, label, sort_order, field_type), " +
          "workshops!checklist_templates_workshop_id_fkey(name), farms!checklist_templates_farm_id_fkey(name)",
      )
      .is("deleted_at", null)
      .is("checklist_template_fields.deleted_at", null)
      .order("name")
      .limit(500),
    canFill ? recentQ : Promise.resolve({ data: [], error: null }),
  ]);
  // The business's own copy of a starter replaces it (ownCopiesReplaceStarters): two lists with
  // one name were filled in the wrong way round on 12 Dec 2026.
  const all = ownCopiesReplaceStarters(
    (must(tplRes, "checklists:templates") as unknown as TemplateRow[] | null) ?? [],
    isPartner ? "any" : farmId,
  );
  // A partner's checklist the business has not accepted is shown to the business on its own, to
  // accept or remove; the partner that wrote it uses it like any other (usableBy).
  const fromPartners = isPartner ? [] : all.filter(awaitingAcceptance);
  const templates = usableBy(all, isPartner ? profile.workshop_id : null);
  const recent = (must(recentRes, "checklists:recent") as RecentRow[] | null) ?? [];

  // A global row is editable only by RR admin; a farm row by that farm's crew (RLS also enforces);
  // a partner's own row by that partner until the business accepts it.
  const ownPartnerDraft = (tpl: TemplateRow) => isPartner && tpl.workshop_id === profile.workshop_id && !tpl.accepted_at;
  const canEditRow = (tpl: TemplateRow) =>
    tpl.farm_id == null ? isAdmin : isPartner ? ownPartnerDraft(tpl) : canManageFarm && !awaitingAcceptance(tpl);

  const closeLabel = t("ui.close", locale);
  const success = sp.accepted ? t("checklists.partnerAccepted", locale) : sp.saved ? t("ui.saved", locale) : undefined;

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
      <Flash tone="success" message={success} />
      {/* A partner fills in the business's checklists and writes its own for a business, flagged
          as the partner's until the business accepts it (16 Dec 2026, the founder's ask). */}
      <Flash tone="info" message={isPartner ? t("checklists.partnerCanWrite", locale) : undefined} />

      {fromPartners.length > 0 ? (
        <section aria-labelledby="checklists-partners" data-span="full" className="flex flex-col gap-3">
          <div>
            <h2 id="checklists-partners" className="section-mark text-lg font-bold tracking-tight text-ink">
              {t("checklists.fromPartnersTitle", locale)}
            </h2>
            <p className="mt-1 text-sm text-ink-muted">{t("checklists.fromPartnersLead", locale)}</p>
          </div>
          {fromPartners.map((tpl) => (
            <Card key={tpl.id} className="border-l-4 border-l-brand-300">
              <TemplateSummary tpl={tpl} locale={locale} badge={
                <Badge tone="info">{t("checklists.madeBy", locale).replace("{partner}", one(tpl.workshops) ?? t("checklists.aPartner", locale))}</Badge>
              } />
              <ol className="mt-3 flex flex-col gap-1 rounded-xl bg-sand-50 px-3 py-2 text-sm text-ink">
                {(tpl.checklist_template_fields ?? [])
                  .slice()
                  .sort((a, b) => a.sort_order - b.sort_order)
                  .map((f) => (
                    <li key={f.id} className={f.field_type === "section_break" ? "pt-1 font-semibold" : "flex gap-2"}>
                      {f.field_type === "section_break" ? f.label : (<><span aria-hidden className="text-ink-muted">·</span>{f.label}</>)}
                    </li>
                  ))}
              </ol>
              {canAccept ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <form action={acceptPartnerChecklist}>
                    <input type="hidden" name="id" value={tpl.id} />
                    <SubmitButton size="sm" leftIcon={<CheckIcon />}>
                      {t("checklists.acceptPartner", locale)}
                    </SubmitButton>
                  </form>
                  <ConfirmDialog
                    action={deleteChecklistTemplate}
                    triggerVariant="ghost"
                    triggerSize="sm"
                    triggerIcon={<TrashIcon />}
                    triggerLabel={t("checklists.removePartner", locale)}
                    title={t("confirm.deleteChecklistTemplateTitle", locale).replace("{template}", tpl.name)}
                    intro={t("checklists.removePartnerIntro", locale)}
                    confirmLabel={t("checklists.removePartner", locale)}
                    cancelLabel={t("confirm.keepIt", locale)}
                    closeLabel={closeLabel}
                  >
                    <input type="hidden" name="id" value={tpl.id} />
                  </ConfirmDialog>
                </div>
              ) : (
                <p className="mt-3 text-sm text-ink-muted">{t("checklists.ownerAccepts", locale)}</p>
              )}
            </Card>
          ))}
        </section>
      ) : null}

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

      {(canFill && recent.length > 0 && templates.length > 0) || fromPartners.length > 0 ? (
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
            const copyable = !editable && canCreate && !isPartner;
            const partnerName = one(tpl.workshops) ?? t("checklists.aPartner", locale);
            const badge = tpl.farm_id == null ? (
              <Badge tone="info">{t("checklists.scopeGlobal", locale)}</Badge>
            ) : tpl.workshop_id && isPartner && tpl.workshop_id === profile.workshop_id ? (
              tpl.accepted_at ? (
                <Badge tone="ok">{t("checklists.yoursAccepted", locale)}</Badge>
              ) : (
                <Badge tone="warning">{t("checklists.yoursWaiting", locale)}</Badge>
              )
            ) : tpl.workshop_id ? (
              <Badge tone="info">{t("checklists.madeBy", locale).replace("{partner}", partnerName)}</Badge>
            ) : (
              <Badge tone="neutral">{t("checklists.scopeFarm", locale)}</Badge>
            );
            return (
              <Card key={tpl.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <TemplateSummary
                      tpl={tpl}
                      locale={locale}
                      badge={badge}
                      href={editable ? `/checklists/${tpl.id}/edit` : undefined}
                      business={isPartner ? one(tpl.farms) : null}
                    />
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
                      {isPartner ? null : (
                        <form action={duplicateChecklistTemplate}>
                          <input type="hidden" name="id" value={tpl.id} />
                          <SubmitButton look="menuItem" leftIcon={<CopyIcon />}>
                            {t("checklists.duplicate", locale)}
                          </SubmitButton>
                        </form>
                      )}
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

/** A template's name, badges, description and size: the same on every list. */
function TemplateSummary({
  tpl,
  locale,
  badge,
  href,
  business,
}: {
  tpl: TemplateRow;
  locale: Lang;
  badge: ReactNode;
  href?: string;
  business?: string | null;
}) {
  const fieldCount = (tpl.checklist_template_fields ?? []).length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words font-semibold text-sand-900">
          {href ? (
            <Link href={href} className="focus-ring rounded hover:underline">
              {tpl.name}
            </Link>
          ) : (
            tpl.name
          )}
        </h3>
        {badge}
        {tpl.machine_type ? <Badge tone="neutral">{typeLabel(tpl.machine_type, locale)}</Badge> : null}
      </div>
      {business ? <p className="mt-1 text-sm font-medium text-ink">{t("checklists.forBusiness", locale).replace("{business}", business)}</p> : null}
      {tpl.description ? <p className="mt-1 text-sm text-sand-600">{tpl.description}</p> : null}
      <p className="mt-1 text-xs text-sand-500">
        {t("checklists.fieldCount", locale).replace("{n}", num(fieldCount))} · {t("checklists.updated", locale)}{" "}
        {relativeDate(tpl.updated_at, locale)}
      </p>
    </>
  );
}
