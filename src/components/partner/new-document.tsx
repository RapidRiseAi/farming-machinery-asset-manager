import { createClient } from "@/lib/supabase/server";
import { type Lang } from "@/lib/i18n";
import { createDocument } from "@/app/(app)/documents/actions";
import { NewDocumentForm, type ClientVehicle, type Preset, type Recipient } from "./new-document-form";
import { bothNames } from "@/lib/both-names";
import { mustAll } from "@/lib/supabase/must";

/**
 * "New quote" / "New invoice" for a partner.
 *
 * The customer can now be one of three things (0410), and the third is the one that
 * changes what this product is:
 *
 *   a FLEETWISE farm       from `workshop_links`, so a partner can only raise a document
 *                          against a farm that has actually connected to them
 *   a client in their book from `partner_clients`, a customer who is not on FLEETWISE
 *                          at all
 *   a one-time customer    typed straight onto the document, with no record created
 *
 * Before this, `farm_id` was `not null`: a partner could only ever invoice a FLEETWISE
 * tenant, so "run your business on FLEETWISE" meant "run the FLEETWISE slice of it and
 * keep your old system for everyone else", which means keeping the old system.
 *
 * The lists are fetched here (server component, no client JS for the data); the form
 * itself is a client component because which fields you need depends on which kind of
 * customer you picked, and showing all of them at once is how a form stops being read.
 */
export async function NewDocument({
  locale,
  canBuild,
  preset,
}: {
  locale: Lang;
  canBuild: boolean;
  /** Opened from one customer's page: start on them (a client page, 9 Dec 2026). */
  preset?: Preset;
}) {
  if (!canBuild) return null;

  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("workshop_links")
      .select("farm_id, farms(id, name)")
      .eq("status", "active")
      .is("deleted_at", null),
    supabase
      .from("partner_clients")
      .select("id, name, trading_name, farm_id")
      .is("deleted_at", null)
      .order("name"),
    // Each client's own vehicles, so a quote can say which one it is for (20261209130000).
    supabase
      .from("partner_client_vehicles")
      .select("id, client_id, name, reg_no")
      .is("deleted_at", null)
      .order("name"),
  ]);
  // Who can be billed is chosen from these lists; a failed read must not look like a
  // partner with no customers.
  mustAll(results, "documents:new-recipients");
  const [{ data: linkData }, { data: clientData }, { data: vehicleData }] = results;

  // PostgREST types an embedded relation as an array even when it is at most one row.
  const farms: Recipient[] = ((linkData ?? []) as unknown as {
    farms: { id: string; name: string } | { id: string; name: string }[] | null;
  }[])
    .map((l) => (Array.isArray(l.farms) ? (l.farms[0] ?? null) : l.farms))
    .filter((f): f is { id: string; name: string } => !!f)
    .sort((a, b) => a.name.localeCompare(b.name));

  // A client whose farm is connected is billed AS that farm, from the list above, so the
  // farmer sees the document and it books into their costs. Offered here as well, it made a
  // second, farmless invoice the farm never saw (found on the live test partner, 9 Dec 2026).
  const linkedFarms = new Set(farms.map((f) => f.id));
  // The registered name beside the one the partner uses, when they differ (F9), so the right
  // business is picked: "Swartland Vervoer (Swartland Vervoer (Edms) Bpk)" reads oddly, so the
  // trading name follows a dot instead. "De Hoek" with "De Hoek (Pty) Ltd" is said once, by the longer one.
  const clients: Recipient[] = ((clientData ?? []) as { id: string; name: string; trading_name: string | null; farm_id: string | null }[])
    .filter((c) => !c.farm_id || !linkedFarms.has(c.farm_id))
    .map((c) => ({
      id: c.id,
      name: bothNames(c.name, c.trading_name),
    }));
  const vehicles = (vehicleData ?? []) as (ClientVehicle & { client_id: string })[];
  const vehiclesByClient: Record<string, ClientVehicle[]> = {};
  for (const v of vehicles) (vehiclesByClient[v.client_id] ??= []).push({ id: v.id, name: v.name, reg_no: v.reg_no });

  return (
    <NewDocumentForm
      action={createDocument}
      farms={farms}
      clients={clients}
      vehiclesByClient={vehiclesByClient}
      locale={locale}
      preset={preset}
    />
  );
}
