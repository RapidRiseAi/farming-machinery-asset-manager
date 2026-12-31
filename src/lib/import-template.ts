import { IMPORT_COLUMNS } from "@/app/(app)/machines/import/csv";
import { t, type Lang } from "@/lib/i18n";
import { MACHINE_STATUSES, MACHINE_TYPES, METER_TYPES } from "@/lib/machine-options";
import type { SheetGrid } from "@/lib/xlsx";

/**
 * The sheets a business fills in and brings back, in its own language, as Excel files: opened, filled in, saved and
 * chosen again, with no "save as CSV" in between. The import reads the headings and the words in both languages
 * (`guessMapping`, `importWord`), so what is written here is what it understands; import-template.test.ts holds the two
 * together.
 */

/** The word on the screen for a column of the vehicle import. */
export function columnLabel(column: string, locale: Lang): string {
  const key: Record<string, string> = { serial_no: "serialNo", reg_no: "regNo", meter_type: "meterType", current_reading: "reading", reading_date: "readingDate" };
  return t(`machines.${key[column] ?? column}`, locale);
}

/** Three examples, and a second sheet that says what may stand in each column. */
export function vehicleTemplate(locale: Lang): { rows: SheetGrid; help: SheetGrid } {
  const type = (code: string) => t(`machineType.${code}`, locale);
  const meter = (code: string) => t(`meterType.${code}`, locale);
  const status = (code: string) => t(`machineStatus.${code}`, locale);
  const [full, equipment] = [t("importTemplate.full", locale), t("importTemplate.equipment", locale)];
  const say = (column: string, words: readonly string[]) => t(`importTemplate.${column}`, locale).replace("{list}", () => words.join(", "));
  return {
    rows: [
      IMPORT_COLUMNS.map((c) => columnLabel(c, locale)),
      [t("importTemplate.example1", locale), type("tractor"), "John Deere", "6155M", 2019, "1LV6155MABC123", "CA123456", meter("hours"), 4200.5, "2026-10-01", status("active"), "", full],
      [t("importTemplate.example2", locale), type("bakkie"), "Toyota", "Hilux", 2021, "", "CF 45 678", meter("km"), 68900, "2026-10-01", status("active"), "", full],
      [t("importTemplate.example3", locale), type("pump_generator"), "Honda", "WB30", 2021, "", "", meter("none"), "", "", status("standby"), "", equipment],
    ],
    help: [
      [t("importTemplate.column", locale), t("importTemplate.goesIn", locale)],
      ...IMPORT_COLUMNS.map((c) => [
        columnLabel(c, locale),
        say(c, c === "type" ? MACHINE_TYPES.map(type) : c === "meter_type" ? METER_TYPES.map(meter) : c === "status" ? MACHINE_STATUSES.map(status) : [full, equipment]),
      ]),
    ],
  };
}

/** The readings sheet: which vehicle, which day, what the meter said. */
export function readingsTemplate(locale: Lang): SheetGrid {
  return [
    ["vehicle", "date", "reading", "unit"].map((c) => t(`importTemplate.readings.${c}`, locale)),
    [t("importTemplate.example1", locale), "2026-11-10", 4231.5, t("importTemplate.readings.hours", locale)],
    [t("importTemplate.example2", locale), "2026-11-10", 69420, "km"],
  ];
}
