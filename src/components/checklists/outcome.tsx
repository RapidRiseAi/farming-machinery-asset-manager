import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { t, type Lang } from "@/lib/i18n";
import { countLabel } from "@/lib/format";
import { soft } from "@/lib/supabase/must";
import { Badge } from "@/components/ui/badge";

/**
 * How many problems each of these filled-in checklists reported. It only adds a badge to a row, so a failed read leaves
 * the badge out.
 */
export async function problemsReported(supabase: SupabaseClient, ids: readonly string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  if (ids.length === 0) return found;
  const rows = soft(
    await supabase.from("faults").select("id, checklist_instance_id").in("checklist_instance_id", [...ids]).is("deleted_at", null).limit(500),
    "checklist-outcomes",
  ) as { checklist_instance_id: string }[] | null;
  for (const r of rows ?? []) found.set(r.checklist_instance_id, (found.get(r.checklist_instance_id) ?? 0) + 1);
  return found;
}

/**
 * What a filled-in checklist says at a glance: that it is not finished, or how many problems it found (30 Dec 2026: a
 * list of them said nothing about it, so an oil level that was wrong looked like any other morning). Nothing at all for
 * one that is finished and found none, which is nearly every one.
 */
export function checklistOutcome(status: string, problems: number, locale: Lang): ReactNode | undefined {
  if (status !== "completed") return <Badge tone="warning">{t("checklists.statusDraft", locale)}</Badge>;
  if (problems > 0) return <Badge tone="danger">{countLabel(problems, "checklists.foundOne", "checklists.foundMany", locale)}</Badge>;
  return undefined;
}
