import { csvResponse, toCsv } from "@/app/(app)/reports/data";
import { getProfile } from "@/lib/auth";
import { readingsTemplate } from "@/lib/import-template";

export const dynamic = "force-dynamic";

/** The readings sheet as a CSV: the address pages opened before 29 Dec 2026 still ask for. The screen gives Excel now. */
export async function GET() {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  return csvResponse("readings-template.csv", toCsv(readingsTemplate(profile.lang)));
}
