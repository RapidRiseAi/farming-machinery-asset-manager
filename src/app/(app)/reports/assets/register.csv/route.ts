import { currentFarmId, farmAllows, getProfile } from "@/lib/auth";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { policyLabel, readBookValues, registerTotals } from "@/lib/depreciation";
import { fill } from "@/lib/fill";
import { enumLabel, todayLocal } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isIsoDate } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { SheetGrid } from "@/lib/xlsx";
import { centsToR, spreadsheetResponse } from "../../data";

/**
 * The asset register as a sheet (31 Dec 2026, open request 48). The page is for the broker and the accountant, and it could
 * only be read on the screen. The same rows, day and refusals as the page; amounts in rand, ex VAT.
 */
export async function GET(request: Request) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const farmId = await currentFarmId(profile);
  if (!(await farmAllows(farmId, "tco", profile))) return new Response("Upgrade required", { status: 403 });
  const supabase = await createClient();
  if (!(await canViewFarmCosts(supabase, farmId))) return new Response("Cost access is disabled", { status: 403 });

  const asked = new URL(request.url).searchParams.get("on");
  const on = isIsoDate(asked) ? asked : todayLocal();
  const locale = profile.lang;
  const rows = await readBookValues(supabase, farmId, on);
  const money = (cents: number | null) => (cents == null ? "" : centsToR(cents));
  const grid: SheetGrid = [[
    t("depreciation.colMachine", locale), t("depreciation.xReg", locale), t("depreciation.xType", locale), t("depreciation.xBought", locale),
    `${t("depreciation.colCost", locale)} (R)`, t("depreciation.colPolicy", locale), `${t("depreciation.colWrittenOff", locale)} (R)`,
    `${fill(t("depreciation.xWorth", locale), { date: on })} (R)`,
  ]];
  for (const r of rows) {
    const policy = policyLabel(r);
    grid.push([
      r.name, r.reg_no ?? "", enumLabel("machineType", r.type, locale), r.purchase_date ?? "", money(r.purchase_price_cents),
      r.purchase_price_cents == null ? "" : fill(t(policy.key, locale), policy.vars), money(r.depreciated_cents), money(r.book_value_cents),
    ]);
  }
  const totals = registerTotals(rows);
  grid.push([t("depreciation.xTotal", locale), "", "", "", money(totals.cost), "", money(totals.depreciated), money(totals.book)]);
  return spreadsheetResponse(request, `fleetwise-asset-register-${on}`, t("depreciation.title", locale), grid);
}
