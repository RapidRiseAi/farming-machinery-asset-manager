import { workbookResponse } from "@/app/(app)/reports/data";
import { getProfile } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { readingsTemplate, vehicleTemplate } from "@/lib/import-template";
import { gridSheet } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

/** The sheet to fill in and bring back, in the person's own language: `?for=vehicles` or `?for=readings`. */
export async function GET(request: Request) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const locale = profile.lang;
  if (new URL(request.url).searchParams.get("for") === "vehicles") {
    const { rows, help } = vehicleTemplate(locale);
    return workbookResponse("fleetwise-vehicles", [gridSheet(t("importTemplate.sheetVehicles", locale), rows), gridSheet(t("importTemplate.sheetHelp", locale), help)]);
  }
  return workbookResponse("fleetwise-readings", [gridSheet(t("importTemplate.sheetReadings", locale), readingsTemplate(locale))]);
}
