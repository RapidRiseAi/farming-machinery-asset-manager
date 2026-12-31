import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadSitesOverview, monthStart } from "@/lib/sites-overview";
import { spreadsheetResponse } from "@/app/(app)/reports/data";
import { t } from "@/lib/i18n";
import type { SheetGrid } from "@/lib/xlsx";

/**
 * The combined view of your farms as a sheet, the farm named on every row (Complete). Only
 * farms the page itself would show figures for are written: the person's own farms whose
 * plan includes the combined view. Money is in rand, ex VAT, where they may see it.
 */
export async function GET(request: Request) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const supabase = await createClient();
  const rows = (await loadSitesOverview(supabase, profile)).filter((r) => r.figures !== null);
  if (!rows.length) return new Response("Upgrade required", { status: 403 });
  const cost = t("sites.runningCost", profile.lang);
  const out: SheetGrid = [[
    t("sites.farm", profile.lang), t("sites.machines", profile.lang), t("sites.outOfService", profile.lang), t("sites.openFaults", profile.lang),
    t("sites.overdue", profile.lang), t("sites.openJobs", profile.lang), `${cost} (R)`,
  ]];
  for (const r of rows) {
    const f = r.figures!;
    out.push([
      r.name, f.machines, f.outOfService, f.openFaults, f.overdueServices, f.openJobs,
      f.runningCostCents === null ? "" : (f.runningCostCents / 100).toFixed(2),
    ]);
  }
  return spreadsheetResponse(request, `fleetwise-sites-${monthStart()}`, t("sites.title", profile.lang), out);
}
