import { relativeDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { POSITION_RECENT_MS } from "@/lib/limits";
import { positionFreshness } from "@/lib/map-data";

/**
 * How a vehicle's newest point reads on the map: "reported 4 min ago" while it is recent, "last known
 * 3 h ago" once it has gone quiet. Never "live" in words: a phone stops sending when its screen locks
 * (POSITION_RECENT_MS says how old still counts as recent).
 */
export function freshnessText(at: string, now: Date, locale: Lang): { recent: boolean; text: string } {
  const { recent, ageMs } = positionFreshness(at, now, POSITION_RECENT_MS);
  const minutes = Math.floor(ageMs / 60_000);
  const when = minutes < 1
    ? t("map.justNow", locale)
    : minutes < 60
      ? t("map.minutesAgo", locale).replace("{n}", String(minutes))
      : minutes < 24 * 60
        ? t("map.hoursAgo", locale).replace("{n}", String(Math.floor(minutes / 60)))
        : relativeDate(at, locale);
  return { recent, text: t(recent ? "map.reportedAgo" : "map.lastKnownAgo", locale).replace("{when}", when) };
}
