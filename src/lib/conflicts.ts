// Two people changed the same record (20261217090000): how a clash reads on the review screen.
//
// The database keeps each clashing field as raw values ({base, theirs, mine}, as the record's own
// JSON has them: cents, codes, ids). These helpers turn them into words: R1 250,00, "In the workshop",
// a person's name, a date as people read it.
import { t, type Lang } from "@/lib/i18n";
import { rands, parseRandsToCents } from "@/lib/money";
import { enumLabel, num, shortDate, vatPercent } from "@/lib/format";
import { typedNumber } from "@/lib/typed-number";

export type ConflictField = { base?: unknown; theirs?: unknown; mine?: unknown };
export type ConflictRow = {
  id: string;
  farm_id: string | null;
  workshop_id: string | null;
  entity: string;
  entity_id: string;
  kind: "edit" | "delete";
  fields: Record<string, ConflictField>;
  label: string | null;
  seen_at: string;
  mine_by: string | null;
  mine_made_at: string;
  mine_at: string;
  theirs_by: string | null;
  theirs_at: string | null;
  status: "open" | "resolved";
  resolution: Record<string, unknown> | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
};

export const CONFLICT_COLUMNS =
  "id, farm_id, workshop_id, entity, entity_id, kind, fields, label, seen_at, mine_by, mine_made_at, mine_at, theirs_by, theirs_at, status, resolution, resolved_by, resolved_at, created_at";

export type ValueKind = "text" | "number" | "money" | "percent" | "date" | "bool" | "person" | "vehicle" | "enum";

/** The words for a code, where the app already has them. */
const ENUM_GROUPS: Record<string, string> = {
  "machines.type": "machineType",
  "machines.status": "machineStatus",
  "machines.meter_type": "meterType",
  "service_templates.machine_type": "machineType",
  "licences.type": "licenceType",
  "partner_document_lines.kind": "lineKind",
  "job_card_lines.kind": "lineKind",
  "recurring_invoices.cadence": "cadence",
  "recurring_expenses.cadence": "cadence",
  "calendar_tasks.repeat": "calendar.repeat",
};

const PEOPLE = new Set(["assigned_operator_id", "driver_user_id", "assigned_to"]);
const BOOLS = new Set(["auto_send", "auto_paid", "vat_claimable"]);
const NUMBERS = new Set([
  "year", "qty", "hours", "interval_hours", "interval_months", "reminder_lead_days", "payment_terms_days",
  "warranty_expiry_hours", "fuel_tank_litres", "meter_reading", "last_done_reading", "reorder_point", "qty_ordered",
  "remind_minutes",
]);

export function valueKind(entity: string, column: string): ValueKind {
  if (ENUM_GROUPS[`${entity}.${column}`]) return "enum";
  if (PEOPLE.has(column)) return "person";
  if (column === "partner_client_vehicle_id") return "vehicle";
  if (BOOLS.has(column)) return "bool";
  if (column.endsWith("_cents")) return "money";
  if (column.endsWith("_bps")) return "percent";
  if (NUMBERS.has(column)) return "number";
  if (/(_date$|^date_|_on$|^period_(start|end)$)/.test(column)) return "date";
  return "text";
}

/** A person may type their own value for these; the rest are chosen from the two. */
export function canTypeValue(kind: ValueKind): boolean {
  return kind === "text" || kind === "number" || kind === "money" || kind === "date";
}

export type Names = { people: Record<string, string>; vehicles: Record<string, string> };

export function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/** A value as the screen says it. */
export function conflictValue(entity: string, column: string, value: unknown, locale: Lang, names?: Names): string {
  if (isEmptyValue(value)) return t("conflicts.empty", locale);
  const kind = valueKind(entity, column);
  switch (kind) {
    case "money":
      return Number.isFinite(Number(value)) ? rands(Number(value)) : String(value);
    case "percent":
      return Number.isFinite(Number(value)) ? vatPercent(Number(value)) : String(value);
    case "number":
      return Number.isFinite(Number(value)) ? num(Number(value)) : String(value);
    case "date":
      return shortDate(String(value), locale);
    case "bool":
      return t(value === true || value === "true" ? "conflicts.yes" : "conflicts.no", locale);
    case "enum":
      return enumLabel(ENUM_GROUPS[`${entity}.${column}`], String(value), locale);
    case "person":
      return names?.people[String(value)] ?? t("conflicts.someone", locale);
    case "vehicle":
      return names?.vehicles[String(value)] ?? t("conflicts.aVehicle", locale);
    default:
      return String(value);
  }
}

/** A field's name in words ("Registration"), or the column made readable. */
export function conflictFieldLabel(column: string, locale: Lang): string {
  const key = `conflicts.col.${column}`;
  const label = t(key, locale);
  if (label !== key) return label;
  const plain = column.replace(/_(id|cents|bps)$/, "").replace(/_/g, " ");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** What kind of record it is ("Vehicle or machine"). */
export function conflictEntityLabel(entity: string, locale: Lang): string {
  const key = `conflicts.entity.${entity}`;
  const label = t(key, locale);
  return label === key ? t("conflicts.entity.other", locale) : label;
}

/** "Job card: Oil leak"; a vehicle by its name alone (or just the kind when it has no name). */
export function conflictTitle(c: Pick<ConflictRow, "entity" | "label">, locale: Lang): string {
  const kind = conflictEntityLabel(c.entity, locale);
  if (c.entity === "machines" && c.label) return c.label;
  return c.label ? `${kind}: ${c.label}` : kind;
}

export type TypedValue = { ok: true; value: unknown } | { ok: false };

/** What a person typed for "something else", as the record stores it. */
export function typedValue(entity: string, column: string, raw: string): TypedValue {
  const text = raw.trim();
  const kind = valueKind(entity, column);
  if (!canTypeValue(kind)) return { ok: false };
  if (text === "") return { ok: true, value: null };
  if (kind === "money") {
    const cents = parseRandsToCents(text);
    return cents == null ? { ok: false } : { ok: true, value: cents };
  }
  if (kind === "number") {
    const n = typedNumber(text);
    return n != null && n >= 0 ? { ok: true, value: n } : { ok: false };
  }
  if (kind === "date") {
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) ? { ok: true, value: text } : { ok: false };
  }
  return text.length > 4000 ? { ok: false } : { ok: true, value: text };
}

/**
 * The decision as resolve_edit_conflict takes it, from the review form: each field's choice
 * ("theirs", "mine" or "typed") and, for "typed", the value typed. Null when a field has no valid choice.
 */
export function decisionValues(
  c: Pick<ConflictRow, "entity" | "kind" | "fields">,
  form: { get(name: string): FormDataEntryValue | null },
): Record<string, unknown> | null {
  if (c.kind === "delete") {
    const choice = String(form.get("choice") ?? "");
    if (choice !== "delete" && choice !== "keep") return null;
    return { $delete: choice === "delete" };
  }
  const out: Record<string, unknown> = {};
  for (const [column, field] of Object.entries(c.fields)) {
    // A value typed in is the choice, whichever button is ticked: typing it is choosing it.
    const typedRaw = String(form.get(`typed_${column}`) ?? "");
    const choice = typedRaw.trim() ? "typed" : String(form.get(`choice_${column}`) ?? "");
    if (choice === "theirs") out[column] = field.theirs ?? null;
    else if (choice === "mine") out[column] = field.mine ?? null;
    else if (choice === "typed") {
      const typed = typedValue(c.entity, column, String(form.get(`typed_${column}`) ?? ""));
      if (!typed.ok) return null;
      out[column] = typed.value;
    } else return null;
  }
  return out;
}

/** The people and vehicles a set of clashes names, to look up once. */
export function namedIds(rows: Pick<ConflictRow, "entity" | "fields" | "mine_by" | "theirs_by" | "resolved_by">[]): {
  people: string[];
  vehicles: string[];
} {
  const people = new Set<string>();
  const vehicles = new Set<string>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const r of rows) {
    for (const p of [r.mine_by, r.theirs_by, r.resolved_by]) if (p) people.add(p);
    for (const [column, f] of Object.entries(r.fields ?? {})) {
      const kind = valueKind(r.entity, column);
      for (const v of [f.base, f.theirs, f.mine]) {
        if (typeof v !== "string" || !uuid.test(v)) continue;
        if (kind === "person") people.add(v);
        if (kind === "vehicle") vehicles.add(v);
      }
    }
  }
  return { people: [...people], vehicles: [...vehicles] };
}
