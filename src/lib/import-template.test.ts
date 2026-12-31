/** The sheet we give is the sheet we take back: out as Excel, in as Excel, in both languages, with nothing left to fix. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyMapping, guessMapping, importWord, IMPORT_COLUMNS, readHeaders, validateCsv } from "@/app/(app)/machines/import/csv";
import { t } from "@/lib/i18n";
import { MACHINE_STATUSES, MACHINE_TYPES, METER_TYPES } from "@/lib/machine-options";
import { csvText } from "./csv";
import { readingsSheet } from "./import-staging";
import { readingsTemplate, vehicleTemplate } from "./import-template";
import { workbookRows } from "./sheet-file";
import { buildXlsx, gridSheet } from "./xlsx";

const none = { names: [], serials: [], regs: [] };
const LANGS = ["en", "af"] as const;
/** Saved by Excel, chosen again. */
const back = async (...sheets: Parameters<typeof buildXlsx>[0]) => csvText(await workbookRows(new Uint8Array(buildXlsx(sheets))));
const bringIn = (text: string) => validateCsv(applyMapping(text, guessMapping(readHeaders(text))), none, "2026-12-29");

for (const lang of LANGS) {
  test(`the vehicle template comes back whole (${lang})`, async () => {
    const { rows, help } = vehicleTemplate(lang);
    const text = await back(gridSheet("list", rows), gridSheet("help", help));
    assert.deepEqual(guessMapping(readHeaders(text)), [...IMPORT_COLUMNS]);
    const result = bringIn(text);
    assert.deepEqual(result.rows.map((r) => r.errors), [[], [], []]);
    assert.deepEqual(
      result.rows.map((r) => [r.machine?.type, r.machine?.meter_type, r.machine?.current_reading, r.machine?.current_reading_date, r.machine?.status, r.machine?.profile, r.machine?.year]),
      [["tractor", "hours", 4200.5, "2026-10-01", "active", "full", 2019], ["bakkie", "km", 68900, "2026-10-01", "active", "full", 2021], ["pump_generator", "none", null, null, "standby", "equipment", 2021]],
    );
    assert.equal(help.length, IMPORT_COLUMNS.length + 1);
    for (const [, words] of help) assert.doesNotMatch(String(words), /importTemplate|\{list\}/);
  });

  test(`the readings template comes back whole (${lang})`, async () => {
    const r = readingsSheet(await back(gridSheet("readings", readingsTemplate(lang))));
    assert.ok(r.ok);
    assert.deepEqual(r.rows.map((x) => [x.date, x.reading, x.unit]), [["2026-11-10", "4231.5", "hours"], ["2026-11-10", "69420", "km"]]);
  });

  test(`every word on our own screens is understood (${lang})`, () => {
    for (const code of MACHINE_TYPES) assert.equal(importWord("type", t(`machineType.${code}`, lang)), code);
    for (const code of METER_TYPES) assert.equal(importWord("meter", t(`meterType.${code}`, lang)), code);
    for (const code of MACHINE_STATUSES) assert.equal(importWord("status", t(`machineStatus.${code}`, lang)), code);
  });
}

test("our codes stay what they are, and people's own words are known", () => {
  for (const code of MACHINE_TYPES) assert.equal(importWord("type", code), code);
  const said = { Trekker: "tractor", "Stroper": "harvester", LDV: "bakkie", Lorry: "truck", Horse: "truck_tractor", Quad: "atv_other", Pomp: "pump_generator", Sleepwa: "trailer", TLB: "earthmoving" };
  for (const [word, code] of Object.entries(said)) assert.equal(importWord("type", word), code, word);
  assert.equal(importWord("meter", "Ure"), "hours");
  assert.equal(importWord("type", "Spaceship"), "spaceship");
  assert.equal(importWord("type", " "), "");
});

test("a farm's own Afrikaans list, saved as CSV by Excel in South Africa", () => {
  const result = bringIn("Naam;Tipe;Fabrikaat;Jaar;Nommerplaat;Ure;Lesingdatum\r\nGroot Rooi;Trekker;Massey Ferguson;2016;;7 800,5;2026/11/30\r\nWit bakkie;Bakkie;Toyota;2021;CF 45 678;;\r\n");
  assert.deepEqual(result.rows.map((r) => r.errors), [[], []]);
  assert.equal(result.rows[0].machine?.current_reading, 7800.5);
  assert.equal(result.rows[0].machine?.current_reading_date, "2026-11-30");
  assert.equal(result.rows[1].machine?.meter_type, "km");
});

test("a row goes by the number the sheet itself shows, with the blank lines and a line above the headings counted", () => {
  const result = bringIn("\r\nName;Type\r\nLong Hilux;Bakkie\r\n;\r\nNo kind;\r\n");
  assert.deepEqual(result.rows.map((r) => [r.line, r.cells.name, r.valid]), [[3, "Long Hilux", true], [5, "No kind", false]]);
});
