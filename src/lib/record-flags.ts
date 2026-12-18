// Records that do not add up (20261218130000): how a flag reads on the review screen and in a
// notification.
//
// The database raises a flag after a record lands and keeps the numbers the sentence needs in
// `detail` (litres, the tank's book, the reading before), plus the ids of the people. These helpers
// turn that into words; the people's names are looked up by the page, as the signed-in person.
import { t, type Lang } from "@/lib/i18n";
import { num, shortDate } from "@/lib/format";

export const FLAG_KINDS = [
  "tank_below_zero",
  "tank_over_capacity",
  "possible_duplicate",
  "reading_jump",
  "draw_over_machine_tank",
  "dip_variance",
] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export type FlagRow = {
  id: string;
  farm_id: string;
  kind: FlagKind;
  entity: string;
  entity_id: string;
  other_id: string | null;
  machine_id: string | null;
  tank_id: string | null;
  by_user: string | null;
  detail: Record<string, unknown>;
  made_at: string;
  status: "open" | "checked";
  note: string | null;
  checked_by: string | null;
  checked_at: string | null;
  created_at: string;
};

export const FLAG_COLUMNS =
  "id, farm_id, kind, entity, entity_id, other_id, machine_id, tank_id, by_user, detail, made_at, status, note, checked_by, checked_at, created_at";

export function isFlagKind(value: unknown): value is FlagKind {
  return typeof value === "string" && (FLAG_KINDS as readonly string[]).includes(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(d: Record<string, unknown>, key: string): string {
  const v = d[key];
  return typeof v === "string" ? v : "";
}

function number(d: Record<string, unknown>, key: string): number | null {
  const v = d[key];
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function fill(key: string, locale: Lang, values: Record<string, string>): string {
  let out = t(key, locale);
  for (const [k, v] of Object.entries(values)) out = out.split(`{${k}}`).join(v);
  return out;
}

/** "76 L", "-76 L": litres as the fuel page writes them. */
export function flagLitres(value: number | null, locale: Lang): string {
  return `${num(value ?? 0, 0)} ${t("fuel.litresShort", locale)}`;
}

function meter(value: number | null, unit: string, locale: Lang): string {
  return fill(unit === "km" ? "flags.unit.km" : "flags.unit.hours", locale, { n: num(value ?? 0, 1) });
}

/** The people a list of flags names, for one lookup. */
export function flagPeople(rows: Pick<FlagRow, "by_user" | "checked_by" | "detail">[]): string[] {
  const ids = new Set<string>();
  for (const r of rows) {
    for (const id of [r.by_user, r.checked_by, text(r.detail ?? {}, "other_by")]) {
      if (id && UUID.test(id)) ids.add(id);
    }
  }
  return [...ids];
}

/** A short title: what does not add up, and on what. */
export function flagTitle(f: Pick<FlagRow, "kind" | "entity" | "detail">, locale: Lang): string {
  const d = f.detail ?? {};
  const names = {
    tank: text(d, "tank_name") || t("flags.aTank", locale),
    machine: text(d, "machine_name") || t("conflicts.aVehicle", locale),
  };
  if (f.kind === "possible_duplicate") {
    const key = ["fuel_transfers", "fuel_issues", "fuel_deliveries", "faults"].includes(f.entity) ? f.entity : "other";
    return fill(`flags.dup.${key}`, locale, names);
  }
  return fill(`flags.kind.${isFlagKind(f.kind) ? f.kind : "tank_below_zero"}`, locale, names);
}

/** What happened, in one sentence, with the numbers that make it wrong. */
export function flagSentence(
  f: Pick<FlagRow, "kind" | "entity" | "detail" | "by_user">,
  locale: Lang,
  who: (id: string | null) => string,
): string {
  const d = f.detail ?? {};
  const base = {
    who: who(f.by_user),
    other: who(text(d, "other_by") || null),
    tank: text(d, "tank_name") || t("flags.aTank", locale),
    to: text(d, "to_tank_name") || t("flags.aTank", locale),
    machine: text(d, "machine_name") || t("conflicts.aVehicle", locale),
    litres: flagLitres(number(d, "litres"), locale),
    otherLitres: flagLitres(number(d, "other_litres"), locale),
    balance: flagLitres(number(d, "balance"), locale),
    minutes: num(number(d, "minutes") ?? 0, 0),
  };
  switch (f.kind) {
    case "tank_below_zero":
      return fill(text(d, "action") === "move" ? "flags.say.belowZeroMove" : "flags.say.belowZeroDraw", locale, base);
    case "tank_over_capacity":
      return fill("flags.say.overCapacity", locale, { ...base, capacity: flagLitres(number(d, "capacity"), locale) });
    case "draw_over_machine_tank":
      return fill("flags.say.overTank", locale, { ...base, tankLitres: flagLitres(number(d, "tank_litres"), locale) });
    case "reading_jump": {
      const unit = text(d, "unit");
      const span = (number(d, "days") ?? 0) + 1;
      return fill("flags.say.jump", locale, {
        ...base,
        reading: meter(number(d, "reading"), unit, locale),
        previous: meter(number(d, "previous"), unit, locale),
        date: shortDate(text(d, "previous_date") || null, locale),
        span: span <= 1 ? t("flags.oneDay", locale) : fill("flags.days", locale, { n: num(span, 0) }),
      });
    }
    case "dip_variance": {
      const off = number(d, "off") ?? 0;
      return fill(off < 0 ? "flags.say.dipShort" : "flags.say.dipOver", locale, {
        ...base,
        date: shortDate(text(d, "date") || null, locale),
        dip: flagLitres(number(d, "dip"), locale),
        book: flagLitres(number(d, "book"), locale),
        off: flagLitres(Math.abs(off), locale),
      });
    }
    case "possible_duplicate":
      switch (f.entity) {
        case "fuel_transfers":
          return fill("flags.say.dupMove", locale, base);
        case "fuel_issues":
          return fill("flags.say.dupDraw", locale, base);
        case "fuel_deliveries":
          return fill("flags.say.dupDelivery", locale, { ...base, date: shortDate(text(d, "date") || null, locale) });
        case "faults":
          return fill("flags.say.dupFault", locale, {
            ...base,
            description: text(d, "description"),
            otherDescription: text(d, "other_description"),
          });
        default:
          return t("flags.say.dupOther", locale);
      }
    default:
      return "";
  }
}

/** What to look at, and where it is fixed. */
export function flagHint(f: Pick<FlagRow, "kind">, locale: Lang): string {
  return t(`flags.hint.${isFlagKind(f.kind) ? f.kind : "possible_duplicate"}`, locale);
}

/** Where the record lives: a fault has a page; a vehicle's reading or fill is on its page; diesel on /fuel. */
export function flagHref(f: Pick<FlagRow, "entity" | "entity_id" | "machine_id">): string {
  if (f.entity === "faults" && UUID.test(f.entity_id)) return `/faults/${f.entity_id}`;
  if ((f.entity === "meter_readings" || f.entity === "fuel_issues") && f.machine_id && UUID.test(f.machine_id)) {
    return `/machines/${f.machine_id}`;
  }
  return "/fuel";
}

/** The notification's one line: no people's names (they are looked up on the screen), the numbers. */
export function flagNotification(payload: Record<string, unknown>, locale: Lang): string {
  const kind = payload.kind;
  const entity = typeof payload.entity === "string" ? payload.entity : "";
  const v = {
    tank: text(payload, "tank_name") || t("flags.aTank", locale),
    machine: text(payload, "machine_name") || t("conflicts.aVehicle", locale),
    balance: flagLitres(number(payload, "balance"), locale),
    litres: flagLitres(number(payload, "litres"), locale),
    off: flagLitres(Math.abs(number(payload, "off") ?? 0), locale),
    reading: meter(number(payload, "reading"), text(payload, "unit"), locale),
  };
  switch (kind) {
    case "tank_below_zero":
      return fill("notifications.tplFlagBelowZero", locale, v);
    case "tank_over_capacity":
      return fill("notifications.tplFlagOverCapacity", locale, v);
    case "reading_jump":
      return fill("notifications.tplFlagJump", locale, v);
    case "draw_over_machine_tank":
      return fill("notifications.tplFlagOverTank", locale, v);
    case "dip_variance":
      return fill("notifications.tplFlagDip", locale, v);
    case "possible_duplicate":
      return fill("notifications.tplFlagDuplicate", locale, { what: flagTitle({ kind: "possible_duplicate", entity, detail: payload }, locale) });
    default:
      return t("notifications.tplFlagOther", locale);
  }
}
