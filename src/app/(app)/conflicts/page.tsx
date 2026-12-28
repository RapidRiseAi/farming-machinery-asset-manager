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

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { ChevronRightIcon } from "@/components/ui/icons";
import { RowHead } from "@/components/ui/row-head";
import { menuItemClass } from "@/components/ui/menu-item";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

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
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  const flagMenu = (f: FlagRow, title: string) => (
    <ActionMenu title={title} label={t("common.actions", locale)} closeLabel={closeLabel}>
      <Link href={flagHref(f)} className={menuItemClass()}>{t("flags.openRecord", locale)}</Link>
      {f.status === "open" && deciderOf.get(f.farm_id) ? (
        <DialogForm
          trigger={t("flags.markChecked", locale)}
          triggerLook="menuItem"
          title={t("flags.checkTitle", locale)}
          description={t("flags.checkHelp", locale)}
          closeLabel={closeLabel}
          size="md"
        >
          <form action={checkRecordFlag}>
            <input type="hidden" name="flag_id" value={f.id} />
            <DialogFields columns={1}>
              <TextareaField name="note" label={t("flags.noteLabel", locale)} maxLength={500} rows={3} />
            </DialogFields>
            <DialogActions cancelLabel={cancelLabel}>
              <SubmitButton variant="primary">{t("flags.saveCheck", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
      ) : null}
    </ActionMenu>
  );

  const flagRow = (f: FlagRow) => {
    const title = flagTitle(f, locale);
    const madeOffline = Date.parse(f.created_at) - Date.parse(f.made_at) > 60_000;
    return (
      <li key={f.id} className="py-4 first:pt-0 last:pb-0">
        <RowHead
          badges={
            f.status === "open" ? (
              <Badge tone="warning">{t("flags.open", locale)}</Badge>
            ) : (
              <Badge tone="ok">{t("flags.checked", locale)}</Badge>
            )
          }
          menu={flagMenu(f, title)}
        >
          <p className="font-semibold text-ink">{title}</p>
        </RowHead>
        <div className="mt-2 flex flex-col gap-1">
          <span className="text-sm text-sand-700">{flagSentence(f, locale, who)}</span>
          {f.status === "open" ? <span className="text-sm text-sand-600">{flagHint(f, locale)}</span> : null}
          {f.status === "checked" && f.checked_by ? (
            <span className="text-sm text-sand-700">
              {f.note
                ? t("flags.checkedBy", locale).replace("{name}", who(f.checked_by)).replace("{note}", f.note)
                : t("flags.checkedByNoNote", locale).replace("{name}", who(f.checked_by))}
            </span>
          ) : null}
          <span className="text-xs text-sand-500">
            {madeOffline
              ? t("flags.madeOffline", locale)
                  .replace("{made}", dateTime(f.made_at, locale))
                  .replace("{arrived}", dateTime(f.created_at, locale))
              : dateTime(f.status === "open" ? f.created_at : (f.checked_at ?? f.created_at), locale)}
          </span>
        </div>
      </li>
    );
  };

  const row = (c: ConflictRow) => (
    <li key={c.id}>
      <Link
        href={`/conflicts/${c.id}`}
        className="focus-ring -mx-2 flex min-h-[56px] items-center gap-3 rounded-xl px-2 py-3 hover:bg-surface-hover"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">{conflictTitle(c, locale)}</span>
          {c.status === "open" ? (
            <Badge tone="warning">{t("conflicts.needsDecision", locale)}</Badge>
          ) : (
            <Badge tone="ok">{t("conflicts.decided", locale)}</Badge>
          )}
        </span>
        <span className="text-sm text-sand-700">
          {c.kind === "delete"
            ? t("conflicts.deleteSummary", locale).replace("{mine}", who(c.mine_by)).replace("{theirs}", who(c.theirs_by))
            : t("conflicts.editSummary", locale)
                .replace("{fields}", Object.keys(c.fields).map((f) => conflictFieldLabel(f, locale)).join(", "))
                .replace("{mine}", who(c.mine_by))
                .replace("{theirs}", who(c.theirs_by))}
        </span>
        <span className="text-xs text-sand-500">{dateTime(c.status === "open" ? c.created_at : (c.resolved_at ?? c.created_at), locale)}</span>
        </span>
        <ChevronRightIcon className="shrink-0 text-base text-ink-subtle" />
      </Link>
    </li>
  );

  return (
    <PageContainer size="narrow">
      <PageHeader title={t("conflicts.title", locale)} lead={t("conflicts.lead", locale)} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.checked ? t("flags.savedCheck", locale) : undefined} />
      <Card id="flags" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{t("flags.title", locale)}</CardTitle>
        </CardHeader>
        <p className="mb-3 text-sm text-sand-600">{t("flags.lead", locale)}</p>
        {openFlags.length === 0 ? (
          <p className="text-sm text-sand-600">{t("flags.none", locale)}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-sand-200">{openFlags.map(flagRow)}</ul>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("conflicts.openTitle", locale)}</CardTitle>
        </CardHeader>
        {open.length === 0 ? (
          <p className="text-sm text-sand-600">{t("conflicts.none", locale)}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-sand-200">{open.map(row)}</ul>
        )}
      </Card>
      {checkedFlags.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("flags.checkedTitle", locale)}</CardTitle>
          </CardHeader>
          <ul className="flex flex-col divide-y divide-sand-200">{checkedFlags.map(flagRow)}</ul>
        </Card>
      ) : null}
      {decided.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("conflicts.decidedTitle", locale)}</CardTitle>
          </CardHeader>
          <ul className="flex flex-col divide-y divide-sand-200">{decided.map(row)}</ul>
        </Card>
      ) : null}
    </PageContainer>
  );
}
