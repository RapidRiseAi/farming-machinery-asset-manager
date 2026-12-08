import "server-only";

import type { Profile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { captureError } from "@/lib/observability";

/**
 * Whether a contractor login belongs to an approved FLEETWISE partner (20261208150000).
 *
 * Only decides whether to show the "temporary contractor login" invitation; access itself is
 * the database's (`app.workshop_link_cap_access`). So an unread row is reported and treated as
 * approved: the worst case is one missing invitation, never a wrong claim about access.
 */
export async function isApprovedPartner(profile: Profile): Promise<boolean> {
  if (profile.role !== "workshop" || !profile.workshop_id) return false;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workshops")
    .select("partner_approved_at")
    .eq("id", profile.workshop_id)
    .maybeSingle();
  if (error) {
    captureError(error, { where: "partner-standing:approved" });
    return true;
  }
  return !!(data as { partner_approved_at?: string | null } | null)?.partner_approved_at;
}
