// Small, dependency-free CSV parser + machine-row validator, shared by the client
// preview and the server insert action so both agree on what's valid.

import { MACHINE_TYPES, MACHINE_STATUSES, METER_TYPES, defaultMeterFor as defaultMeterOf, isEquipmentEligible } from "@/lib/machine-options";
import { MACHINE_IMPORT_MAX_ROWS } from "@/lib/limits";
import { isBlankRow, parseCsv } from "@/lib/csv";
import { typedNumber } from "@/lib/typed-number";
import { t, type Lang } from "@/lib/i18n";

export const IMPORT_COLUMNS = [
  "name",
  "type",
  "make",
  "model",
  "year",
  "serial_no",
  "reg_no",
  "meter_type",
  "current_reading",
  // The day the reading was taken (20261105). A reading without one is dated today, and
  // the preview says so on that row rather than inventing the date silently.
  "reading_date",
  "status",
  "notes",
  // full (a fleet asset, the default) or equipment (support equipment, 20261114090100).
  // Last, so a sheet made from the older template still lines up.
  "profile",
] as const;

export const MAX_IMPORT_ROWS = MACHINE_IMPORT_MAX_ROWS;

type MachineInsert = {
  name: string;
  type: string;
  make: string | null;
  model: string | null;
  year: number | null;
  serial_no: string | null;
  reg_no: string | null;
  meter_type: string;
  current_reading: number | null;
  /** YYYY-MM-DD from the sheet, or null: the server then dates the reading today. */
  current_reading_date: string | null;
  status: string;
  notes: string | null;
  profile: "full" | "equipment";
  /** The business's own fields (B5), by key, from columns headed "field:<key>"; checked by the database. */
  customFields?: Record<string, string>;
};

type RowResult = {
  /** Its row in the sheet, as Excel numbers it, so somebody can go and find it. */
  line: number;
  cells: Record<string, string>;
  errors: string[];
  warnings: string[];
  valid: boolean;
  machine?: MachineInsert;
};

export type ParseResult = {
  headerError: string | null;
  /** The header cells we actually read, so a failure can name them back to the user. */
  headerFound: string[];
  rows: RowResult[];
  validCount: number;
  invalidCount: number;
};

const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, "_");

/** What people write for a kind of vehicle, a meter or a status, besides our own words for them. */
const ALSO: Record<"type" | "meter" | "status", Record<string, string>> = {
  type: {
    combineharvester: "harvester", stropers: "harvester", ldv: "bakkie", pickup: "bakkie", ute: "bakkie", lorry: "truck", trok: "truck", lorrie: "truck",
    pump: "pump_generator", generator: "pump_generator", genset: "pump_generator", pomp: "pump_generator", waterpomp: "pump_generator", waterpump: "pump_generator", kragopwekker: "pump_generator",
    atv: "atv_other", quad: "atv_other", quadbike: "atv_other", vierwiel: "atv_other", vierwielmotorfiets: "atv_other", other: "atv_other", ander: "atv_other",
    suv: "car", sedan: "car", motor: "car", kar: "car", paneelwa: "van", panelvan: "van", taxi: "minibus", shuttle: "minibus", kombi: "minibus",
    horse: "truck_tractor", mechanicalhorse: "truck_tractor", perd: "truck_tractor", voorhaker: "truck_tractor", semitrailer: "trailer", wa: "trailer", bike: "motorcycle", motorbike: "motorcycle",
    tlb: "earthmoving", digger: "earthmoving", excavator: "earthmoving", grader: "earthmoving", plant: "earthmoving", slootgrawer: "earthmoving",
    plough: "implement", planter: "implement", ploeg: "implement", spuit: "implement", sprayer: "implement", tool: "workshop_tool", gereedskap: "workshop_tool",
  },
  meter: { h: "hours", hr: "hours", hrs: "hours", hour: "hours", uur: "hours", ure: "hours", kms: "km", kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km", odometer: "km", no: "none", geen: "none", nee: "none" },
  status: { inuse: "active", ingebruik: "active", yes: "active", ja: "active", working: "active", spare: "standby", reserve: "standby", broken: "out_of_service", stukkend: "out_of_service", workshop: "in_workshop", werkswinkel: "in_workshop" },
};
const CODES: Record<"type" | "meter" | "status", { codes: readonly string[]; label: (code: string, lang: Lang) => string }> = {
  type: { codes: MACHINE_TYPES, label: (code, lang) => t(`machineType.${code}`, lang) },
  meter: { codes: METER_TYPES, label: (code, lang) => t(`meterType.${code}`, lang) },
  status: { codes: MACHINE_STATUSES, label: (code, lang) => t(`machineStatus.${code}`, lang) },
};

/**
 * Our code for what a sheet says in a column of ours: the code itself, the word on our screens in either language, or
 * what people write for it. A farm's own list says "Trekker" and "ure", and was refused line by line (29 Dec 2026). What
 * is not known comes back as it was, for the row to say so.
 */
export function importWord(kind: "type" | "meter" | "status", raw: string): string {
  const said = key(raw);
  if (!said) return "";
  const { codes, label } = CODES[kind];
  // "Pump / Generator" and "Truck tractor (horse)" answer to each of their words.
  const names = (code: string) => (["en", "af"] as const).flatMap((lang) => {
    const shown = label(code, lang);
    return [shown, ...shown.split(/[/()]/)].map(key);
  });
  return codes.find((c) => key(c) === said) ?? codes.find((c) => names(c)[0] === said || names(c).includes(said)) ?? ALSO[kind][said] ?? raw.toLowerCase();
}

/**
 * A column for one of the business's own fields (B5): headed "field:<key>" (the key shown on
 * /settings/fields). Returns the canonical heading, or null for any other column.
 */
export function fieldColumn(header: string): string | null {
  const h = norm(header);
  return /^field:[a-z][a-z0-9_]{0,39}$/.test(h) ? h : null;
}

/**
 * What is already on the farm, so a re-run of the same sheet does not add the fleet twice.
 * Serial and registration identify a machine; a name does not (two "Bakkie"s are normal),
 * so a matching name only warns.
 */
export type ExistingMachines = {
  names: string[];
  serials: string[];
  regs: string[];
  /**
   * `machineKey` of each machine already here (name, type, make, model, year). A row with
   * NO serial and NO registration that matches one exactly is refused: re-running the same
   * sheet would otherwise add every unidentified row again (BRIEF section 19, "duplicate
   * handling beyond display name"). Two different machines can share a name, so a name alone
   * still only warns. Optional so an older caller keeps working.
   */
  keys?: string[];
};

/** Name, type, make, model and year, as one comparable string. */
export function machineKey(m: { name: string; type: string | null; make: string | null; model: string | null; year: number | string | null }): string {
  const part = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return [m.name, m.type, m.make, m.model, m.year].map(part).join("|");
}

/** Case, spaces and dashes do not make a different serial or registration. */
export const idKey = (v: string) => v.toUpperCase().replace(/[\s-]/g, "");

/** Today as YYYY-MM-DD on the farm's calendar. */
function farmToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

/**
 * A reading date as the sheet spells it, to YYYY-MM-DD, or null when it is not a real day.
 * ISO (2026-07-29, 2026/07/29) and South African day-first (29/07/2026, 29-07-2026).
 * Month-first is not accepted: "07/08/2026" means 7 August here, and guessing the other
 * way would quietly date a reading a month out.
 */
export function parseReadingDate(raw: string): string | null {
  const v = raw.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(v);
  if (match) { y = +match[1]; m = +match[2]; d = +match[3]; }
  else if ((match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(v))) { d = +match[1]; m = +match[2]; y = +match[3]; }
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The meter a machine type normally has, the same default the Add machine form uses. */
export function defaultMeterFor(type: string): "hours" | "km" {
  return defaultMeterOf(type) === "km" ? "km" : "hours";
}

/** Parse + validate a machines CSV. Returns per-row results for the preview and
 *  the valid MachineInsert objects for the server to persist. */
export function validateCsv(
  text: string,
  existing: ExistingMachines = { names: [], serials: [], regs: [] },
  today: string = farmToday(),
): ParseResult {
  const onFarm = {
    names: new Set(existing.names.map((n) => n.trim().toLowerCase())),
    serials: new Set(existing.serials.map(idKey)),
    regs: new Set(existing.regs.map(idKey)),
  };
  const seenSerials = new Set<string>();
  const seenRegs = new Set<string>();
  const onFarmKeys = new Set(existing.keys ?? []);
  const seenKeys = new Set<string>();
  const grid = parseCsv(text, { keepBlank: true });
  const top = grid.findIndex((r) => !isBlankRow(r));
  if (top < 0) {
    return { headerError: "empty", headerFound: [], rows: [], validCount: 0, invalidCount: 0 };
  }
  const header = grid[top].map(norm);
  // Report the header back in the user's own spelling, the normalised form is ours.
  const headerFound = grid[top].map((h) => h.trim()).filter((h) => h !== "");
  if (!header.includes("name")) {
    return {
      headerError: "missing_name_column",
      headerFound,
      rows: [],
      validCount: 0,
      invalidCount: 0,
    };
  }
  const idx = (col: string) => header.indexOf(col);
  const customColumns = [...new Set(header.filter((h) => fieldColumn(h) !== null))];

  const seen = new Map<string, number>();
  const rows: RowResult[] = [];
  for (let r = top + 1; r < grid.length; r++) {
    const raw = grid[r];
    if (isBlankRow(raw)) continue;
    const get = (col: string) => {
      const i = idx(col);
      return i >= 0 && i < raw.length ? raw[i].trim() : "";
    };
    const cells: Record<string, string> = {};
    for (const c of IMPORT_COLUMNS) cells[c] = get(c);

    const errors: string[] = [];
    const warnings: string[] = [];

    const name = get("name");
    if (!name) errors.push("name_required");

    const type = importWord("type", get("type"));
    if (!type) errors.push("type_required");
    else if (!MACHINE_TYPES.includes(type as (typeof MACHINE_TYPES)[number])) errors.push("type_invalid");

    // A blank meter type follows the machine type (a bakkie is in kilometres), and a blank
    // status is active; both are shown on the row so a kilometre truck is not imported as
    // hours without anybody seeing it.
    const meterRaw = importWord("meter", get("meter_type"));
    const meter_type = meterRaw || defaultMeterFor(type);
    if (!meterRaw) warnings.push(meter_type === "km" ? "meter_defaulted_km" : "meter_defaulted_hours");
    if (!METER_TYPES.includes(meter_type as (typeof METER_TYPES)[number])) errors.push("meter_invalid");

    const statusRaw = importWord("status", get("status"));
    const status = statusRaw || "active";
    if (!statusRaw) warnings.push("status_defaulted");
    if (!MACHINE_STATUSES.includes(status as (typeof MACHINE_STATUSES)[number])) errors.push("status_invalid");

    // The profile: blank is a fleet asset; equipment only for a type that may hold it. The
    // database refuses the same, and counts the space, on the insert.
    const profileRaw = get("profile").toLowerCase().replace(/[^a-z]/g, "");
    const profile: "full" | "equipment" | null =
      profileRaw === "" || ["full", "fleet", "fleetasset", "vol", "vloot", "vlootbate"].includes(profileRaw)
        ? "full"
        : ["equipment", "supportequipment", "support", "toerusting", "ondersteuningstoerusting", "ondersteuning"].includes(profileRaw)
          ? "equipment"
          : null;
    if (profile === null) errors.push("profile_invalid");
    else if (profile === "equipment" && type && !isEquipmentEligible(type)) errors.push("profile_not_eligible");

    const yearStr = get("year");
    let year: number | null = null;
    if (yearStr) {
      // A whole four-digit year only: parseInt read "2019abc" or "20.5" as a year.
      const y = /^\d{4}$/.test(yearStr) ? Number(yearStr) : NaN;
      if (!Number.isFinite(y) || y < 1900 || y > 2100) errors.push("year_invalid");
      else year = y;
    }

    const readingStr = get("current_reading");
    let current_reading: number | null = null;
    if (readingStr) {
      const n = typedNumber(readingStr);
      if (n === null || n < 0) errors.push("reading_invalid");
      else current_reading = n;
    }
    // "none" is a machine without a meter, not an unknown reading.
    if (current_reading !== null && meter_type === "none") errors.push("reading_without_meter");

    const dateStr = get("reading_date");
    let current_reading_date: string | null = null;
    if (dateStr) {
      const parsedDate = parseReadingDate(dateStr);
      if (!parsedDate || parsedDate < "1990-01-01") errors.push("reading_date_invalid");
      else if (parsedDate > today) errors.push("reading_date_future");
      else if (current_reading === null) warnings.push("reading_date_unused");
      else current_reading_date = parsedDate;
    } else if (current_reading !== null) {
      warnings.push("reading_date_today");
    }

    // Already on the farm, or twice in this sheet: refused, so running the same file
    // again adds nothing. Only serial and registration count; names only warn.
    const serial = get("serial_no");
    const reg = get("reg_no");
    if (serial) {
      const k = idKey(serial);
      if (onFarm.serials.has(k)) errors.push("serial_on_farm");
      else if (seenSerials.has(k)) errors.push("serial_twice");
      seenSerials.add(k);
    }
    if (reg) {
      const k = idKey(reg);
      if (onFarm.regs.has(k)) errors.push("reg_on_farm");
      else if (seenRegs.has(k)) errors.push("reg_twice");
      seenRegs.add(k);
    }
    // No serial and no registration: the whole description is all there is to go on. The
    // same machine already here, or the same row twice, is refused rather than added again.
    if (name && !serial && !reg) {
      const k = machineKey({ name, type, make: get("make"), model: get("model"), year: yearStr });
      if (onFarmKeys.has(k)) errors.push("same_on_farm");
      else if (seenKeys.has(k)) errors.push("same_twice");
      seenKeys.add(k);
    }
    if (name && onFarm.names.has(name.toLowerCase()) && !errors.includes("same_on_farm")) warnings.push("name_on_farm");

    if (name) {
      const key = name.toLowerCase();
      if (seen.has(key)) warnings.push("duplicate_name");
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }

    const valid = errors.length === 0;
    rows.push({
      line: r + 1,
      cells,
      errors,
      warnings,
      valid,
      machine: valid
        ? {
            name,
            type,
            make: get("make") || null,
            model: get("model") || null,
            year,
            serial_no: get("serial_no") || null,
            reg_no: get("reg_no") || null,
            meter_type,
            current_reading,
            current_reading_date,
            status,
            notes: get("notes") || null,
            profile: profile ?? "full",
            ...(customColumns.length ? { customFields: Object.fromEntries(customColumns
              .map((c) => [c.slice("field:".length), get(c)] as const).filter(([, v]) => v !== "")) } : {}),
          }
        : undefined,
    });
  }

  return {
    headerError: null,
    headerFound,
    rows,
    validCount: rows.filter((r) => r.valid).length,
    invalidCount: rows.filter((r) => !r.valid).length,
  };
}

// == Column mapping ===========================================================
//
// Headers used to be validated against a fixed set, so a real farm's spreadsheet -
// Afrikaans headings, columns in a different order, an extra column the office added -
// failed wholesale. Every farm already has a machine list; making them retype it into
// our template is why import did not get used.
//
// Mapping happens entirely in the BROWSER: the user's grid is re-serialised into the
// canonical column order before it is posted, so `importMachines` and `validateCsv`
// still receive exactly the sheet they always did. Nothing server-side changes.

/** "Leave this column out", a real choice, not an absent one. */
export const SKIP_COLUMN = "";

/**
 * What a farm is likely to call each of our columns. Afrikaans first-class, because
 * invites default to `af` and these sheets are usually written by the farm office.
 */
const ALIASES: Record<(typeof IMPORT_COLUMNS)[number], string[]> = {
  name: ["name", "naam", "machine", "masjien", "voertuig", "vehicle", "asset", "bate", "beskrywing", "description", "item"],
  type: ["type", "tipe", "soort", "kind", "category", "kategorie", "klas", "class"],
  make: ["make", "fabrikaat", "merk", "brand", "handelsmerk", "manufacturer", "vervaardiger"],
  model: ["model", "modelnommer", "modelno", "variant"],
  year: ["year", "jaar", "modelyear", "jaarmodel", "yearmodel"],
  serial_no: ["serialno", "serial", "serialnumber", "serienommer", "serienr", "vin", "chassis", "chassisno", "engineno"],
  reg_no: ["regno", "reg", "registration", "registrasie", "registrasienommer", "numberplate", "nommerplaat", "licenceplate", "licenseplate", "plate"],
  meter_type: ["metertype", "meter", "metertipe", "unit", "eenheid", "measure"],
  current_reading: ["currentreading", "reading", "lesing", "hours", "ure", "uur", "hourmeter", "uurmeter", "km", "kilometers", "kilometres", "odometer", "odo", "mileage"],
  reading_date: ["readingdate", "dateread", "readon", "lesingdatum", "datumgelees", "meterdate", "meterdatum"],
  status: ["status", "toestand", "state", "condition"],
  notes: ["notes", "note", "notas", "nota", "opmerkings", "comment", "comments", "kommentaar", "remarks"],
  profile: ["profile", "profiel", "assetkind", "batesoort", "equipment", "toerusting"],
};

/** Strip everything that varies between spellings: case, spaces, punctuation. */
const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Guess which canonical column each of the user's headings means. Returns one entry per
 * header in the file, in file order; `SKIP_COLUMN` means "leave it out". A canonical
 * column is never guessed twice, the first, best match wins and later look-alikes fall
 * through to skip, so the user resolves the ambiguity rather than us silently picking.
 */
export function guessMapping(headers: string[]): string[] {
  const taken = new Set<string>();
  const exact: string[] = headers.map(() => SKIP_COLUMN);

  // A column for one of the business's own fields keeps its heading (B5).
  headers.forEach((h, i) => {
    const f = fieldColumn(h);
    if (f && !taken.has(f)) { exact[i] = f; taken.add(f); }
  });

  // Pass 1: exact alias hits, which are the confident ones.
  headers.forEach((h, i) => {
    if (exact[i] !== SKIP_COLUMN) return;
    const k = key(h);
    for (const col of IMPORT_COLUMNS) {
      if (taken.has(col)) continue;
      if (ALIASES[col].some((a) => key(a) === k)) {
        exact[i] = col;
        taken.add(col);
        return;
      }
    }
  });

  // Pass 2: substring hits for the ones still unclaimed ("hours worked", "reg nr").
  headers.forEach((h, i) => {
    if (exact[i] !== SKIP_COLUMN) return;
    const k = key(h);
    if (!k) return;
    for (const col of IMPORT_COLUMNS) {
      if (taken.has(col)) continue;
      if (ALIASES[col].some((a) => k.includes(key(a)) || key(a).includes(k))) {
        exact[i] = col;
        taken.add(col);
        return;
      }
    }
  });

  return exact;
}

/**
 * Re-serialise the user's sheet into our canonical column order using `mapping`
 * (one entry per source column). The result is an ordinary CSV that `validateCsv` and
 * `importMachines` read exactly as if the farm had used our template.
 */
export function applyMapping(text: string, mapping: string[]): string {
  // Blank lines stay, so a row keeps the number it has in the sheet.
  const grid = parseCsv(text, { keepBlank: true });
  const top = grid.findIndex((r) => !isBlankRow(r));
  if (top < 0) return "";

  const sourceFor = new Map<string, number>();
  mapping.forEach((col, i) => {
    if (col && !sourceFor.has(col)) sourceFor.set(col, i);
  });

  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // The business's own fields follow our columns, in the sheet's order (B5).
  const fields = [...sourceFor.keys()].filter((c) => fieldColumn(c) === c);
  const columns = [...IMPORT_COLUMNS, ...fields];
  const out: string[] = [...grid.slice(0, top).map(() => ""), columns.join(",")];
  for (let r = top + 1; r < grid.length; r++) {
    const row = grid[r];
    out.push(
      columns.map((col) => {
        const i = sourceFor.get(col);
        return i == null ? "" : esc((row[i] ?? "").trim());
      }).join(","),
    );
  }
  return out.join("\n") + "\n";
}

/** The header row as the file spells it, what the mapping UI shows on the left. */
export function readHeaders(text: string): string[] {
  const grid = parseCsv(text);
  return grid.length === 0 ? [] : grid[0].map((h) => h.trim());
}
