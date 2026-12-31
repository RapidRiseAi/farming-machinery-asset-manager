// What a tyre's places are called on a screen. Apart from tyres.ts, which holds no words and so may be used by code on the
// phone.
import { t, type Lang } from "@/lib/i18n";
import { num, NNBSP } from "@/lib/num";
import { PLACE_KEYS, treadVerdict, tyreName, type TyreLifeRow } from "@/lib/tyres";

const plain = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/** The place somebody tapped, whichever language they did it in: "Links voor" is the left front. */
export function placeKey(label: string | null | undefined): string | null {
  if (!label) return null;
  const said = plain(label);
  return PLACE_KEYS.find((k) => plain(t(`tyrePlace.${k}`, "en")) === said || plain(t(`tyrePlace.${k}`, "af")) === said) ?? null;
}

/** A place in the reader's own words; one that was typed stays as it was typed. */
export function placeText(label: string | null | undefined, locale: Lang): string | null {
  const key = placeKey(label);
  return key ? t(`tyrePlace.${key}`, locale) : label?.trim() || null;
}

/** Whether two labels name one place. */
export function samePlace(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && (placeKey(a) ?? plain(a)) === (placeKey(b) ?? plain(b));
}

/** Where a tyre sits: its place, else its axle. */
export function tyrePlace(row: Pick<TyreLifeRow, "position_label" | "axle">, locale: Lang): string {
  return placeText(row.position_label, locale) ?? t(`tyreAxle.${row.axle ?? "other"}`, locale);
}

/** The tyres that share a place on one vehicle: one of the two was never written down as taken off. */
export function doubledPlaces(tyres: readonly TyreLifeRow[]): Set<string> {
  const twice = new Set<string>();
  for (const [i, a] of tyres.entries()) {
    for (const b of tyres.slice(i + 1)) {
      if (a.machine_id && a.machine_id === b.machine_id && samePlace(a.position_label, b.position_label)) {
        twice.add(a.tyre_id);
        twice.add(b.tyre_id);
      }
    }
  }
  return twice;
}

/** "7,4 mm". */
export const millimetres = (mm: number) => `${num(mm)}${NNBSP}mm`;
/** "240 kPa". */
export const kilopascal = (kpa: number) => `${num(kpa, 0)}${NNBSP}kPa`;

/** What to call a tyre when nothing was written down about it. */
export const tyreTitle = (row: Pick<TyreLifeRow, "brand" | "pattern" | "size">, locale: Lang) => tyreName(row) ?? t("tyres.one", locale);

/** Why it came off, when the app wrote it; else what the person typed. */
export function removalText(reason: string | null, locale: Lang): string | null {
  return reason === "moved" ? t("tyres.reasonMoved", locale) : reason === "replaced" ? t("tyres.reasonReplaced", locale) : reason;
}

/** The message after a save, by the word in the address. */
export function tyreSaved(saved: string | undefined, locale: Lang): string | undefined {
  const KEYS: Record<string, string> = {
    added: "tyres.savedAdded", fitted: "tyres.savedFitted", moved: "tyres.savedMoved", removed: "tyres.savedRemoved", checked: "tyres.savedChecked",
    edited: "tyres.savedEdited", gone: "tyres.savedGone", "check-gone": "tyres.savedCheckGone",
  };
  return saved && KEYS[saved] ? t(KEYS[saved], locale) : undefined;
}

/** Whether the list has something to say about a tyre beyond its figure. */
export const needsLooking = (row: Pick<TyreLifeRow, "latest_tread_mm" | "new_tread_mm">) => ["replace", "watch"].includes(treadVerdict(row));
