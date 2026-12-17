import { NextResponse } from "next/server";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Is a change to the record on this screen waiting for a decision (20261217090000)? Read as the
 * signed-in person, so row security answers: an owner or a manager hears about every clash on the
 * record, anyone else only about their own. Ids only; the screen links to the review.
 */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!UUID.test(id)) return NextResponse.json({ open: [] }, { headers: PRIVATE });
  const profile = await getProfile();
  if (!profile?.active) return NextResponse.json({ open: [] }, { status: 401, headers: PRIVATE });
  const db = await createClient();
  const { data, error } = await db
    .from("edit_conflicts")
    .select("id")
    .eq("about_id", id)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) return NextResponse.json({ open: [] }, { status: 503, headers: PRIVATE });
  return NextResponse.json({ open: (data ?? []).map((r) => (r as { id: string }).id) }, { headers: PRIVATE });
}
