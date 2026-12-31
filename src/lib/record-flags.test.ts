import assert from "node:assert/strict";
import test from "node:test";
import { FLAG_KINDS, flagHint, flagHref, flagNotification, flagPeople, flagSentence, flagTitle, type FlagRow } from "./record-flags";
import { formatNotification, notificationTitle, notificationUrl } from "./notifications/format";

const A = "b8100000-0000-4000-8000-000000000004";
const B = "b8100000-0000-4000-8000-000000000003";
const names: Record<string, string> = { [A]: "Johannes", [B]: "Thabo" };
const who = (id: string | null) => (id && names[id]) || "Someone";

function flag(kind: FlagRow["kind"], entity: string, detail: Record<string, unknown>): FlagRow {
  return {
    id: "f1", farm_id: "farm", kind, entity, entity_id: "b8900000-0000-4000-8000-000000000002", other_id: null,
    machine_id: "b8300000-0000-4000-8000-000000000001", tank_id: null, by_user: A, detail,
    made_at: "2026-12-18T13:54:00Z", status: "open", note: null, checked_by: null, checked_at: null,
    created_at: "2026-12-18T14:02:00Z",
  };
}

// The founder's bowser, as the database raised it (detail numbers arrive as JSON numbers).
const bowser = flag("tank_below_zero", "fuel_transfers", {
  tank_name: "Diesel bowser", to_tank_name: "Hoof dieseltenk", litres: 200, balance: -76, action: "move",
});

test("the bowser below zero says who moved what, and where the book stands", () => {
  assert.equal(flagTitle(bowser, "en"), "Diesel bowser below zero");
  const s = flagSentence(bowser, "en", who);
  assert.match(s, /^Johannes moved 200\sL from Diesel bowser to Hoof dieseltenk/);
  assert.match(s, /-76\sL by the count/);
  assert.match(flagHint(bowser, "en"), /not recorded/);
  // Everything that moved in that tank: what is missing is not the move that showed it.
  assert.equal(flagHref(bowser), "/fuel?view=activity");
  const tank = "b8200000-0000-4000-8000-000000000001";
  assert.equal(flagHref({ ...bowser, tank_id: tank }), `/fuel?view=activity&tank=${tank}`);
  assert.equal(flagHref({ ...bowser, kind: "possible_duplicate", entity: "fuel_deliveries", tank_id: tank }), `/fuel?view=activity&kind=in&tank=${tank}`);
  // Afrikaans reads its own words with the same numbers.
  assert.match(flagSentence(bowser, "af", who), /Johannes het 200\sL van Diesel bowser na Hoof dieseltenk geskuif/);
});

test("every kind has a title, a sentence and a hint in both languages, with no key left showing", () => {
  const details: Record<string, Record<string, unknown>> = {
    tank_below_zero: { tank_name: "Bowser", machine_name: "Tractor", litres: 30, balance: -5, action: "draw" },
    tank_over_capacity: { tank_name: "Storage", litres: 4500, balance: 5276, capacity: 5000, action: "delivery" },
    possible_duplicate: { tank_name: "Bowser", to_tank_name: "Storage", litres: 156, other_litres: 200, other_by: B, minutes: 5 },
    reading_jump: { machine_name: "Tractor", reading: 10000, previous: 1090, previous_date: "2026-12-15", days: 3, unit: "hours" },
    draw_over_machine_tank: { machine_name: "Tractor", litres: 250, tank_litres: 200 },
    dip_variance: { tank_name: "Bowser", dip: 0, book: -156, off: 156, date: "2026-12-18" },
  };
  for (const kind of FLAG_KINDS) {
    for (const entity of kind === "possible_duplicate" ? ["fuel_transfers", "fuel_issues", "fuel_deliveries", "faults"] : ["fuel_issues"]) {
      for (const locale of ["en", "af"] as const) {
        const f = flag(kind, entity, details[kind]);
        for (const out of [flagTitle(f, locale), flagSentence(f, locale, who), flagHint(f, locale)]) {
          assert.ok(out.length > 5, `${kind}/${entity}/${locale} is empty`);
          assert.doesNotMatch(out, /flags\.|\{[a-zA-Z]+\}|undefined|NaN/, `${kind}/${entity}/${locale}: ${out}`);
        }
      }
    }
  }
});

test("a jump names the span it could not run in, and the unit", () => {
  const f = flag("reading_jump", "meter_readings", {
    machine_name: "Besproeiingspomp 1", reading: 9999, previous: 8872, previous_date: "2026-12-18", days: 0, unit: "hours",
  });
  const s = flagSentence(f, "en", who);
  assert.match(s, /9\s999 hours on Besproeiingspomp 1/);
  assert.match(s, /in a day\.$/);
  assert.equal(flagHref(f), "/machines/b8300000-0000-4000-8000-000000000001?tab=history#meter-reading");
});

test("a dip says short or over, never a negative difference", () => {
  const short = flag("dip_variance", "fuel_dips", { tank_name: "Storage", dip: 900, book: 1000, off: -100, date: "2026-12-18" });
  assert.match(flagSentence(short, "en", who), /900\sL in Storage, where 1.000\sL should have been: 100\sL missing/);
  const over = flag("dip_variance", "fuel_dips", { tank_name: "Bowser", dip: 0, book: -156, off: 156, date: "2026-12-18" });
  assert.match(flagSentence(over, "en", who), /156\sL too much/);
});

test("the same problem reported twice quotes both, and opens the fault", () => {
  const f = flag("possible_duplicate", "faults", {
    machine_name: "Tractor", description: "Oil under the tractor", other_description: "Hydraulic leak", other_by: B, minutes: 30,
  });
  assert.equal(flagSentence(f, "en", who),
    "Johannes reported \"Oil under the tractor\" and Thabo reported \"Hydraulic leak\" on Tractor, 30 minutes apart.");
  assert.equal(flagHref(f), "/faults/b8900000-0000-4000-8000-000000000002");
});

test("the people a list names: once each, only real ids", () => {
  const ids = flagPeople([
    { by_user: A, checked_by: null, detail: { other_by: B } },
    { by_user: B, checked_by: A, detail: { other_by: "not-an-id" } },
  ]);
  assert.deepEqual(ids.sort(), [A, B].sort());
});

test("the notification: one line with the numbers, the flags list, its own title", () => {
  const payload = { kind: "tank_below_zero", entity: "fuel_transfers", tank_name: "Diesel bowser", balance: -76, flag_id: "x" };
  assert.equal(formatNotification("record_flag", payload, "en"), "Diesel bowser went below zero by the count (-76\u00a0L). Take a look.");
  assert.equal(flagNotification(payload, "en"), formatNotification("record_flag", payload, "en"));
  assert.equal(notificationUrl("record_flag", payload), "/conflicts#flags");
  assert.equal(notificationTitle("record_flag", "en"), "Needs a look");
  assert.match(formatNotification("record_flag", { kind: "possible_duplicate", entity: "fuel_transfers" }, "en"), /^Diesel moved twice\? Take a look\.$/);
  assert.doesNotMatch(formatNotification("record_flag", { kind: "reading_jump", machine_name: "Pump", reading: 9999, unit: "hours" }, "af"), /\{|undefined/);
});
