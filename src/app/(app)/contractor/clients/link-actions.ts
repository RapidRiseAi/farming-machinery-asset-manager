"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { siteUrl } from "@/lib/env";
import { errorCode } from "@/lib/action-errors";
import { isUuid } from "@/lib/ids";
import {
  clientLinkUrl, isVehicleStatus, newClientLinkToken, parseClientLinkDays,
} from "@/lib/client-links";
import { clearFreshClientLink, setFreshClientLink } from "@/lib/client-link-cookie";

/**
 * The partner's side of a client page (20261208170000): make the link, end it, say where
 * each vehicle stands, and mark what the client sent as dealt with.
 *
 * Every write goes through the partner's own login, so RLS and the column grants decide:
 * a link is made only for a client in this partner's book (the bind trigger takes the
 * workshop from the client), a link can only be ended, and a message can only be marked.
 */

const back = (clientId: string, query: string) => `/contractor/clients/${clientId}?${query}`;

function clientIdFrom(formData: FormData): string {
  const id = String(formData.get("client_id") ?? "");
  if (!isUuid(id)) redirect("/contractor/clients?error=bad-request");
  return id;
}

export async function makeClientLink(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const clientId = clientIdFrom(formData);
  const days = parseClientLinkDays(formData.get("days"));
  if (days === "bad") redirect(back(clientId, "error=bad-request"));
  const origin = siteUrl();
  if (!origin) redirect(back(clientId, "error=client-link-unavailable"));

  const { token, tokenHash } = newClientLinkToken();
  const supabase = await createClient();
  // The trigger ends this client's older links in the same statement, and sets the workshop
  // from the client, so a client of another partner is refused here.
  const { error } = await supabase.from("partner_client_links").insert({
    workshop_id: profile.workshop_id,
    client_id: clientId,
    token_hash: tokenHash,
    expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
    created_by: profile.id,
  });
  if (error) redirect(back(clientId, `error=${errorCode(error, "app/contractor/clients/link-actions:makeClientLink")}`));

  await setFreshClientLink({ cid: clientId, url: clientLinkUrl(origin, token) });
  revalidatePath(`/contractor/clients/${clientId}`);
  redirect(back(clientId, "link=made"));
}

export async function endClientLink(formData: FormData) {
  await requireRole(["workshop"]);
  const clientId = clientIdFrom(formData);
  const supabase = await createClient();
  const { error } = await supabase
    .from("partner_client_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("client_id", clientId)
    .is("revoked_at", null);
  if (error) redirect(back(clientId, `error=${errorCode(error, "app/contractor/clients/link-actions:endClientLink")}`));
  await clearFreshClientLink();
  revalidatePath(`/contractor/clients/${clientId}`);
  redirect(back(clientId, "link=ended"));
}

/** "Done": the link has been sent, so stop showing it. It keeps working. */
export async function putAwayClientLink(formData: FormData) {
  await requireRole(["workshop"]);
  const clientId = clientIdFrom(formData);
  await clearFreshClientLink();
  redirect(`/contractor/clients/${clientId}`);
}

export async function setClientVehicleStatus(formData: FormData) {
  await requireRole(["workshop"]);
  const clientId = clientIdFrom(formData);
  const vehicleId = String(formData.get("vehicle_id") ?? "");
  if (!isUuid(vehicleId)) redirect(back(clientId, "error=bad-request"));
  const raw = String(formData.get("status") ?? "");
  const status = raw === "" ? null : isVehicleStatus(raw) ? raw : "bad";
  if (status === "bad") redirect(back(clientId, "error=bad-request"));
  const note = String(formData.get("status_note") ?? "").trim().slice(0, 500) || null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("partner_client_vehicles")
    .update({ status, status_note: status ? note : null, status_updated_at: new Date().toISOString() })
    .eq("id", vehicleId)
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .select("id");
  if (error) redirect(back(clientId, `error=${errorCode(error, "app/contractor/clients/link-actions:setClientVehicleStatus")}`));
  if (!data?.length) redirect(back(clientId, "error=not-found"));
  revalidatePath(`/contractor/clients/${clientId}`);
  redirect(back(clientId, "saved=1"));
}

export async function markClientMessage(formData: FormData) {
  await requireRole(["workshop"]);
  const clientId = clientIdFrom(formData);
  const messageId = String(formData.get("message_id") ?? "");
  if (!isUuid(messageId)) redirect(back(clientId, "error=bad-request"));
  const handled = formData.get("handled") === "1";

  const supabase = await createClient();
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("partner_client_messages")
    .update(handled ? { handled_at: now, read_at: now } : { handled_at: null })
    .eq("id", messageId)
    .eq("client_id", clientId);
  if (error) redirect(back(clientId, `error=${errorCode(error, "app/contractor/clients/link-actions:markClientMessage")}`));
  revalidatePath(`/contractor/clients/${clientId}`);
  revalidatePath("/contractor");
  redirect(`/contractor/clients/${clientId}#client-messages`);
}
