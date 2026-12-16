import { readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getProfile } from "@/lib/auth";
import { stableActionNames } from "@/lib/offline/action-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: { build: string; actions: Record<string, string> } | null = null;

/**
 * This build's server actions by stable name (offline-first, phase 2, 16 Dec 2026). A form kept on a
 * phone is sent again later, perhaps after a release has renamed every action; the phone keeps the
 * form under the action's file and export ("src/app/(app)/jobcards/[id]/actions.ts#addLine") and
 * asks here which id that name has now. Names of code, never data; signed-in people only.
 */
export async function GET() {
  const profile = await getProfile();
  if (!profile?.active) return NextResponse.json({ error: "sign_in" }, { status: 401 });
  if (!cached) {
    const dist = path.join(process.cwd(), ".next");
    const manifest = JSON.parse(readFileSync(path.join(dist, "server", "server-reference-manifest.json"), "utf8"));
    let build = "unknown";
    try {
      build = readFileSync(path.join(dist, "BUILD_ID"), "utf8").trim();
    } catch {
      /* the names still answer; the phone keys them by build only to know when to ask again */
    }
    cached = { build, actions: stableActionNames(manifest) };
  }
  return NextResponse.json(cached, { headers: { "Cache-Control": "private, max-age=300" } });
}
