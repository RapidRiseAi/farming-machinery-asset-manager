import { daysAgo, whenText } from "@/lib/format";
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
        : whenText(at, locale);
  return { recent, text: t(recent ? "map.reportedAgo" : "map.lastKnownAgo", locale).replace("{when}", when) };
}

/**
 * How old a vehicle's position is, in a few letters for its chip on the map (28 Dec 2026, open request 46: "on the
 * map you should see when last the location of the shown machine was updated"): "now", "5 min", "2 h", "3 d".
 * Days are days on the calendar, as in the "6 days ago" beside it: counted in 24 hours the chip said "5 d".
 */
export function shortAge(at: string, now: Date, locale: Lang): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000));
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return t("map.ageNow", locale);
  if (minutes < 60) return t("map.ageMinutes", locale).replace("{n}", String(minutes));
  if (minutes < 48 * 60) return t("map.ageHours", locale).replace("{n}", String(Math.floor(minutes / 60)));
  return t("map.ageDays", locale).replace("{n}", String(daysAgo(at, now) ?? Math.floor(minutes / (24 * 60))));
}
