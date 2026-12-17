import "server-only";
import { effectiveFarmRole, type Profile } from "@/lib/auth";
import type { ConflictRow } from "@/lib/conflicts";

/**
 * May this person decide the clash? The same rule as app.can_decide_edit_conflict: the farm's owner
 * or a manager; for a partner's record, the partner's own people. The database checks it again.
 */
export async function canDecide(c: Pick<ConflictRow, "farm_id" | "workshop_id">, profile: Profile): Promise<boolean> {
  if (c.farm_id) {
    const role = await effectiveFarmRole(c.farm_id, profile);
    return role === "owner" || role === "manager";
  }
  return !!c.workshop_id && profile.role === "workshop" && profile.workshop_id === c.workshop_id;
}
