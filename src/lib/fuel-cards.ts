import { FUEL_CARD_MAX_ROWS } from "@/lib/limits";
import { typedNumber } from "@/lib/typed-number";
/**
 * Reading a fuel card statement, and the checks that make it worth reading. Banks each lay
 * these out differently, so columns are found by what they are usually called, in English and
 * Afrikaans. The file is parsed by the same CSV reader as the vehicle import.
 */

export const FILL_FLAGS = ["unknown_vehicle", "over_tank", "too_soon", "odometer_back", "odometer_jump"] as const;
export type FillFlag = (typeof FILL_FLAGS)[number];

/** Two fills this close together on one vehicle usually mean one of them is not for it. */
const TOO_SOON_HOURS = 3;

/** Further than any vehicle goes in a day: past this an odometer was keyed in wrong. The same figure as the database's (20261229130000). */
export const KM_A_DAY = 1500;

const MAX_FILL_ROWS = FUEL_CARD_MAX_ROWS;

type Column = "date" | "time" | "card" | "vehicle" | "driver" | "merchant" | "litres" | "amount" | "odometer";

const ALIASES: Record<Column, string[]> = {
  date: ["date", "datum", "transactiondate", "transdate", "transaksiedatum"],
  time: ["time", "tyd", "transactiontime"],
  card: ["card", "kaart", "cardnumber", "cardno", "kaartnommer", "fleetcard"],
  vehicle: ["reg", "registration", "regno", "vehicle", "vehiclereg", "registrasie", "voertuig", "fleetno", "vehicleregistration"],
  driver: ["driver", "bestuurder", "drywer", "drivername"],
  merchant: ["merchant", "site", "garage", "station", "handelaar", "merchantname", "location"],
  litres: ["litres", "liters", "quantity", "qty", "volume", "liter"],
  amount: ["amount", "value", "total", "bedrag", "rand", "transactionamount", "totalamount"],
  odometer: ["odometer", "odo", "km", "kilometres", "kilometers", "mileage", "odometerreading"],
};

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which column of the file is which. A file without the essentials says what is missing. */
export function findColumns(headers: string[]): { columns: Partial<Record<Column, number>>; missing: Column[] } {
  const columns: Partial<Record<Column, number>> = {};
  headers.forEach((header, index) => {
    const key = plain(header);
    for (const [column, names] of Object.entries(ALIASES) as [Column, string[]][]) {
      if (columns[column] === undefined && names.includes(key)) columns[column] = index;
    }
  });
  const missing = (["date", "litres", "amount"] as Column[]).filter((c) => columns[c] === undefined);
  return { columns, missing };
}

/** A registration, whatever the spacing: "ABC 123 GP" and "abc123gp" are one vehicle. */
export const plainReg = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * A figure on a statement. Where the file writes its decimals with a comma ("6 600,50"), as South African banks and Excel
 * do, a dot groups thousands and "45,500" litres are forty five and a half, not forty five thousand.
 */
function parseNumber(raw: string | undefined, commas: boolean): number | null {
  const text = (raw ?? "").replace(/[\sa-z]+$/i, "");
  return commas ? typedNumber(text.replace(/\./g, ""), 3) : typedNumber(text);
}

const LOCAL_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/;

/** dd/mm/yyyy, yyyy-mm-dd and dd-mm-yyyy, read as South African time; mm/dd/yyyy when the file is written that way. */
export function parseWhen(date: string | undefined, time?: string, monthFirst = false): string | null {
  const d = (date ?? "").trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(d);
  const local = LOCAL_DATE.exec(d);
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[monthFirst ? 1 : 2], local[monthFirst ? 2 : 1]] : null;
  if (!parts) return null;
  const [year, month, day] = parts.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const clock = /(\d{1,2}):(\d{2})/.exec(time || d.slice(10));
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${year}-${pad(month)}-${pad(day)}T${pad(Number(clock?.[1] ?? 12))}:${pad(Number(clock?.[2] ?? 0))}:00+02:00`;
  return Number.isNaN(Date.parse(stamp)) ? null : new Date(stamp).toISOString();
}

export type Fill = {
  occurredAt: string;
  cardRef: string;
  vehicleRef: string | null;
  driverRef: string | null;
  merchant: string | null;
  litres: number;
  amountCents: number;
  odometer: number | null;
};

/** Rows that can be read, and how many could not. Nothing unreadable is guessed at. */
export function readFills(rows: string[][], now = new Date()): { fills: Fill[]; skipped: number; missing: string[] } {
  const [headers, ...body] = rows;
  const { columns, missing } = findColumns(headers ?? []);
  if (missing.length > 0) return { fills: [], skipped: 0, missing };
  const cell = (row: string[], column: Column) => {
    const index = columns[column];
    return index === undefined ? undefined : row[index]?.trim();
  };
  const commas = body.some((row) => (["amount", "litres"] as Column[]).some((c) => /\d,\d{1,2}(\s*[a-z]+)?$/i.test(cell(row, c) ?? "")));
  // Some card companies write the month first. Only a day past the 12th tells, so the whole file is asked.
  const dates = body.map((row) => LOCAL_DATE.exec(cell(row, "date") ?? ""));
  const monthFirst = dates.some((d) => d && Number(d[2]) > 12) && !dates.some((d) => d && Number(d[1]) > 12);
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const fills: Fill[] = [];
  let skipped = 0;
  for (const row of body.slice(0, MAX_FILL_ROWS)) {
    if (row.every((c) => c.trim() === "")) continue;
    const occurredAt = parseWhen(cell(row, "date"), cell(row, "time"), monthFirst);
    const litres = parseNumber(cell(row, "litres"), commas);
    const amount = parseNumber(cell(row, "amount"), commas);
    // Nobody has filled up on a day still to come: a date like that was read wrong or written wrong.
    if (!occurredAt || occurredAt > tomorrow || litres == null || amount == null || litres < 0 || amount < 0) {
      skipped += 1;
      continue;
    }
    fills.push({
      occurredAt,
      cardRef: cell(row, "card") ?? "",
      vehicleRef: cell(row, "vehicle") || null,
      driverRef: cell(row, "driver") || null,
      merchant: cell(row, "merchant") || null,
      litres,
      amountCents: Math.round(amount * 100),
      odometer: parseNumber(cell(row, "odometer"), commas),
    });
  }
  return { fills, skipped, missing: [] };
}

export type KnownVehicle = {
  id: string;
  regKey: string;
  tankLitres: number | null;
  /** Its own kilometres and the day they were read; left out for a vehicle that does not count them. */
  km?: number | null;
  kmDay?: string | null;
};
/** A fill already on record: which vehicle it was, by what the statement called it, and what was wrong with it. */
export type PastFill = {
  machineId: string;
  occurredAt: string;
  odometer: number | null;
  vehicleRef?: string | null;
  cardRef?: string | null;
  flags?: readonly string[];
};
export type CheckedFill = Fill & { machineId: string | null; flags: FillFlag[] };

/** What the statement calls the vehicle: its registration, or else the card it was paid with. */
export const fillKey = (fill: { vehicleRef?: string | null; cardRef?: string | null }) =>
  plainReg(fill.vehicleRef) || (fill.cardRef?.trim() ? `card:${fill.cardRef.trim()}` : "");

/**
 * What somebody has said before: a registration or a card, and the vehicle it was. The latest answer counts for a
 * registration. A card that has paid for two vehicles says nothing, so a fill on it is asked about each time.
 */
export function rememberedVehicles(history: readonly PastFill[]): Map<string, string> {
  const known = new Map<string, string>();
  const shared = new Set<string>();
  for (const past of [...history].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))) {
    const key = fillKey(past);
    if (!key) continue;
    if (key.startsWith("card:") && (known.get(key) ?? past.machineId) !== past.machineId) shared.add(key);
    known.set(key, past.machineId);
  }
  for (const key of shared) known.delete(key);
  return known;
}

/** The odometer keyed in at the pump cannot be right, so it measures nothing (the same two as in `public.vehicle_fuel`). */
export const wrongOdometer = (flags: readonly string[] | null | undefined) => !!flags?.some((f) => f === "odometer_back" || f === "odometer_jump");

type Dial = { at: number; km: number };

/** From one odometer to the next: forwards, and no further than a vehicle goes in the days between. */
const follows = (from: Dial, to: Dial) =>
  to.km >= from.km && to.km - from.km <= KM_A_DAY * (Math.max(0, to.at - from.at) / (24 * 60 * 60 * 1000) + 1);

/**
 * The odometer of each fill against the ones before it. One that does not fit is flagged and left out of what follows, so
 * a slip of the finger is said once; when the next one fits THAT one, the meter really is there (a new instrument panel)
 * and it is the one to go by from then on.
 */
function dialCheck(start: Dial | null) {
  let good = start;
  let odd: Dial | null = null;
  return (now: Dial, flagged?: boolean): FillFlag | null => {
    if (flagged) { odd = now; return null; }
    if (!good || follows(good, now) || (odd && follows(odd, now))) { good = now; odd = null; return null; }
    odd = now;
    return now.km < good.km ? "odometer_back" : "odometer_jump";
  };
}

/** What looks wrong with one vehicle's fills, oldest first, against what came before them. */
export function flagFills(fills: readonly Fill[], vehicle: KnownVehicle, history: readonly PastFill[] = []): FillFlag[][] {
  const first = fills[0]?.occurredAt ?? "";
  const before = history.filter((p) => p.machineId === vehicle.id && p.occurredAt <= first).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  // The vehicle's own reading counts from the end of the day it was taken on: a fill earlier that day is not "back".
  const own = vehicle.km != null && vehicle.kmDay ? { at: Date.parse(`${vehicle.kmDay}T23:59:59+02:00`), km: Number(vehicle.km) } : null;
  const dial = dialCheck(null);
  let ownUsed = false;
  const readDial = (at: string, km: number, flagged?: boolean) => {
    const now = { at: Date.parse(at), km: Number(km) };
    if (own && !ownUsed && own.at <= now.at) { ownUsed = true; dial(own); }
    return dial(now, flagged);
  };
  for (const past of before) {
    if (past.odometer != null) readDial(past.occurredAt, past.odometer, wrongOdometer(past.flags));
  }
  let last = before.at(-1)?.occurredAt ?? null;
  return fills.map((fill) => {
    const flags: FillFlag[] = [];
    if (vehicle.tankLitres != null && fill.litres > Number(vehicle.tankLitres)) flags.push("over_tank");
    if (last && (Date.parse(fill.occurredAt) - Date.parse(last)) / (60 * 60 * 1000) < TOO_SOON_HOURS) flags.push("too_soon");
    last = fill.occurredAt;
    const odometer = fill.odometer != null && fill.odometer > 0 ? readDial(fill.occurredAt, fill.odometer) : null;
    if (odometer) flags.push(odometer);
    return flags;
  });
}

/** What a flag was held against, in figures: the slip can only be checked against something. */
export type FlagReason =
  | { flag: "over_tank"; tank: number }
  | { flag: "too_soon"; minutes: number }
  | { flag: "odometer_back" | "odometer_jump"; km: number; more: number; at: string };

/**
 * Why a fill was flagged (31 Dec 2026, open request 48). "More than the tank holds" did not say what the tank holds, so
 * nobody could tell a tank written down wrong from litres that went somewhere else. Worked out from what is on record
 * now: when that has since been put right, the flag stands without a reason rather than with a wrong one.
 */
export function flagReasons(fill: Pick<PastFill, "occurredAt" | "odometer" | "flags"> & { litres: number }, vehicle: KnownVehicle, history: readonly PastFill[]): FlagReason[] {
  const before = history.filter((p) => p.machineId === vehicle.id && p.occurredAt < fill.occurredAt).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const out: FlagReason[] = [];
  for (const flag of fill.flags ?? []) {
    if (flag === "over_tank") {
      const tank = Number(vehicle.tankLitres);
      if (vehicle.tankLitres != null && fill.litres > tank) out.push({ flag, tank });
    } else if (flag === "too_soon") {
      const minutes = before[0] ? (Date.parse(fill.occurredAt) - Date.parse(before[0].occurredAt)) / 60_000 : null;
      if (minutes != null && minutes < TOO_SOON_HOURS * 60) out.push({ flag, minutes });
    } else if ((flag === "odometer_back" || flag === "odometer_jump") && fill.odometer != null) {
      const own = vehicle.km != null && vehicle.kmDay ? [{ occurredAt: new Date(`${vehicle.kmDay}T23:59:59+02:00`).toISOString(), odometer: Number(vehicle.km), flags: [] }] : [];
      const last = [...before, ...own].filter((p) => p.odometer != null && !wrongOdometer(p.flags) && p.occurredAt < fill.occurredAt)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
      const more = last ? fill.odometer - Number(last.odometer) : 0;
      if (last && (flag === "odometer_back" ? more < 0 : more > 0)) out.push({ flag, km: Number(last.odometer), more, at: last.occurredAt });
    }
  }
  return out;
}

/** Match each fill to a vehicle and check it, oldest first, against what came before it. */
export function checkFills(
  fills: readonly Fill[],
  vehicles: readonly KnownVehicle[],
  /** The fills just before these, that the odometers and the times are held against. */
  history: readonly PastFill[] = [],
  /** Which vehicle each registration and card has been, however long ago. */
  memory: readonly PastFill[] = history,
): CheckedFill[] {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const byReg = new Map(vehicles.filter((v) => v.regKey).map((v) => [v.regKey, v.id]));
  const remembered = rememberedVehicles(memory);
  const checked = [...fills]
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
    .map((fill): CheckedFill => {
      const id = byReg.get(plainReg(fill.vehicleRef)) ?? remembered.get(fillKey(fill)) ?? null;
      return id && byId.has(id) ? { ...fill, machineId: id, flags: [] } : { ...fill, machineId: null, flags: ["unknown_vehicle"] };
    });
  for (const vehicle of new Set(checked.map((f) => f.machineId))) {
    if (!vehicle) continue;
    const own = checked.filter((f) => f.machineId === vehicle);
    flagFills(own, byId.get(vehicle)!, history).forEach((flags, i) => { own[i].flags = flags; });
  }
  return checked;
}

export type UnknownGroup<T> = { key: string; fills: T[] };

/** Fills nobody has said the vehicle of, one entry for each registration or card: it is one question, not fourteen. */
export function groupUnknown<T extends { id: string; vehicle_ref: string | null; card_ref: string }>(fills: readonly T[]): UnknownGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const fill of fills) {
    const key = fillKey({ vehicleRef: fill.vehicle_ref, cardRef: fill.card_ref }) || fill.id;
    groups.set(key, [...(groups.get(key) ?? []), fill]);
  }
  return [...groups.entries()].map(([key, list]) => ({ key, fills: list }));
}
