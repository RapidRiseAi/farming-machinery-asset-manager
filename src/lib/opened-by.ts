import "server-only";
import { headers } from "next/headers";
import type { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { openedInBrowser } from "@/lib/link-preview";

/**
 * Whether a customer is the one looking at a page a contractor sent them: a browser, and not one of the contractor's own
 * people seeing what the customer sees. Asked once per document or client page, when it is about to be written down as
 * opened. A question that fails counts it, as it always did.
 */
export async function openedByCustomer(svc: ReturnType<typeof createServiceClient>, workshopId: string): Promise<boolean> {
  if (!openedInBrowser((await headers()).get("user-agent"))) return false;
  const { data } = await (await createClient()).auth.getUser();
  if (!data.user) return true;
  const { data: person } = await svc.from("users").select("workshop_id").eq("id", data.user.id).maybeSingle();
  return (person as { workshop_id: string | null } | null)?.workshop_id !== workshopId;
}
