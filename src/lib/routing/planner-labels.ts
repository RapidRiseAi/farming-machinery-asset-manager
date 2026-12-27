import "server-only";

import { t, type Lang } from "@/lib/i18n";
import type { PlannerLabels } from "@/components/map/route-planner";
import { attributionFor, routingConfig } from "@/lib/routing";

const ERRORS = ["not_configured", "no_route", "limit", "busy", "unavailable", "searchDown", "invalid", "off", "forbidden", "stopped", "auth"] as const;

/** Every word the route planner shows, for a trip's planner and the planner on its own alike. */
export function plannerLabels(locale: Lang): PlannerLabels {
  const { config } = routingConfig();
  const r = (key: string) => t(`routes.${key}`, locale);
  return {
    start: r("start"),
    stop: r("stop"),
    end: r("end"),
    searchPlaceholder: r("searchPlaceholder"),
    search: r("search"),
    finding: r("finding"),
    noResults: r("noResults"),
    otherMatches: r("otherMatches"),
    tooShort: r("tooShort"),
    notPlaced: r("notPlaced"),
    notMoved: r("notMoved"),
    keepPin: r("keepPin"),
    unresolved: r("unresolved"),
    pin: r("pin"),
    pinning: r("pinning"),
    addStop: r("addStop"),
    remove: r("removeStop"),
    up: r("up"),
    down: r("down"),
    routes: r("options"),
    routeOption: r("option"),
    onlyOne: r("onlyOne"),
    loading: r("loading"),
    needEnds: r("needEnds"),
    save: r("save"),
    cancel: t("common.cancel", locale),
    pinned: r("pinned"),
    dragHint: r("dragHint"),
    hoursMinutes: r("hoursMinutes"),
    minutes: r("minutes"),
    attribution: attributionFor(config?.provider ?? null),
    errors: Object.fromEntries(ERRORS.map((code) => [code, t(`routes.errors.${code}`, locale)])),
    fromPlaceholder: r("fromPlaceholder"),
    toPlaceholder: r("toPlaceholder"),
    stopPlaceholder: r("stopPlaceholder"),
    myLocation: r("myLocation"),
    useMyLocation: r("useMyLocation"),
    locating: r("locating"),
    locationDenied: r("locationDenied"),
    swap: r("swap"),
    clear: r("clear"),
    chooseOnMap: r("chooseOnMap"),
    tapMapFor: r("tapMapFor"),
    recent: r("recent"),
    fastest: r("fastest"),
    shortest: r("shortest"),
    startGoogle: r("startGoogle"),
    startWaze: r("startWaze"),
    startHint: r("googleHint"),
    saveAsTrip: r("saveAsTrip"),
    saveAsTripHint: r("saveAsTripHint"),
    vehicle: r("vehicle"),
    driver: r("driver"),
    noDriver: r("noDriver"),
    plannedStart: r("plannedStart"),
    saveTrip: r("saveTrip"),
    done: r("done"),
    editPlaces: r("editPlaces"),
    grow: t("map.sheetGrow", locale),
    shrink: t("map.sheetShrink", locale),
  };
}
