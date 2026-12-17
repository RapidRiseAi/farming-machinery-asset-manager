import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { CONFLICT_COLUMNS, conflictFieldLabel, conflictTitle, type ConflictRow } from "@/lib/conflicts";
import { conflictNames } from "@/lib/conflicts-server";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

/**
 * Changes to review (20261217090000): two people changed the same thing at the same time, and an
 * owner or a manager decides which is right. Row security shows each person what they may see: the
 * people who decide see every clash of their business, anyone else only the ones they are part of.
 */
export default async function ConflictsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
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

  const row = (c: ConflictRow) => (
    <li key={c.id}>
      <Link
        href={`/conflicts/${c.id}`}
        className="focus-ring flex min-h-[56px] flex-col gap-1 rounded-xl border border-sand-200 bg-surface p-3 hover:bg-surface-sunken"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-sand-900">{conflictTitle(c, locale)}</span>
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
      </Link>
    </li>
  );

  return (
    <PageContainer size="narrow">
      <PageHeader title={t("conflicts.title", locale)} lead={t("conflicts.lead", locale)} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Card>
        <CardHeader>
          <CardTitle>{t("conflicts.openTitle", locale)}</CardTitle>
        </CardHeader>
        {open.length === 0 ? (
          <p className="text-sm text-sand-600">{t("conflicts.none", locale)}</p>
        ) : (
          <ul className="flex flex-col gap-3">{open.map(row)}</ul>
        )}
      </Card>
      {decided.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("conflicts.decidedTitle", locale)}</CardTitle>
          </CardHeader>
          <ul className="flex flex-col gap-3">{decided.map(row)}</ul>
        </Card>
      ) : null}
    </PageContainer>
  );
}
