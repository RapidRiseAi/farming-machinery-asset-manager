import { getProfile, checkEntitlement, currentFarmId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { addPeopleOnRecord } from "@/lib/people";
import { addTanksOnRecord } from "@/lib/tanks-on-record";
import { logbookVehicles } from "@/lib/trip-vehicles";
import { parseFilters, spreadsheetResponse } from "../data";
import { storageLogbookRows, usageLogbookRows, type LogbookIssue, type TankLine } from "@/lib/fuel-logbook";
import { t } from "@/lib/i18n";

/** A book that stops at a ceiling understates the claim: say so instead of handing it over. */
const tooLong = () => new Response("Too many records in this period: choose a shorter one.", { status: 413 });

/**
 * The SARS diesel-refund logbooks (Scope §9), storage or usage, as a spreadsheet.
 *
 * `?book=storage` walks every litre into, out of and between the tanks with what is left after each line;
 * `?book=usage` lists every draw with the machine, the activity, the meter and the driver.
 * Both are the records a rebate claim is audited against, and both carry a first line
 * saying an accountant must check them before anything is claimed.
 *
 * Deliberately NOT gated on cost visibility, unlike `fuel.csv`: a logbook is litres and
 * activities, not money. Nothing here names a price, so an operator who may not see costs
 * can still produce the trail, and the plan gate above still applies.
 *
 * Every read must work: until 30 Dec 2026 a failed one gave a logbook with nothing in it.
 */
export async function GET(request: Request) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  if (!(await checkEntitlement("fuel", profile)).allowed) {
    return new Response("Upgrade required", { status: 403 });
  }

  const url = new URL(request.url);
  const filters = parseFilters(Object.fromEntries(url.searchParams));
  const supabase = await createClient();
  const farmId = await currentFarmId(profile);
  if (!farmId) return new Response("No farm", { status: 404 });

  const locale = profile.lang;
  const stamp = `${filters.from ?? "all"}_${filters.to ?? "all"}`;

  if (url.searchParams.get("book") === "storage") {
    // Counted in the database, on from the last time each tank was measured, as the tank's card is (20261230090000).
    const read = await readAll<TankLine>(
      () => supabase.rpc("fuel_tank_ledger", { p_farm: farmId, p_from: filters.from, p_to: filters.to }), { key: "line_no" });
    if (read.truncated) return tooLong();
    const lines = must(read, "reports:sars-storage") ?? [];
    const [vehicles, tanks] = await Promise.all([
      logbookVehicles(farmId, lines.map((l) => l.machine_id)),
      addTanksOnRecord(farmId, new Map(lines.map((l) => [l.tank_id, l.tank_name])), lines.map((l) => l.other_tank_id)),
    ]);
    return spreadsheetResponse(request, `sars-storage-logbook_${stamp}`, t("reports.sarsStorage", locale), storageLogbookRows(lines, vehicles, tanks, locale));
  }

  type Draw = Omit<LogbookIssue, "driver"> & { by_user: string | null; driver_name: string | null };
  // Every row, in date order: a logbook that stopped at the API's thousandth row would
  // understate a claim with nothing on the page to say so.
  const read = await readAll<Draw>(() => {
    let q = supabase.from("fuel_issues").select("tank_id, machine_id, date, litres, meter_reading, activity, by_user, driver_name")
      .eq("farm_id", farmId).is("deleted_at", null);
    if (filters.from) q = q.gte("date", filters.from);
    if (filters.to) q = q.lte("date", filters.to);
    return q.order("date").order("created_at");
  });
  if (read.truncated) return tooLong();
  const draws = must(read, "reports:sars-usage") ?? [];
  const [vehicles, tanks, people] = await Promise.all([
    logbookVehicles(farmId, draws.map((d) => d.machine_id)),
    addTanksOnRecord(farmId, new Map(), draws.map((d) => d.tank_id)),
    addPeopleOnRecord(supabase, new Map(), draws.map((d) => d.by_user)),
  ]);
  const issues = draws.map((d): LogbookIssue => ({
    ...d,
    // Whoever drew it: the signed-in person, else the name a QR capture carried.
    driver: (d.by_user ? people.get(d.by_user) : null) ?? d.driver_name ?? null,
  }));
  return spreadsheetResponse(request, `sars-usage-logbook_${stamp}`, t("reports.sarsUsage", locale), usageLogbookRows(issues, vehicles, tanks, locale));
}
