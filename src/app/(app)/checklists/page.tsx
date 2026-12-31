import Link from "next/link";
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/errors";
import { currentFarmId, requireProfileHere } from "@/lib/auth";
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
import { CheckIcon, ChecklistIcon, CopyIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { acceptPartnerChecklist, deleteChecklistTemplate, duplicateChecklistTemplate } from "./actions";
import { countLabel, relativeDate } from "@/lib/format";
import { keepWords } from "@/components/ui/keep-words";
import { LinkRow, RowList, ListHeading } from "@/components/ui/link-row";
import { checklistOutcome, problemsReported } from "@/components/checklists/outcome";
import { InfoTip } from "@/components/ui/info-tip";
import { inReadersWords } from "@/lib/checklist-starters";

type Named = { name: string } | { name: string }[] | null;

type TemplateRow = {
  id: string;
  farm_id: string | null;
  workshop_id: string | null;
  accepted_at: string | null;
  name: string;
  description: string | null;
  machine_type: string | null;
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
  machines: Named;
  users: Named;
};

type SP = { error?: string; saved?: string; accepted?: string };

function one(v: Named): string | null {
  const row = Array.isArray(v) ? v[0] : v;
  return row?.name ?? null;
}

/** How many answers it asks for: a heading asks for none. */
const questions = (tpl: TemplateRow, locale: Lang) =>
  countLabel((tpl.checklist_template_fields ?? []).filter((f) => f.field_type !== "section_break").length, "checklists.questionsOne", "checklists.fieldCount", locale);

export default async function ChecklistsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const profile = await requireProfileHere();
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
  /** A driver comes to fill one in: nothing here to change or copy. */
  const onlyFills = profile.role === "operator";

  const supabase = await createClient();
  const farmId = canFill && !isPartner ? await currentFarmId(profile) : null;
  let recentQ = supabase
    .from("checklist_instances")
    .select("id, machine_id, template_name, status, completed_at, created_at, machines!checklist_instances_machine_fk(name), users!checklist_instances_performed_by_fkey(name)")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(8);
  if (farmId) recentQ = recentQ.eq("farm_id", farmId);
  // A failed read would say "no templates yet" (and hide what was filled in).
  const [tplRes, recentRes, typesRes] = await Promise.all([
    supabase
      .from("checklist_templates")
      .select(
        "id, farm_id, workshop_id, accepted_at, name, description, machine_type, " +
          "checklist_template_fields!checklist_template_fields_template_fk(id, label, sort_order, field_type), " +
          "workshops!checklist_templates_workshop_id_fkey(name), farms!checklist_templates_farm_id_fkey(name)",
      )
      .is("deleted_at", null)
      .is("checklist_template_fields.deleted_at", null)
      .order("name")
      .limit(500),
    canFill ? recentQ : Promise.resolve({ data: [], error: null }),
    // A driver sees the checklists for the vehicles they drive, not one for a kind they never touch.
    onlyFills
      ? supabase.from("machines").select("type").is("deleted_at", null).not("status", "in", "(retired,sold)").limit(500)
      : Promise.resolve({ data: null, error: null }),
  ]);
  // The business's own copy of a starter replaces it (ownCopiesReplaceStarters): two lists with
  // one name were filled in the wrong way round on 12 Dec 2026.
  const all = ownCopiesReplaceStarters(
    (must(tplRes, "checklists:templates") as unknown as TemplateRow[] | null) ?? [],
    isPartner ? "any" : farmId,
  ).map((tpl) => inReadersWords(tpl, locale));
  // A partner's checklist the business has not accepted is shown to the business on its own, to
  // accept or remove; the partner that wrote it uses it like any other (usableBy).
  const fromPartners = isPartner ? [] : all.filter(awaitingAcceptance);
  const drives = must(typesRes, "checklists:vehicles") as { type: string | null }[] | null;
  const templates = usableBy(all, isPartner ? profile.workshop_id : null)
    .filter((tpl) => !drives || (tpl.machine_type == null ? drives.length > 0 : drives.some((m) => m.type === tpl.machine_type)));
  const recent = (must(recentRes, "checklists:recent") as unknown as RecentRow[] | null) ?? [];
  const problems = await problemsReported(supabase, recent.map((r) => r.id));
  // With no checklist there is nothing to fill in: the first step is to make one.
  const offerFill = canFill && templates.length > 0;

  // A global row is editable only by RR admin; a farm row by that farm's crew (RLS also enforces);
  // a partner's own row by that partner until the business accepts it.
  const ownPartnerDraft = (tpl: TemplateRow) => isPartner && tpl.workshop_id === profile.workshop_id && !tpl.accepted_at;
  const canEditRow = (tpl: TemplateRow) =>
    tpl.farm_id == null ? isAdmin : isPartner ? ownPartnerDraft(tpl) : canManageFarm && !awaitingAcceptance(tpl);

  const closeLabel = t("ui.close", locale);
  const success = sp.accepted ? t("checklists.partnerAccepted", locale) : sp.saved ? t("ui.saved", locale) : undefined;

  return (
    <PageContainer>
      <PageHeader
        title={t("checklists.title", locale)}
        lead={t("checklists.subtitle", locale)}
        infoKey="checklists"
        locale={locale}
        actions={
          offerFill || canCreate ? (
            <>
              {offerFill ? (
                <Link href="/checklists/fill" className={buttonVariants({ variant: "primary" })}>
                  <ChecklistIcon className="text-lg" />
                  {t("checklists.fillButton", locale)}
                </Link>
              ) : null}
              {canCreate ? (
                <Link href="/checklists/new" className={buttonVariants({ variant: offerFill ? "secondary" : "primary" })}>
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

      {fromPartners.length > 0 ? (
        <section aria-labelledby="checklists-partners" data-span="full" className="flex flex-col gap-3">
          <div>
            <ListHeading id="checklists-partners">
              {t("checklists.fromPartnersTitle", locale)}
            </ListHeading>
            <p className="mt-1 text-sm text-ink-muted">{t("checklists.fromPartnersLead", locale)}</p>
          </div>
          {fromPartners.map((tpl) => (
            <Card key={tpl.id} className="border-l-4 border-l-brand-300">
              <TemplateWords tpl={tpl} locale={locale} badge={
                <Badge tone="info">{t("checklists.madeBy", locale).replace("{partner}", () => one(tpl.workshops) ?? t("checklists.aPartner", locale))}</Badge>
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
          <ListHeading id="checklists-recent">
            {t("checklists.recentTitle", locale)}
          </ListHeading>
          <RowList className="mt-3">
            {recent.map((r) => (
              <LinkRow
                key={r.id}
                href={`/machines/${r.machine_id}/checklists/${r.id}`}
                // Which vehicle it was is the question here; the checklist's name is the same down the whole list.
                title={one(r.machines) ?? r.template_name}
                sub={one(r.machines) ? r.template_name : undefined}
                badges={checklistOutcome(r.status, problems.get(r.id) ?? 0, locale)}
                meta={[relativeDate(r.completed_at ?? r.created_at, locale), one(r.users)].filter(Boolean).join(" · ")}
              />
            ))}
          </RowList>
        </section>
      ) : null}

      <section data-span="full" className="flex flex-col gap-3">
      {isPartner ? (
        // A partner fills in the business's checklists and writes its own for a business, flagged as the partner's until
        // the business accepts it (16 Dec 2026, the founder's ask).
        <ListHeading>
          <span className="inline-flex items-center gap-1.5">
            {t("checklists.templatesTitle", locale)} <InfoTip>{t("checklists.partnerCanWrite", locale)}</InfoTip>
          </span>
        </ListHeading>
      ) : (canFill && recent.length > 0 && templates.length > 0) || fromPartners.length > 0 ? (
        <ListHeading>{t("checklists.templatesTitle", locale)}</ListHeading>
      ) : null}

      {templates.length === 0 ? (
        <Card>
          <EmptyState
            title={t(drives && drives.length === 0 ? "checklists.fillNone" : "checklists.empty", locale)}
            hint={canCreate ? t("checklists.emptyHint", locale) : undefined}
          />
        </Card>
      ) : onlyFills ? (
        <RowList>
          {templates.map((tpl) => (
            <LinkRow
              key={tpl.id}
              href={`/checklists/fill?template=${tpl.id}`}
              title={tpl.name}
              sub={tpl.description ?? undefined}
              meta={[tpl.machine_type ? typeLabel(tpl.machine_type, locale) : null, questions(tpl, locale)].filter(Boolean).join(" · ")}
            />
          ))}
        </RowList>
      ) : (
        <RowList>
          {templates.map((tpl) => {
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
              <Badge tone="info">{t("checklists.madeBy", locale).replace("{partner}", () => partnerName)}</Badge>
            ) : null;
            // The everyday buttons are in sight (12 Dec 2026: on a computer the founder could not find how to change a
            // checklist, it sat behind the "..." alone), so the menu holds only what is rare.
            const menu = editable ? (
              <ActionMenu title={tpl.name} label={t("common.actions", locale)} closeLabel={closeLabel}>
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
            ) : undefined;
            return (
              <li key={tpl.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:px-5">
                <div className={menu ? "min-w-0" : "col-span-2 min-w-0 sm:col-span-1"}>
                  <TemplateWords tpl={tpl} locale={locale} badge={badge} business={isPartner ? one(tpl.farms) : null} />
                </div>
                {menu ? <div className="-mr-2.5 -mt-2.5 sm:col-start-3 sm:row-start-1 sm:mt-0">{menu}</div> : null}
                <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:flex sm:justify-end">
                  {canFill && (tpl.checklist_template_fields ?? []).length > 0 ? (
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
                      <SubmitButton variant="ghost" size="sm" fullWidth leftIcon={<CopyIcon />}>
                        {t("checklists.copyToEdit", locale)}
                      </SubmitButton>
                    </form>
                  ) : null}
                </div>
              </li>
            );
          })}
        </RowList>
      )}
      </section>
    </PageContainer>
  );
}

/** A checklist's name, what it is for and how long it is: the same in every list. */
function TemplateWords({ tpl, locale, badge, business }: { tpl: TemplateRow; locale: Lang; badge?: ReactNode; business?: string | null }) {
  return (
    <>
      <h3 className="break-words font-semibold text-ink">{keepWords(tpl.name)}</h3>
      {business ? <p className="mt-0.5 text-sm font-medium text-ink">{t("checklists.forBusiness", locale).replace("{business}", () => business)}</p> : null}
      {tpl.description ? <p className="mt-0.5 break-words text-sm text-ink-muted">{tpl.description}</p> : null}
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
        {badge}
        <span>{keepWords([tpl.machine_type ? typeLabel(tpl.machine_type, locale) : null, questions(tpl, locale)].filter(Boolean).join(" · "))}</span>
      </p>
    </>
  );
}
