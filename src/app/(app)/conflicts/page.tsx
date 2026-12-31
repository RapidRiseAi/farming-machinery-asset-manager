import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { CONFLICT_COLUMNS, conflictFieldLabel, conflictTitle, type ConflictRow } from "@/lib/conflicts";
import { conflictNames } from "@/lib/conflicts-server";
import { FLAG_COLUMNS, flagHint, flagHref, flagPeople, flagSentence, flagTitle, type FlagRow } from "@/lib/record-flags";
import { canDecide } from "./can-decide";
import { checkRecordFlag } from "./actions";

import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { Disclosure, DisclosureList } from "@/components/ui/disclosure";
import { AllClear } from "@/components/ui/empty-state";
import { InfoTip } from "@/components/ui/info-tip";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/**
 * Changes to review (20261217090000): two people changed the same thing at the same time, and an
 * owner or a manager decides which is right. Row security shows each person what they may see: the
 * people who decide see every clash of their business, anyone else only the ones they are part of.
 *
 * Above them, records that do not add up (20261218130000): a tank below zero, the same fill twice,
 * a meter that jumped. Nothing was refused; an owner or a manager looks, fixes the record where it is
 * kept, and marks the flag checked. A driver sees the flags their own records raised.
 */
export default async function ConflictsPage({ searchParams }: { searchParams: Promise<{ error?: string; checked?: string }> }) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const supabase = await createClient();

  const open = (must(
    await supabase.from("edit_conflicts").select(CONFLICT_COLUMNS).eq("status", "open")
      .order("created_at", { ascending: false }).limit(100),
    "conflicts:open",
  ) ?? []) as unknown as ConflictRow[];
  const decided = (must(
    await supabase.from("edit_conflicts").select(CONFLICT_COLUMNS).eq("status", "resolved")
      .order("resolved_at", { ascending: false }).limit(20),
    "conflicts:decided",
  ) ?? []) as unknown as ConflictRow[];
  const names = await conflictNames(supabase, [...open, ...decided]);
  const who = (id: string | null) => (id && names.people[id]) || t("conflicts.someone", locale);

  const openFlags = (must(
    await supabase.from("record_flags").select(FLAG_COLUMNS).eq("status", "open")
      .order("created_at", { ascending: false }).limit(100),
    "flags:open",
  ) ?? []) as unknown as FlagRow[];
  const checkedFlags = (must(
    await supabase.from("record_flags").select(FLAG_COLUMNS).eq("status", "checked")
      .order("checked_at", { ascending: false }).limit(20),
    "flags:checked",
  ) ?? []) as unknown as FlagRow[];
  const flagIds = flagPeople([...openFlags, ...checkedFlags]).filter((id) => !names.people[id]);
  if (flagIds.length) {
    const { data } = await supabase.from("users").select("id, name").in("id", flagIds);
    for (const u of (data ?? []) as { id: string; name: string | null }[]) if (u.name) names.people[u.id] = u.name;
  }
  // Who may mark a flag checked: the business's owner or a manager (the database asks again).
  const deciderOf = new Map<string, boolean>();
  for (const farmId of new Set(openFlags.map((f) => f.farm_id))) {
    deciderOf.set(farmId, await canDecide({ farm_id: farmId, workshop_id: null }, profile));
  }

  const flagWhen = (f: FlagRow) => (Date.parse(f.created_at) - Date.parse(f.made_at) > 60_000
    ? t("flags.madeOffline", locale).replace("{made}", dateTime(f.made_at, locale)).replace("{arrived}", dateTime(f.created_at, locale))
    : dateTime(f.created_at, locale));

  // An open flag asks for two things: look at the record, then say it was checked. Both are on the row.
  const openFlag = (f: FlagRow) => {
    const title = flagTitle(f, locale);
    return (
      <li key={f.id} className="px-4 py-4 sm:px-5">
        <p className="break-words font-semibold leading-snug text-ink">{title}</p>
        <p className="mt-1 break-words text-sm text-ink">{flagSentence(f, locale, who)}</p>
        <p className="mt-1 text-sm text-ink-muted">{flagHint(f, locale)}</p>
        <p className="mt-1.5 text-xs text-ink-muted">{flagWhen(f)}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={flagHref(f)} aria-label={`${t("flags.openRecord", locale)}: ${title}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("flags.openRecord", locale)}
          </Link>
          {deciderOf.get(f.farm_id) ? (
            <DialogForm
              trigger={t("flags.markChecked", locale)} triggerVariant="ghost" triggerSize="sm" size="md"
              title={t("flags.checkTitle", locale)} description={t("flags.checkHelp", locale)} closeLabel={t("ui.close", locale)}
            >
              <form action={checkRecordFlag}>
                <input type="hidden" name="flag_id" value={f.id} />
                <DialogFields columns={1}>
                  <TextareaField name="note" label={t("flags.noteLabel", locale)} maxLength={500} rows={3} />
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton variant="primary">{t("flags.saveCheck", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          ) : null}
        </div>
      </li>
    );
  };

  const checkedFlag = (f: FlagRow) => (
    <LinkRow
      key={f.id} href={flagHref(f)} title={flagTitle(f, locale)} sub={flagSentence(f, locale, who)}
      meta={[
        f.checked_by
          ? t(f.note ? "flags.checkedBy" : "flags.checkedByNoNote", locale).replace("{name}", () => who(f.checked_by)).replace("{note}", () => f.note ?? "")
          : null,
        dateTime(f.checked_at ?? f.created_at, locale),
      ].filter(Boolean).join(" · ")}
    />
  );

  const row = (c: ConflictRow) => (
    <LinkRow
      key={c.id} href={`/conflicts/${c.id}`} title={conflictTitle(c, locale)}
      sub={(c.kind === "delete"
        ? t("conflicts.deleteSummary", locale)
        : t("conflicts.editSummary", locale).replace("{fields}", () => Object.keys(c.fields).map((f) => conflictFieldLabel(f, locale)).join(", "))
      ).replace("{mine}", () => who(c.mine_by)).replace("{theirs}", () => who(c.theirs_by))}
      meta={dateTime(c.status === "open" ? c.created_at : (c.resolved_at ?? c.created_at), locale)}
    />
  );

  return (
    <PageContainer size="narrow">
      <PageHeader title={t("conflicts.title", locale)} lead={t("conflicts.lead", locale)} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.checked ? t("flags.savedCheck", locale) : undefined} />

      {open.length === 0 && openFlags.length === 0 ? (
        <AllClear title={t("conflicts.clear", locale)} hint={t("conflicts.clearHint", locale)} />
      ) : null}

      {open.length > 0 ? (
        <section aria-labelledby="conflicts-open" className="flex flex-col gap-3">
          <ListHeading id="conflicts-open" count={open.length}>{t("conflicts.openTitle", locale)}</ListHeading>
          <RowList>{open.map(row)}</RowList>
        </section>
      ) : null}

      {openFlags.length > 0 ? (
        <section id="flags" aria-labelledby="flags-open" className="flex scroll-mt-24 flex-col gap-3">
          <ListHeading id="flags-open" count={openFlags.length}>
            <span className="inline-flex items-center gap-1.5">{t("flags.title", locale)} <InfoTip>{t("flags.lead", locale)}</InfoTip></span>
          </ListHeading>
          <RowList>{openFlags.map(openFlag)}</RowList>
        </section>
      ) : null}

      {/* What was settled is history: folded away, one list. */}
      {decided.length > 0 || checkedFlags.length > 0 ? (
        <DisclosureList>
          {decided.length > 0 ? (
            <Disclosure summary={t("conflicts.decidedTitle", locale)} meta={decided.length}><RowList bleed>{decided.map(row)}</RowList></Disclosure>
          ) : null}
          {checkedFlags.length > 0 ? (
            <Disclosure summary={t("flags.checkedTitle", locale)} meta={checkedFlags.length}><RowList bleed>{checkedFlags.map(checkedFlag)}</RowList></Disclosure>
          ) : null}
        </DisclosureList>
      ) : null}
    </PageContainer>
  );
}
