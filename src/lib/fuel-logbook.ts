/**
 * The SARS diesel-refund logbooks, as rows.
 *
 * `SCOPE.md` §9 sells this module on one promise: the rebate "stands or fall on logbooks",
 * and FLEETWISE produces the records. A claim is audited against two trails:
 *
 *   * STORAGE, what came into the tank, what went out of it, what was moved to another tank and
 *     what was measured, with the litres before and after every line, so the diesel can be
 *     followed from the supplier's invoice to the machine;
 *   * USAGE, every draw, with the machine, the activity it was doing, the meter reading
 *     and who drew it, so eligible use can be told from ineligible use.
 *
 * DRAFT, AND IT SAYS SO
 * =============================================================================
 * These columns are modelled on the published SARS layout; nobody at SARS has confirmed
 * THIS file. Every export therefore carries a first line saying it must be checked by the
 * farmer's accountant before a claim, and the screen says the same before the download.
 * `SCOPE.md` §9 already requires that disclaimer in the product, the records are ours, the
 * claim is theirs.
 *
 * Pure. No I/O, no Supabase client: the routes hand it rows and it hands back a grid, so
 * the download, a future PDF and any test see identical numbers.
 */

import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { activityLabel } from "@/lib/fuel";

type Figure = number | string | null;

/**
 * One line of a tank's book as the database counts it (`fuel_tank_ledger`, 20261230090000): the same count the tank's
 * card shows, so the file ends on what the screen says. Until 30 Dec 2026 this file added up for itself: every period
 * began at nought litres, diesel moved between tanks was left out, and so was what the stick found.
 */
export type TankLine = {
  tank_id: string;
  tank_name: string;
  day: string;
  kind: "opening" | "bought" | "drawn" | "moved" | "measured";
  /** Signed for a draw and a move; what the stick found for a measurement; none for the opening line. */
  litres: Figure;
  opening_litres: Figure;
  closing_litres: Figure;
  machine_id: string | null;
  /** For a move: the tank at its other end. */
  other_tank_id: string | null;
  supplier: string | null;
  invoice_no: string | null;
};

export type LogbookIssue = {
  tank_id: string;
  machine_id: string | null;
  date: string;
  litres: number | null;
  meter_reading: number | null;
  activity: string | null;
  driver: string | null;
};

export type LogbookMachine = {
  id: string;
  name: string;
  reg_no: string | null;
  meter_type: string;
};

type Row = (string | number)[];

/** Litres and readings go out as numbers, so the accountant's own sums work on them. */
const figure = (v: Figure): string | number => (v == null || v === "" ? "" : Math.round(Number(v) * 100) / 100);

/** The vehicle a draw went into. Fuel for no vehicle in particular is the business's own use; a vehicle nobody can name any more is not. */
function drawnFor(machineId: string | null, machines: Map<string, LogbookMachine>, locale: Lang): string {
  if (!machineId) return t("logbook.farmUse", locale);
  return machines.get(machineId)?.name ?? t("fines.unknownVehicle", locale);
}

/**
 * The STORAGE logbook: every line of every tank, tank by tank, with the litres it leaves behind.
 *
 * What was in a tank at the start of the period is what the records before it add up to from the last time it was
 * measured. Before the first record that is nought and not a guess: an invented opening figure is the fastest way to
 * make a whole logbook indefensible.
 */
export function storageLogbookRows(
  lines: TankLine[],
  machines: Map<string, LogbookMachine>,
  tankNames: Map<string, string>,
  locale: Lang,
): Row[] {
  const head: Row = [
    t("logbook.colDate", locale), t("logbook.colOpening", locale), t("logbook.colIn", locale), t("logbook.colOut", locale),
    t("logbook.colMoved", locale), t("logbook.colMeasured", locale), t("logbook.colClosing", locale),
    t("logbook.colReference", locale), t("logbook.colDetail", locale),
  ];
  const rows: Row[] = [[t("logbook.draftNotice", locale)]];
  if (lines.length === 0) rows.push([], head);

  let tank: string | null = null;
  for (const l of lines) {
    // One file for every tank, each under its own heading: a business with three tanks should not have to
    // download three times and staple them together.
    if (l.tank_id !== tank) {
      tank = l.tank_id;
      rows.push([], [t("logbook.storageTitle", locale).replace("{tank}", () => l.tank_name)], [], head);
    }
    const signed = Number(l.litres ?? 0);
    const other = (l.other_tank_id && tankNames.get(l.other_tank_id)) || t("logbook.colTank", locale);
    const detail = {
      opening: () => t("logbook.openingLine", locale),
      bought: () => l.supplier ?? "",
      drawn: () => drawnFor(l.machine_id, machines, locale),
      moved: () => t(signed < 0 ? "logbook.movedTo" : "logbook.movedFrom", locale).replace("{tank}", () => other),
      measured: () => t("logbook.measuredLine", locale),
    }[l.kind]();
    rows.push([
      l.day,
      figure(l.opening_litres),
      l.kind === "bought" ? figure(signed) : "",
      l.kind === "drawn" ? figure(-signed) : "",
      l.kind === "moved" ? figure(signed) : "",
      l.kind === "measured" ? figure(signed) : "",
      figure(l.closing_litres),
      l.kind === "bought" ? (l.invoice_no ?? "") : "",
      detail,
    ]);
  }
  return rows;
}

/**
 * The USAGE logbook: one line per draw, with what the machine was doing.
 *
 * A draw with NO activity recorded is still listed, with the activity column empty. Leaving
 * it out would make the usage total disagree with the storage logbook's "issued" column, and
 * two of our own trails that disagree is exactly what an audit looks for. An empty cell is
 * a gap the farmer can fill; a missing row is one nobody can see.
 */
export function usageLogbookRows(
  issues: LogbookIssue[],
  machines: Map<string, LogbookMachine>,
  tankNames: Map<string, string>,
  locale: Lang,
): Row[] {
  const rows: Row[] = [
    [t("logbook.draftNotice", locale)],
    [],
    [t("logbook.usageTitle", locale)],
    [],
    [
      t("logbook.colDate", locale), t("logbook.colMachine", locale), t("logbook.colReg", locale), t("logbook.colActivity", locale),
      t("logbook.colLitres", locale), t("logbook.colMeter", locale), t("logbook.colMeterType", locale), t("logbook.colDriver", locale),
      t("logbook.colTank", locale),
    ],
  ];

  for (const i of [...issues].sort((a, b) => a.date.localeCompare(b.date))) {
    const machine = i.machine_id ? machines.get(i.machine_id) : undefined;
    rows.push([
      i.date,
      drawnFor(i.machine_id, machines, locale),
      machine?.reg_no ?? "",
      i.activity ? activityLabel(i.activity, locale) : "",
      figure(i.litres ?? 0),
      figure(i.meter_reading),
      machine && machine.meter_type !== "none" ? t(`meterType.${machine.meter_type}`, locale) : "",
      i.driver ?? "",
      tankNames.get(i.tank_id) ?? "",
    ]);
  }
  return rows;
}
