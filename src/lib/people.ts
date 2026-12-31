import type { SupabaseClient } from "@supabase/supabase-js";
import { soft } from "@/lib/supabase/must";
import { readByIds } from "@/lib/supabase/read-all";

type Id = string | null | undefined;

/**
 * Names for the people ON a page's records who are not among those it offers to choose from (29 Dec 2026).
 *
 * A list to choose from holds who works here today, and pages named their records from that same list: the day
 * somebody left, their name was gone from every fine, trip, drive, problem and fuel draw they ever had. Adds to
 * `names` with the reader's own session, and asks nothing when nobody is missing. Soft: a record whose person cannot
 * be named still opens.
 */
export async function addPeopleOnRecord(supabase: SupabaseClient, names: Map<string, string>, ids: Iterable<Id>): Promise<Map<string, string>> {
  const missing = [...new Set(ids)].filter((id): id is string => !!id && !names.has(id));
  if (missing.length === 0) return names;
  const rows = soft(
    await readByIds<{ id: string; name: string | null }>(missing, (chunk) => supabase.from("users").select("id, name").in("id", chunk)),
    "people:on-record",
  ) ?? [];
  for (const p of rows) if (p.name) names.set(p.id, p.name);
  return names;
}

/**
 * Who to choose from, with the person already on the record kept among them after they have left: a form that opened on
 * somebody else would take them off the record at the next save.
 */
export function withCurrent(people: readonly { id: string; name: string | null }[], current: Id, names: ReadonlyMap<string, string>): { id: string; name: string }[] {
  const list = people.map((p) => ({ id: p.id, name: p.name ?? "" }));
  const name = current ? names.get(current) : undefined;
  return current && name && !list.some((p) => p.id === current) ? [...list, { id: current, name }] : list;
}
