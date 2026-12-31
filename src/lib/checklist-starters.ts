// The words of FLEETWISE's own ready-made checklists in the reader's language (30 December 2026). A ready-made list is
// rows in the database, written in English, so an Afrikaans driver was asked "Coolant level OK". A business that copies
// one gets it in its own language, and from there on the words are the business's.
//
// Found by the English words, not by the row: when Rapid Rise rewords a question in the admin, its new words show as
// they are, instead of a translation of the old ones.

import { t, type Lang } from "@/lib/i18n";

const WORDS = [
  "starterChecks.daily", "starterChecks.dailyFor", "starterChecks.walkround", "starterChecks.oil", "starterChecks.oilTip",
  "starterChecks.coolant", "starterChecks.condition", "starterChecks.conditionTip", "starterChecks.fuel", "starterChecks.damage",
  "starterChecks.damageTip", "starterChecks.notes",
  "starterChecks.road", "starterChecks.roadFor", "starterChecks.tyres", "starterChecks.lights", "starterChecks.brakes",
  "starterChecks.leaks", "starterChecks.glass", "starterChecks.disc", "starterChecks.anyDamage", "starterChecks.anything",
] as const;

/** A ready-made checklist's own words, in the reader's language where they are known. */
export function starterText<T extends string | null>(text: T, locale: Lang): T | string {
  if (!text || locale === "en") return text;
  const key = WORDS.find((k) => t(k, "en") === text);
  return key ? t(key, locale) : text;
}

/** The same for a whole row of the library; a business's own row is left as the business wrote it. */
export function inReadersWords<T extends { farm_id: string | null; name: string; description?: string | null }>(row: T, locale: Lang): T {
  return row.farm_id != null ? row : { ...row, name: starterText(row.name, locale), description: starterText(row.description ?? null, locale) };
}
