/**
 * What the tyre screens decide, once SQL has done the cost arithmetic.
 *
 * Two of these matter more than the rest. A rate must never be printed for a tyre that has
 * run on both an hours machine and a km machine, because a sum of hours and kilometres
 * looks exactly like an answer. And "nobody has checked this tyre" must not read as "this
 * tyre is fine", because the unchecked one is precisely the one to go and look at.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { t } from "@/lib/i18n";
import { doubledPlaces, placeKey, placeText, samePlace, tyrePlace, tyreSaved } from "@/lib/tyre-words";
import {
  LEGAL_MIN_TREAD_MM, PLACE_KEYS, TYRE_AXLES, TYRE_STATUSES, WATCH_TREAD_MM, groupByMachine, ratePhrase, statusLook, treadForecast, treadLeftPct, treadLook,
  treadVerdict, tyreName, tyreShown, tyreSize, tyreTotals, wheelPlaces, type TyreLifeRow,
} from "./tyres";

function tyre(over: Partial<TyreLifeRow> = {}): TyreLifeRow {
  return {
    tyre_id: "t1",
    brand: "Michelin",
    pattern: "XM108",
    size: "520/85R42",
    serial_no: "SN-1",
    status: "fitted",
    purchase_cost_cents: 600000,
    new_tread_mm: 20,
    latest_tread_mm: 9,
    latest_checked_on: "2026-01-01",
    latest_pressure_kpa: null,
    machine_id: "m1",
    machine_name: "Rooi Massey",
    position_label: "LR",
    axle: "drive",
    fitted_on: "2025-02-01",
    units_run: 4000,
    meter_type: "hours",
    cost_per_unit_cents: 150,
    ...over,
  };
}
const off = { machine_id: null, machine_name: null, position_label: null, axle: null } as const;

test("a tyre nobody has checked is not a tyre that is fine", () => {
  const unchecked = treadVerdict(tyre({ latest_tread_mm: null }));
  assert.equal(unchecked, "unknown");
  assert.notEqual(treadLook("unknown").tone, treadLook("ok").tone);
});

test("the legal minimum is the line between watch and replace", () => {
  // 1mm across the tread is the South African legal minimum on a public road.
  assert.equal(treadVerdict(tyre({ latest_tread_mm: LEGAL_MIN_TREAD_MM })), "replace");
  assert.equal(treadVerdict(tyre({ latest_tread_mm: 0.5 })), "replace");
  assert.equal(treadVerdict(tyre({ latest_tread_mm: LEGAL_MIN_TREAD_MM + 0.5 })), "watch");
  assert.equal(treadVerdict(tyre({ new_tread_mm: 12, latest_tread_mm: WATCH_TREAD_MM })), "watch");
  assert.equal(treadVerdict(tyre({ new_tread_mm: 12, latest_tread_mm: WATCH_TREAD_MM + 0.1 })), "ok");
});

test("a tractor tyre is getting low long before a bakkie's would be", () => {
  // 45 mm when new: 11 left is a quarter of it.
  assert.equal(treadVerdict(tyre({ new_tread_mm: 45, latest_tread_mm: 11 })), "watch");
  assert.equal(treadVerdict(tyre({ new_tread_mm: 45, latest_tread_mm: 12 })), "ok");
});

test("what is left needs the baseline, because a reading alone says nothing", () => {
  assert.equal(treadLeftPct(tyre()), 45);
  assert.equal(treadLeftPct(tyre({ new_tread_mm: null })), null);
  assert.equal(treadLeftPct(tyre({ latest_tread_mm: null })), null);
  // Clamped: a reading taken on the wrong tyre must not render a bar off its track.
  assert.equal(treadLeftPct(tyre({ latest_tread_mm: 25 })), 100);
  assert.equal(treadLeftPct(tyre({ latest_tread_mm: 0 })), 0);
});

test("how far a tyre still goes, by how it has worn", () => {
  // 12 mm at 40 000 km and 8 at 60 000: 5 000 km a millimetre, 7 mm to go.
  const worn = [{ reading: 40_000, tread: 12 }, { reading: 50_000, tread: 10 }, { reading: 60_000, tread: 8 }];
  assert.equal(treadForecast(worn, 60_000), 35_000);
  // Driven on since it was measured.
  assert.equal(treadForecast(worn, 70_000), 25_000);
  assert.equal(treadForecast(worn, 200_000), 0);
  // One measurement, a figure missing, nothing worn, or a meter that went backwards: no rate.
  assert.equal(treadForecast(worn.slice(0, 1), 60_000), null);
  assert.equal(treadForecast([{ reading: null, tread: 12 }, { reading: 60_000, tread: 8 }], 60_000), null);
  assert.equal(treadForecast([{ reading: 40_000, tread: 12 }, { reading: 41_000, tread: 11.8 }], 41_000), null);
  assert.equal(treadForecast([{ reading: 40_000, tread: 12 }, { reading: 900, tread: 8 }], 900), null);
});

test("a rate is never printed for a tyre that ran on hours AND kilometres", () => {
  // SQL returns a null unit for that case. If this defaulted to one, the screen would
  // print a confident number derived from adding hours to kilometres.
  assert.equal(ratePhrase(tyre({ meter_type: null, cost_per_unit_cents: 99 })), null);
  // And the other two reasons there may be no rate.
  assert.equal(ratePhrase(tyre({ cost_per_unit_cents: null })), null);
  assert.equal(ratePhrase(tyre({ meter_type: "none", cost_per_unit_cents: 12 })), null);

  assert.deepEqual(ratePhrase(tyre()), { key: "tyres.ratePerHour", cents: 150 });
  assert.deepEqual(ratePhrase(tyre({ meter_type: "km", cost_per_unit_cents: 4 })), { key: "tyres.ratePerKm", cents: 4 });
});

test("a tyre is called by what is known of it", () => {
  assert.equal(tyreName(tyre()), "Michelin XM108");
  assert.equal(tyreSize(tyre()), "520/85R42");
  assert.equal(tyreName(tyre({ brand: null, pattern: null })), "520/85R42");
  assert.equal(tyreSize(tyre({ brand: null, pattern: null })), null);
  assert.equal(tyreName(tyre({ brand: null, pattern: null, size: null })), null);
});

test("a place is the same place in both languages and however it is typed", () => {
  assert.equal(placeKey("Links voor"), "leftFront");
  assert.equal(placeKey(" left  FRONT "), "leftFront");
  assert.equal(placeKey("2L"), null);
  assert.equal(placeText("Left front", "af"), "Links voor");
  assert.equal(placeText(" 2L ", "af"), "2L");
  assert.ok(samePlace("Left front", "links voor"));
  assert.ok(samePlace("2l", "2L"));
  assert.ok(!samePlace("Left front", "Right front"));
  // Two that nobody named are not at one place.
  assert.ok(!samePlace(null, null));
  assert.equal(tyrePlace(tyre({ position_label: null }), "en"), "Drive");
  // No two places share their words, in either language: a tap would come back as the other one.
  for (const lang of ["en", "af"] as const) {
    for (const key of PLACE_KEYS) assert.equal(placeKey(t(`tyrePlace.${key}`, lang)), key);
  }
});

test("two tyres at one place are named, on that vehicle only", () => {
  const rows = [
    tyre({ tyre_id: "a", position_label: "Left front" }), tyre({ tyre_id: "b", position_label: "Links voor" }),
    tyre({ tyre_id: "c", position_label: "Right front" }), tyre({ tyre_id: "d", position_label: "Left front", machine_id: "m2" }),
  ];
  assert.deepEqual([...doubledPlaces(rows)].sort(), ["a", "b"]);
});

test("every kind of vehicle has places with words, and one spare at most", () => {
  for (const kind of ["bakkie", "tractor", "truck", "trailer", "implement", "motorcycle", "bus", null]) {
    const places = wheelPlaces(kind);
    assert.ok(places.length >= 2, String(kind));
    assert.equal(new Set(places.map((p) => p.key)).size, places.length);
    for (const p of places) assert.ok(PLACE_KEYS.includes(p.key), p.key);
    assert.ok(places.filter((p) => p.axle === "spare").length <= 1);
  }
  assert.equal(wheelPlaces("truck").length, 7);
});

test("the list goes round the vehicle, and keeps the shelf separate", () => {
  const rows = [
    tyre({ tyre_id: "a", machine_id: "m2", machine_name: "Bakkie", position_label: "Spare", axle: "spare" }),
    tyre({ tyre_id: "b", machine_id: "m2", machine_name: "Bakkie", position_label: "Left rear", axle: "drive" }),
    tyre({ tyre_id: "c", machine_id: "m2", machine_name: "Bakkie", position_label: "Right front", axle: "steer" }),
    tyre({ tyre_id: "d", status: "scrapped", ...off }),
    tyre({ tyre_id: "e", status: "in_stock", ...off }),
    tyre({ tyre_id: "f", machine_id: "m1", machine_name: "Aap", axle: "other" }),
  ];
  const { machines, unfitted } = groupByMachine(rows);
  assert.deepEqual(machines.map((m) => m.name), ["Aap", "Bakkie"]);
  assert.deepEqual(machines[1]?.tyres.map((x) => x.position_label), ["Right front", "Left rear", "Spare"]);
  assert.deepEqual(unfitted.map((x) => x.tyre_id), ["e", "d"]);
});

test("the tiles count jobs, not rows", () => {
  const rows = [
    tyre({ tyre_id: "bald", latest_tread_mm: 0.8 }),
    tyre({ tyre_id: "fine", latest_tread_mm: 12 }),
    // Unchecked and ON something: a job.
    tyre({ tyre_id: "unchecked", latest_tread_mm: null }),
    // Unchecked and in the store: not a job, and counting it makes the number one nobody acts on.
    tyre({ tyre_id: "shelf", status: "in_stock", latest_tread_mm: null, purchase_cost_cents: 100000, ...off }),
    // Worn out and thrown away: it stood under "Replace now" for good.
    tyre({ tyre_id: "gone", status: "scrapped", latest_tread_mm: 0.4, ...off }),
  ];
  const totals = tyreTotals(rows);
  assert.deepEqual([totals.fitted, totals.replace, totals.unknown], [3, 1, 1]);
  // Spend is every tyre bought, shelf and scrap included: it was still money out.
  assert.equal(totals.spendCents, 600000 * 4 + 100000);

  const shown = (show: Parameters<typeof tyreShown>[1]) => rows.filter((r) => tyreShown(r, show)).map((r) => r.tyre_id);
  assert.deepEqual(shown(undefined), ["bald", "fine", "unchecked", "shelf"]);
  assert.deepEqual(shown("replace"), ["bald"]);
  assert.deepEqual(shown("unknown"), ["unchecked"]);
  assert.deepEqual(shown("off"), ["shelf"]);
  assert.deepEqual(shown("scrapped"), ["gone"]);
});

test("every status, axle, verdict and saved message has words in both languages", () => {
  for (const lang of ["en", "af"] as const) {
    const keys = [
      ...TYRE_STATUSES.map((s) => statusLook(s).labelKey),
      ...(["replace", "watch", "ok", "unknown"] as const).map((v) => treadLook(v).labelKey),
      ...TYRE_AXLES.map((a) => `tyreAxle.${a}`),
    ];
    for (const key of keys) assert.notEqual(t(key, lang), key, `${key} renders its own key in ${lang}`);
    for (const saved of ["added", "fitted", "moved", "removed", "checked", "edited", "gone", "check-gone"]) {
      assert.ok(tyreSaved(saved, lang)?.includes(" ") || tyreSaved(saved, lang)?.endsWith("."), saved);
    }
  }
  assert.equal(tyreSaved("something-else", "en"), undefined);
});
