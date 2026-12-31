import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceClient } from "@/lib/supabase/service";

/**
 * Who works at ONE business today, for a list to choose from (31 Dec 2026).
 *
 * A plain read of `users` answers with everybody the reader may see, so somebody with two farms was offered the one
 * farm's drivers for a fine on the other. And `users.farm_id` alone leaves out whoever was given a place here from
 * another farm. Both are answered here, each person with the role they hold AT THIS BUSINESS.
 *
 * Names for records of people who have left are `addPeopleOnRecord` (lib/people.ts).
 */
export type TeamMember = { id: string; name: string; email: string | null; role: FarmRole };
type FarmRole = "owner" | "manager" | "mechanic" | "operator";
const FARM_ROLES: readonly string[] = ["owner", "manager", "mechanic", "operator"];

export type Person = { id: string; name: string | null; email: string | null; role: string; farm_id: string | null };
export type Place = { user_id: string; role: string; active: boolean };

/**
 * The rule on its own. A person's place on this business (`user_farm_memberships`) decides, also when it was ended;
 * without one, somebody whose home it is has the role on their account. The same as `effectiveFarmRole`.
 */
export function teamFrom(people: readonly Person[], places: readonly Place[], farmId: string): TeamMember[] {
  const placeOf = new Map(places.map((p) => [p.user_id, p]));
  return people
    .flatMap((p) => {
      const place = placeOf.get(p.id);
      const role = place ? (place.active ? place.role : null) : p.farm_id === farmId ? p.role : null;
      return role && FARM_ROLES.includes(role)
        ? [{ id: p.id, name: p.name?.trim() || p.email || "", email: p.email, role: role as FarmRole }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const PERSON = "id, name, email, role, farm_id";

/** `{ data, error }` like any other read, so it stands in a page's `Promise.all` and goes through its `mustAll`. */
export async function teamOf(supabase: SupabaseClient, farmId: string | null): Promise<{ data: TeamMember[]; error: { message: string } | null }> {
  if (!farmId) return { data: [], error: null };
  const [seen, given] = await Promise.all([
    supabase.from("users").select(PERSON).eq("active", true).is("deleted_at", null).limit(1000),
    supabase.from("user_farm_memberships").select("user_id, role, active").eq("farm_id", farmId).is("deleted_at", null).limit(1000),
  ]);
  const error = seen.error ?? given.error;
  if (error) return { data: [], error };
  const people = (seen.data ?? []) as Person[];
  const places = (given.data ?? []) as Place[];
  // Row security names only people of a farm the reader is on. Who else has a place here was just read through it, so the
  // service client names exactly those people: a bounded join, never a look through other businesses.
  const unseen = places.filter((p) => p.active && !people.some((u) => u.id === p.user_id)).map((p) => p.user_id);
  if (unseen.length > 0) {
    const others = await createServiceClient().from("users").select(PERSON).in("id", unseen).eq("active", true).is("deleted_at", null);
    if (others.error) return { data: [], error: others.error };
    people.push(...((others.data ?? []) as Person[]));
  }
  return { data: teamFrom(people, places, farmId), error: null };
}
