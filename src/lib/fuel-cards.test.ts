import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { t } from "@/lib/i18n";
import { checkFills, FILL_FLAGS, flagReasons, findColumns, groupUnknown, KM_A_DAY, parseWhen, plainReg, readFills, rememberedVehicles, type Fill } from "./fuel-cards";

test("columns are found under the names banks use, in either language", () => {
  const { columns, missing } = findColumns(["Transaction Date", "Vehicle Reg", "Liters", "Bedrag", "Odometer"]);
  assert.deepEqual(missing, []);
  assert.equal(columns.vehicle, 1);
  assert.equal(columns.amount, 3);
});

test("a file without the essentials says what it is missing", () => {
  assert.deepEqual(findColumns(["Date", "Reg"]).missing, ["litres", "amount"]);
});

test("registrations match whatever the spacing", () => {
  assert.equal(plainReg("abc 123 gp"), "ABC123GP");
  assert.equal(plainReg("ABC-123-GP"), "ABC123GP");
});

test("dates read as South African time, in the usual layouts", () => {
  assert.equal(parseWhen("05/10/2026", "08:30"), "2026-10-05T06:30:00.000Z");
  assert.equal(parseWhen("2026-10-05"), "2026-10-05T10:00:00.000Z");
  assert.equal(parseWhen("13/13/2026"), null);
  assert.equal(parseWhen("soon"), null);
});

test("a row that cannot be read is counted, not guessed at", () => {
  const { fills, skipped } = readFills([
    ["Date", "Reg", "Litres", "Amount"],
    ["05/10/2026", "ABC 123 GP", "300,5", "R 6 600,00"],
    ["not a date", "ABC 123 GP", "10", "20"],
    ["", "", "", ""],
  ]);
  assert.equal(fills.length, 1);
  assert.equal(skipped, 1);
  assert.equal(fills[0].litres, 300.5);
  assert.equal(fills[0].amountCents, 660000);
});

test("a file that writes its decimals with a comma is read that way throughout", () => {
  const rows = (litres: string, amount: string, km = "") => readFills([["Date", "Reg", "Litres", "Amount", "Odometer"], ["05/10/2026", "ABC 123 GP", "10,5", "100,00", ""], ["06/10/2026", "ABC 123 GP", litres, amount, km]]).fills[1];
  assert.deepEqual([rows("45,500", "1.234,50", "123.456").litres, rows("45,500", "1.234,50").amountCents, rows("45,500", "1.234,50", "123.456").odometer], [45.5, 123450, 123456]);
  // And one that writes a dot is not touched by it: "1,234" there is a thousand.
  const dots = readFills([["Date", "Litres", "Amount", "Km"], ["05/10/2026", "45.50 L", "R1,234", "123,456"]]).fills[0];
  assert.deepEqual([dots.litres, dots.amountCents, dots.odometer], [45.5, 123400, 123456]);
});

const fill = (over: Partial<Fill>): Fill => ({
  occurredAt: "2026-10-05T06:00:00.000Z",
  cardRef: "1234",
  vehicleRef: "ABC123GP",
  driverRef: null,
  merchant: null,
  litres: 100,
  amountCents: 220000,
  odometer: null,
  ...over,
});
const truck = { id: "t1", regKey: "ABC123GP", tankLitres: 400 };

test("a clean fill passes", () => {
  const [r] = checkFills([fill({})], [truck]);
  assert.equal(r.machineId, "t1");
  assert.deepEqual(r.flags, []);
});

test("a vehicle nobody knows is flagged and books to nothing", () => {
  const [r] = checkFills([fill({ vehicleRef: "ZZZ999GP" })], [truck]);
  assert.equal(r.machineId, null);
  assert.deepEqual(r.flags, ["unknown_vehicle"]);
});

test("more than the tank holds is flagged", () => {
  assert.deepEqual(checkFills([fill({ litres: 450 })], [truck])[0].flags, ["over_tank"]);
});

test("two fills too close together are flagged, however the file is ordered", () => {
  const out = checkFills(
    [fill({ occurredAt: "2026-10-05T07:00:00.000Z" }), fill({ occurredAt: "2026-10-05T06:00:00.000Z" })],
    [truck],
  );
  assert.deepEqual(out[0].flags, []);
  assert.deepEqual(out[1].flags, ["too_soon"]);
});

test("the last statement counts as history", () => {
  const [r] = checkFills(
    [fill({ odometer: 1000 })],
    [truck],
    [{ machineId: "t1", occurredAt: "2026-10-04T06:00:00.000Z", odometer: 1500 }],
  );
  assert.deepEqual(r.flags, ["odometer_back"]);
});

test("a file that writes the month first is read that way, and a day still to come is left out", () => {
  const day = (rows: string[]) => readFills([["Date", "Litres", "Amount"], ...rows.map((d) => [d, "40", "900"])], new Date("2026-12-01T10:00:00Z"));
  assert.deepEqual(day(["11/04/2026", "11/28/2026"]).fills.map((f) => f.occurredAt.slice(0, 10)), ["2026-11-04", "2026-11-28"]);
  assert.deepEqual(day(["04/11/2026", "28/11/2026"]).fills.map((f) => f.occurredAt.slice(0, 10)), ["2026-11-04", "2026-11-28"]);
  // Nothing says which it is: the South African order.
  assert.deepEqual(day(["04/11/2026"]).fills.map((f) => f.occurredAt.slice(0, 10)), ["2026-11-04"]);
  assert.deepEqual([day(["04/11/2027"]).fills.length, day(["04/11/2027"]).skipped], [0, 1]);
});

const at = (day: number, odometer: number | null, over: Partial<Fill> = {}) => fill({ occurredAt: `2026-10-${String(day).padStart(2, "0")}T06:00:00.000Z`, odometer, ...over });
const flags = (list: Fill[], vehicle = truck, history = [] as Parameters<typeof checkFills>[2]) => checkFills(list, [vehicle], history).map((f) => f.flags);

test("a slip of the finger at the pump is said once, and the next fill is held against the one before it", () => {
  assert.deepEqual(flags([at(1, 100_400), at(5, 1_009_000), at(9, 101_300)]), [[], ["odometer_jump"], []]);
  assert.deepEqual(flags([at(1, 100_400), at(5, 10_090), at(9, 101_300)]), [[], ["odometer_back"], []]);
});

test("two that agree with each other are where the meter really is: a new instrument panel is asked about once", () => {
  assert.deepEqual(flags([at(1, 250_000), at(5, 12), at(9, 700), at(13, 1_400)]), [[], ["odometer_back"], [], []]);
  // Also when the first of the two came on the statement before.
  const history = [
    { machineId: "t1", occurredAt: "2026-09-20T06:00:00.000Z", odometer: 250_000 },
    { machineId: "t1", occurredAt: "2026-09-28T06:00:00.000Z", odometer: 12, flags: ["odometer_back"] },
  ];
  assert.deepEqual(flags([at(1, 700)], truck, history), [[]]);
});

test("a fill is held against the vehicle's own kilometres, from the day after they were read", () => {
  const own = { ...truck, km: 100_000, kmDay: "2026-10-05" };
  assert.deepEqual(flags([at(5, 99_800), at(6, 99_900), at(7, 100_300)], own), [[], ["odometer_back"], []]);
  assert.deepEqual(flags([at(6, 190_000)], own), [["odometer_jump"]]);
});

test("a day's furthest is the same figure here and in the database", () => {
  const sql = readFileSync("supabase/migrations/20261229130000_card_fills_reach_the_vehicle.sql", "utf8");
  assert.match(sql, new RegExp(`v_current \\+ ${KM_A_DAY} \\* \\(v_day`));
});

test("a registration or a card somebody has explained is known from then on", () => {
  const memory = [
    { machineId: "t1", occurredAt: "2026-09-01T06:00:00.000Z", odometer: null, vehicleRef: "OLD 1 GP", cardRef: "77" },
    { machineId: "t1", occurredAt: "2026-09-02T06:00:00.000Z", odometer: null, vehicleRef: null, cardRef: "88" },
  ];
  const out = checkFills([fill({ vehicleRef: "old1gp" }), fill({ vehicleRef: null, cardRef: "88" }), fill({ vehicleRef: null, cardRef: "77" })], [truck], [], memory);
  // Card 77 always came with a registration, so on its own it has said nothing yet.
  assert.deepEqual(out.map((f) => f.machineId), ["t1", "t1", null]);
  // Not a vehicle that has gone since.
  assert.equal(checkFills([fill({ vehicleRef: "OLD 1 GP" })], [], [], memory)[0].machineId, null);
});

test("the latest answer counts for a registration, and a card two vehicles share answers nothing", () => {
  const past = (machineId: string, day: number, over: object) => ({ machineId, occurredAt: `2026-10-0${day}T06:00:00.000Z`, odometer: null, ...over });
  const known = rememberedVehicles([past("b", 3, { vehicleRef: "X1" }), past("a", 1, { vehicleRef: "X 1" }), past("a", 1, { cardRef: "9" }), past("b", 2, { cardRef: "9" }), past("a", 1, { cardRef: "8" })]);
  assert.deepEqual([...known.entries()].sort(), [["X1", "b"], ["card:8", "a"]]);
});

test("fills nobody knows are one question for each registration or card", () => {
  const row = (id: string, vehicle_ref: string | null, card_ref = "") => ({ id, vehicle_ref, card_ref });
  const groups = groupUnknown([row("1", "CA 1"), row("2", null, "9"), row("3", "ca1"), row("4", null), row("5", null), row("6", null, "9")]);
  assert.deepEqual(groups.map((g) => g.fills.map((f) => f.id).join("")), ["13", "26", "4", "5"]);
});

test("every kind of doubt has its words in both languages", () => {
  for (const flag of FILL_FLAGS) for (const lang of ["en", "af"] as const) {
    assert.notEqual(t(`fuelCards.flag.${flag}`, lang), `fuelCards.flag.${flag}`);
  }
});

test("a flagged fill says what it was held against", () => {
  const v = { id: "v1", regKey: "ABC123GP", tankLitres: 76, km: 68_999, kmDay: "2026-12-20" };
  const history = [
    { machineId: "v1", occurredAt: "2026-12-01T06:00:00.000Z", odometer: 68_000, flags: [] },
    // Said wrong before: nothing is held against it.
    { machineId: "v1", occurredAt: "2026-12-02T06:00:00.000Z", odometer: 86_000, flags: ["odometer_jump"] },
    { machineId: "v2", occurredAt: "2026-12-03T07:30:00.000Z", odometer: 5, flags: [] },
    { machineId: "v1", occurredAt: "2026-12-03T06:40:00.000Z", odometer: null, flags: [] },
  ];
  const at = (flags: string[], more: object = {}) => flagReasons({ occurredAt: "2026-12-03T08:00:00.000Z", odometer: 67_500, litres: 84, flags, ...more }, v, history);
  assert.deepEqual(at(["over_tank"]), [{ flag: "over_tank", tank: 76 }]);
  assert.deepEqual(at(["too_soon"]), [{ flag: "too_soon", minutes: 80 }]);
  assert.deepEqual(at(["odometer_back"]), [{ flag: "odometer_back", km: 68_000, more: -500, at: "2026-12-01T06:00:00.000Z" }]);
  assert.deepEqual(at(["odometer_jump"], { odometer: 80_000 }), [{ flag: "odometer_jump", km: 68_000, more: 12_000, at: "2026-12-01T06:00:00.000Z" }]);
  // Put right since: no reason is better than a wrong one.
  assert.deepEqual(at(["over_tank"], { litres: 70 }), []);
  assert.deepEqual(flagReasons({ occurredAt: "2026-11-01T08:00:00.000Z", odometer: 5, litres: 1, flags: ["odometer_back", "too_soon"] }, v, history), []);
  // The vehicle's own reading counts from the end of its day.
  assert.deepEqual(flagReasons({ occurredAt: "2026-12-21T08:00:00.000Z", odometer: 60_000, litres: 1, flags: ["odometer_back"] }, v, history).map((r) => "km" in r && r.km), [68_999]);
});
