import { NextResponse } from "next/server";
import { currentFarmId, getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { offlineDetailPaths, type OfflineRows } from "@/lib/offline/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The detail screens this person should have on the phone (offline-first, phase 1, 16 Dec 2026, the
 * founder: "this should technically be an offline app"). The service worker keeps a copy of each,
 * refreshed in the background while there is signal, so a vehicle, a job card or a problem opens
 * with no signal at all. Read through the person's own session: row security decides what they may
 * see, exactly as on the screens themselves. Lists only addresses, never the records.
 */
export async function GET() {
  const profile = await getProfile();
  if (!profile?.active) return NextResponse.json({ paths: [] }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const db = await createClient();
  const farmId = profile.role === "workshop" ? null : await currentFarmId(profile);
  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  // One business for its own people; every business a partner reaches for a partner (row security).
  const own = farmId ? { farm_id: farmId } : {};
  // Office work offline (phase 4): every quote and invoice still in play (a payment is recorded on an
  // invoice from months ago), not only recent ones; the business side too, where row security lets it.
  const inPlay = `status.in.(draft,sent,accepted,part_paid),created_at.gte.${since}`;
  const [machines, jobs, faults, documents, clients, work] = await Promise.all([
    db.from("machines").select("id").is("deleted_at", null).not("status", "in", "(retired,sold)").match(own)
      .order("name").limit(300),
    db.from("job_cards").select("id").is("deleted_at", null).match(own)
      .or(`status.in.(reported,open,in_progress,waiting_parts),created_at.gte.${since}`)
      .order("created_at", { ascending: false }).limit(150),
    db.from("faults").select("id").is("deleted_at", null).match(own)
      .or(`status.in.(open,in_job,scheduled),created_at.gte.${since}`)
      .order("created_at", { ascending: false }).limit(150),
    db.from("partner_documents").select("id").is("deleted_at", null).match(own).or(inPlay)
      .order("created_at", { ascending: false }).limit(profile.role === "workshop" ? 150 : 60),
    profile.role === "workshop"
      ? db.from("partner_clients").select("id").is("deleted_at", null).order("name").limit(100)
      : Promise.resolve({ data: [], error: null }),
    db.from("work_requests").select("id").is("deleted_at", null).match(own)
      .or(`status.in.(requested,viewed,quoted,accepted,in_progress,completed),created_at.gte.${since}`)
      .order("created_at", { ascending: false }).limit(60),
  ]);
  const rows: OfflineRows = {
    machines: (machines.data ?? []) as { id: string }[],
    jobs: (jobs.data ?? []) as { id: string }[],
    faults: (faults.data ?? []) as { id: string }[],
    documents: (documents.data ?? []) as { id: string }[],
    clients: (clients.data ?? []) as { id: string }[],
    work: (work.data ?? []) as { id: string }[],
  };
  return NextResponse.json({ paths: offlineDetailPaths(rows) }, { headers: { "Cache-Control": "private, no-store" } });
}
