import { buildXlsx, day, heading, moment, moneyCell, num, text, type XlsxCell, type XlsxSheet } from "@/lib/xlsx";

/**
 * The records of a business as Excel workbooks (31 Dec 2026, open request 48).
 *
 * The complete export held them as one line of JSON for each record, which other software reads and a farmer cannot open:
 * "Download my records" gave somebody whose account had stopped a file they could do nothing with. The lines stay in it,
 * and beside them stand these workbooks, one for each subject with a sheet for each kind of record: names in the place of
 * ids, amounts in rand, days and times as dates, and only the columns that hold something.
 *
 * Pure: it takes the rows and the names it was given, so it is tested without a database.
 */

type Row = Record<string, unknown>;

/** Each table's workbook and sheet, in the order they stand. */
export const SHEETS: Readonly<Record<string, readonly [book: string, sheet: string]>> = {
  machines: ["Vehicles", "Vehicles"], meter_readings: ["Vehicles", "Readings"], meter_replacements: ["Vehicles", "Meters replaced"],
  licences: ["Vehicles", "Licences"], asset_contracts: ["Vehicles", "Contracts"], finance_agreements: ["Vehicles", "Finance"],
  finance_instalments: ["Vehicles", "Finance instalments"], asset_aliases: ["Vehicles", "Nicknames"],
  asset_field_definitions: ["Vehicles", "Your own fields"], asset_field_values: ["Vehicles", "Your own fields filled in"],
  attachments: ["Vehicles", "Files"], manual_index: ["Vehicles", "Manuals"], record_flags: ["Vehicles", "Records to check"],
  asset_profile_changes: ["Vehicles", "Kind changed"], asset_classification_reviews: ["Vehicles", "Kind reviewed"],
  import_batches: ["Vehicles", "Imports"], import_rows: ["Vehicles", "Imported rows"],
  job_cards: ["Workshop", "Job cards"], job_card_lines: ["Workshop", "Job card lines"], job_card_service_lines: ["Workshop", "Services on job cards"],
  faults: ["Workshop", "Problems"], service_plan_lines: ["Workshop", "Service plans"], service_templates: ["Workshop", "Service plan templates"],
  watch_items: ["Workshop", "Things to watch"], work_requests: ["Workshop", "Work asked"], work_request_events: ["Workshop", "Work asked, history"],
  warranty_claims: ["Workshop", "Warranty claims"], calendar_tasks: ["Workshop", "Calendar tasks"], parts_catalogue: ["Workshop", "Parts list"],
  stock_items: ["Workshop", "Parts on the shelf"], stock_movements: ["Workshop", "Parts in and out"], service_kits: ["Workshop", "Service kits"],
  service_kit_items: ["Workshop", "Parts in service kits"],
  checklist_instances: ["Checklists and tyres", "Checklists filled in"], checklist_instance_values: ["Checklists and tyres", "Answers"],
  checklist_templates: ["Checklists and tyres", "Checklists"], checklist_template_fields: ["Checklists and tyres", "Questions"],
  tyres: ["Checklists and tyres", "Tyres"], tyre_fitments: ["Checklists and tyres", "Tyres fitted"], tyre_checks: ["Checklists and tyres", "Tyre checks"],
  cost_entries: ["Costs", "Costs"], budgets: ["Costs", "Budgets"], partner_documents: ["Costs", "Quotes and invoices"],
  partner_document_lines: ["Costs", "Their lines"],
  fuel_issues: ["Fuel", "Drawn"], fuel_deliveries: ["Fuel", "Delivered"], fuel_tanks: ["Fuel", "Tanks"], fuel_dips: ["Fuel", "Measured"],
  fuel_transfers: ["Fuel", "Moved between tanks"], fuel_card_transactions: ["Fuel", "Card fills"], fuel_card_statements: ["Fuel", "Card statements"],
  trips: ["Trips and drives", "Trips"], trip_jobs: ["Trips and drives", "Loads"], trip_income: ["Trips and drives", "Trip income"],
  trip_expenses: ["Trips and drives", "Trip costs"], trip_routes: ["Trips and drives", "Planned routes"],
  driving_sessions: ["Trips and drives", "Drives"], driving_events: ["Trips and drives", "Drive moments"], usage_logs: ["Trips and drives", "Who had what"],
  asset_positions: ["Trips and drives", "Positions"], incidents: ["Trips and drives", "Accidents"], fines: ["Trips and drives", "Fines"],
  users: ["People", "Team"], driver_credentials: ["People", "Driver licences"], user_farm_memberships: ["People", "Also on other sites"],
  farms: ["FLEETWISE account", "Business"], billing_invoices: ["FLEETWISE account", "Invoices"], billing_invoice_lines: ["FLEETWISE account", "Invoice lines"],
  billing_payments: ["FLEETWISE account", "Payments"], billing_change_quotes: ["FLEETWISE account", "Plan changes"],
  billing_account_credits: ["FLEETWISE account", "Credits"], storage_usage_snapshots: ["FLEETWISE account", "Storage used"],
  storage_charges: ["FLEETWISE account", "Storage charged"], done_for_you_quotes: ["FLEETWISE account", "Done-For-You quotes"],
  service_orders: ["FLEETWISE account", "Services from Rapid Rise"], service_work_entries: ["FLEETWISE account", "Time worked by Rapid Rise"],
};

/** What only the app needs: it stays in the JSON lines, so nothing is lost. */
const APP_ONLY = /^(farm_id|root_farm_id|deleted_at|deleted_by|sequence|currency|request_id|billed_through)$|^(client_|intake_)|(notified|reminded)_|_(hash|sha256|token|payload)$/;

const WORDS: Readonly<Record<string, string>> = {
  machine: "vehicle", machines: "vehicles", fault: "problem", workshop: "contractor", operator: "driver", qty: "quantity", no: "number",
  reg: "registration", lat: "latitude", lng: "longitude", vat: "VAT", ai: "AI", saps: "SAPS", incl: "with VAT", pod: "proof of delivery",
  km: "km", l: "litre", id: "",
};

/** What a figure is counted in: it stands behind the name, as on the app's own downloads. */
const UNITS: readonly (readonly [RegExp, string])[] = [
  [/_cents$/, "R"], [/_bps$/, "%"], [/_kmh$/, "km/h"], [/_km$/, "km"], [/_mm$/, "mm"], [/_kpa$/, "kPa"], [/_kg$/, "kg"], [/_bytes$/, "bytes"],
  [/_l$/, "litres"], [/_m$/, "m"], [/_s$/, "seconds"],
];

/** "price_per_l_cents" is "Price per litre (R)", "machine_id" is "Vehicle", "created_at" is "Created". */
export function columnTitle(key: string, full = false): string {
  const unit = UNITS.find(([end]) => end.test(key));
  const bare = (unit ? key.replace(unit[0], "") : key).replace(/ex_vat/, "without_VAT").replace(/_user_id$/, "");
  const named = full ? bare : bare.replace(/_(at|on|id)$/, "").replace(/^by_user$/, "by");
  const words = named.split("_").map((w) => WORDS[w] ?? w).filter(Boolean).join(" ") || "Id";
  return `${words[0].toUpperCase()}${words.slice(1)}${unit ? ` (${unit[1]})` : ""}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Columns that hold one of a few set words: "in_progress" is read as "In progress". Typed text is never touched. */
const SET_WORDS = /(^|_)(status|type|kind|category|source|urgency|priority|role|profile|period|frequency|decision|entry|channel|provider|method|repeat|mode|change|plan|visibility|reason|axle|entity|unit|activity|code|pricing|group|language)$/;
const SAID: Readonly<Record<string, string>> = { operator: "Driver", fault: "Problem", machine: "Vehicle", equipment: "Support equipment", af: "Afrikaans", en: "English" };
const LONGEST = 32_000;

const cut = (s: string) => (s.length > LONGEST ? `${s.slice(0, LONGEST)}…` : s);

function cellOf(key: string, value: unknown, names: ReadonlyMap<string, string>): XlsxCell {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return text(value ? "Yes" : "No");
  if (typeof value === "number") return /_cents$/.test(key) ? moneyCell(value) : num(/_bps$/.test(key) ? value / 100 : value);
  if (typeof value === "string") {
    // Its own id stays: the JSON lines and other software know the record by it.
    if (UUID.test(value)) return text(key === "id" ? value : names.get(value) ?? value);
    if (/^\d{4}-\d\d-\d\d$/.test(value)) return day(value);
    if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(value)) return moment(value);
    if (SET_WORDS.test(key) && /^[a-z0-9]+(_[a-z0-9]+)*$/.test(value)) {
      const said = SAID[value] ?? value.replace(/_/g, " ");
      return text(`${said[0].toUpperCase()}${said.slice(1)}`);
    }
    return text(cut(value));
  }
  if (Array.isArray(value) && value.every((v) => v === null || typeof v !== "object")) {
    return value.length ? text(cut(value.map((v) => names.get(String(v)) ?? String(v).replace(/_/g, " ")).join(", "))) : null;
  }
  const json = JSON.stringify(value);
  return json === "{}" || json === "[]" ? null : text(cut(json));
}

/** Lines that belong to something stand under it: a job card's lines together, a checklist's answers together. */
const UNDER: Readonly<Record<string, string>> = {
  job_card_lines: "job_card_id", job_card_service_lines: "job_card_id", work_request_events: "work_request_id", partner_document_lines: "document_id",
  billing_invoice_lines: "invoice_id", finance_instalments: "agreement_id", checklist_instance_values: "instance_id", checklist_template_fields: "template_id",
  service_kit_items: "service_kit_id", trip_jobs: "trip_id", trip_income: "trip_id", trip_expenses: "trip_id", driving_events: "session_id", import_rows: "batch_id",
  service_plan_lines: "machine_id", licences: "machine_id", asset_contracts: "machine_id", asset_aliases: "machine_id", asset_field_values: "machine_id",
  driver_credentials: "user_id",
};
const NEXT = ["sort_order", "seq", "sequence", "row_no", "due_date", "occurred_at", "expiry_date", "task", "created_at"];
const NAME = ["name", "part_no", "label"];
/** The day a record happened on, the first of these that its kind has. */
const DAY = [
  "occurred_on", "occurred_at", "offence_date", "reading_date", "date_in", "date", "dipped_on", "checked_on", "fitted_on", "replaced_on", "measured_on",
  "recorded_at", "started_at", "due_date", "issue_date", "issued_on", "paid_at", "completed_at", "period_start", "created_at",
];
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * As somebody reads them (31 Dec 2026): lines under what they belong to, lists by name, and the rest with the newest first.
 * They come from the database in the order of their ids, which put a year of costs down in no order at all.
 */
export function inReadingOrder(table: string, rows: readonly Row[], names: ReadonlyMap<string, string>): readonly Row[] {
  const has = (keys: readonly string[]) => keys.filter((key) => rows.some((row) => row[key] != null));
  const said = (value: unknown) => (typeof value === "string" ? names.get(value) ?? value : value == null ? "" : String(value));
  const up = (key: string) => (a: Row, b: Row) => collator.compare(said(a[key]), said(b[key]));
  const under = UNDER[table];
  const [name] = under ? [] : has(NAME);
  // A record that has no day of its own of this kind (a job card not taken in yet) stands under the day it was made.
  const day = under || name ? undefined : has(DAY)[0];
  const at = (row: Row) => String((day && row[day]) ?? row.created_at ?? "");
  const compare: ((a: Row, b: Row) => number)[] = under ? [up(under), ...has(NEXT).slice(0, 2).map(up)]
    : name ? [up(name)]
      : [(a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0)];
  return [...rows].sort((a, b) => compare.reduce((so, next) => so || next(a, b), 0));
}

/** One table's rows as a sheet: a heading, a line for each record, its id last. */
export function recordsSheet(table: string, rows: readonly Row[], names: ReadonlyMap<string, string>): XlsxSheet {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) if (!seen.has(key)) { seen.add(key); keys.push(key); }
  const shown = [...keys.filter((k) => k !== "id" && !APP_ONLY.test(k)), ...(seen.has("id") ? ["id"] : [])]
    .map((key) => ({ key, cells: rows.map((row) => cellOf(key, row[key], names)) }))
    .filter((c) => c.cells.some((cell) => cell !== null));
  const titles = shown.map((c) => columnTitle(c.key));
  return {
    name: SHEETS[table]?.[1] ?? columnTitle(table),
    headed: true,
    rows: [
      shown.map((c, i) => heading(titles.indexOf(titles[i]) === titles.lastIndexOf(titles[i]) ? titles[i] : columnTitle(c.key, true))),
      ...rows.map((_, r) => shown.map((c) => c.cells[r])),
    ],
  };
}

/** More rows than this on one sheet go on in a workbook of their own: it keeps each one quick to open, and small to make. */
export const SHEET_ROWS = 25_000;

/**
 * The workbooks of one part, as files for the ZIP: "excel/Fuel.xlsx", and in the second part "excel/Fuel (part 2).xlsx".
 * Made one after the other, so that only one is held whole.
 */
export function recordWorkbooks(tables: ReadonlyMap<string, readonly Row[]>, part: number, names: ReadonlyMap<string, string>): { name: string; bytes: Uint8Array }[] {
  const order = Object.keys(SHEETS);
  const books = new Map<string, { table: string; rows: readonly Row[] }[]>();
  for (const table of [...tables.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
    const rows = inReadingOrder(table, tables.get(table) ?? [], names);
    for (let from = 0, n = 1; from < rows.length; from += SHEET_ROWS, n += 1) {
      const [book, sheet] = SHEETS[table] ?? ["Other", columnTitle(table)];
      const name = n === 1 ? book : `${sheet} ${n}`;
      books.set(name, [...(books.get(name) ?? []), { table, rows: rows.slice(from, from + SHEET_ROWS) }]);
    }
  }
  return [...books].map(([book, sheets]) => ({
    name: `excel/${book}${part > 1 ? ` (part ${part})` : ""}.xlsx`,
    bytes: buildXlsx(sheets.map((s) => recordsSheet(s.table, s.rows, names)), { pack: true }),
  }));
}

/** What stands in front when the first part is opened. */
export const READ_ME = {
  name: "Read me first.txt",
  text: [
    "YOUR RECORDS FROM FLEETWISE",
    "",
    "excel     Your records. Open these in Excel: one workbook for each subject, a sheet for each kind of record.",
    "files     Your photos, documents and voice notes. They can be in another part of this download.",
    "records   The same records once more, for other software: one line of JSON for each record.",
    "",
    "JOU REKORDS VAN FLEETWISE (die opskrifte is in Engels)",
    "",
    "excel     Jou rekords. Maak dit in Excel oop: een werkboek vir elke onderwerp, 'n blad vir elke soort rekord.",
    "files     Jou foto's, dokumente en stemnotas. Dit kan in 'n ander deel van hierdie aflaai wees.",
    "records   Dieselfde rekords weer, vir ander sagteware: een reël JSON vir elke rekord.",
    "",
  ].join("\r\n"),
};

type Contents = {
  tables: readonly { name: string; rows: number; status: string }[];
  files: readonly { archive_path: string; size: number; part: number }[];
  missing: readonly { bucket: string; reason: string }[];
  omitted: readonly string[];
};

const LEFT: Readonly<Record<string, string>> = { unavailable: "Not for you to read", capped: "Only the first rows: ask Rapid Rise for the rest" };
const WHY: Readonly<Record<string, string>> = { not_found: "No longer stored", refused: "Not for you to read" };

/** "What is in it": the export's own list of contents, for somebody who opens it in Excel. */
export function contentsWorkbook(contents: Contents): Buffer {
  const order = Object.keys(SHEETS);
  const tables = [...contents.tables].filter((t) => t.rows > 0 || t.status !== "ok").sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const sheets: XlsxSheet[] = [{
    name: "Records", headed: true,
    rows: [
      [heading("Workbook"), heading("Sheet"), heading("Records"), heading("Note")],
      ...tables.map((t) => [text(SHEETS[t.name]?.[0] ?? "Other"), text(SHEETS[t.name]?.[1] ?? columnTitle(t.name)), num(t.rows), LEFT[t.status] ? text(LEFT[t.status]) : null]),
    ],
  }];
  if (contents.files.length) sheets.push({
    name: "Photos and documents", headed: true,
    rows: [
      [heading("File"), heading("Size (MB)"), heading("In part")],
      ...contents.files.map((f) => [text(f.archive_path), num(Math.round(f.size / 10_000) / 100), num(f.part)]),
    ],
  });
  sheets.push({
    name: "Not in it", headed: true,
    rows: [
      [heading("What"), heading("Why")],
      ...contents.missing.map((m) => [text(`A file from ${m.bucket.replace(/-/g, " ")}`), text(WHY[m.reason] ?? "It could not be read")]),
      ...contents.omitted.map((line) => [text(line), null]),
    ],
  });
  return buildXlsx(sheets, { pack: true });
}
