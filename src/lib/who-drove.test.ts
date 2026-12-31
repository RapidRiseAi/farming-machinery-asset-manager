import assert from "node:assert/strict";
import test from "node:test";
import { droveLines, droveText, hadItStretches, rankWhoDrove } from "./who-drove";

const DAY = "2026-12-06", TODAY = "2026-12-29";
const drive = (driver_id: string, started_at: string, ended_at: string | null) => ({ driver_id, started_at, ended_at });
const log = (driver_user_id: string | null, occurred_on: string, driver_name: string | null = null) => ({ driver_user_id, driver_name, occurred_on });

test("a drive that day comes before a reading that day, with its times", () => {
  const found = rankWhoDrove(DAY, [drive("thabo", "2026-12-06T14:18:00Z", "2026-12-06T14:20:00Z")], [log("johannes", DAY)], TODAY);
  assert.deepEqual(found.map((d) => [d.userId, d.when]), [["thabo", "drove"], ["johannes", "logged"]]);
  assert.equal(droveText(found[0], "Thabo Khumalo", "en"), "Thabo Khumalo (drove it 16:18 to 16:20)");
  assert.equal(droveText(found[1], "Johannes Mokoena", "en"), "Johannes Mokoena");
});

test("the day is the South African one: a drive that starts at half past midnight belongs to that day", () => {
  const found = rankWhoDrove(DAY, [drive("thabo", "2026-12-05T22:30:00Z", "2026-12-05T23:45:00Z")], [], TODAY);
  assert.deepEqual(found, [{ userId: "thabo", name: null, when: "drove", times: [{ from: "2026-12-05T22:30:00Z", to: "2026-12-05T23:45:00Z" }] }]);
});

test("a drive over midnight counts on both days, each with the time it has", () => {
  const night = [drive("thabo", "2026-12-06T19:00:00Z", "2026-12-07T01:00:00Z")];
  assert.equal(droveText(rankWhoDrove(DAY, night, [], TODAY)[0], "Thabo", "en"), "Thabo (drove it from 21:00)");
  assert.equal(droveText(rankWhoDrove("2026-12-07", night, [], TODAY)[0], "Thabo", "en"), "Thabo (drove it until 03:00)");
});

test("somebody out with it over that day comes after whoever wrote something down that day", () => {
  const found = rankWhoDrove("2026-12-10", [drive("thabo", "2026-12-06T19:22:00Z", null)], [log("sipho", "2026-12-10")], TODAY);
  assert.deepEqual(found.map((d) => [d.userId, d.when]), [["sipho", "logged"], ["thabo", "out"]]);
  // Still out today: the drive is not finished, and today is a day it covers.
  assert.deepEqual(rankWhoDrove(TODAY, [drive("thabo", "2026-12-06T19:22:00Z", null)], [], TODAY).map((d) => d.when), ["out"]);
});

test("the day before and the day after are named as such, and only those", () => {
  const found = rankWhoDrove(DAY, [
    drive("evening", "2026-12-05T15:00:00Z", "2026-12-05T17:00:00Z"),
    drive("morning", "2026-12-07T05:00:00Z", "2026-12-07T06:00:00Z"),
    drive("long-ago", "2026-12-01T05:00:00Z", "2026-12-01T06:00:00Z"),
  ], [log(null, "2026-12-04", "Piet")], TODAY);
  assert.deepEqual(found.map((d) => [d.userId, d.when]), [["evening", "before"], ["morning", "after"]]);
  assert.equal(droveText(found[0], "Sipho", "af"), "Sipho (dag voor)");
});

test("each person once, at the strongest thing known, with every drive of that day", () => {
  const found = rankWhoDrove(DAY, [
    drive("thabo", "2026-12-06T12:00:00Z", "2026-12-06T13:10:00Z"),
    drive("thabo", "2026-12-06T06:10:00Z", "2026-12-06T07:40:00Z"),
    drive("thabo", "2026-12-05T06:10:00Z", "2026-12-05T07:40:00Z"),
  ], [log("thabo", DAY), log(null, DAY, "Piet Willemse"), log(null, DAY, "piet willemse ")], TODAY);
  assert.equal(found.length, 2);
  assert.equal(droveText(found[0], "Thabo", "en"), "Thabo (drove it 08:10 to 09:40, drove it 14:00 to 15:10)");
  assert.deepEqual([found[1].userId, found[1].name, found[1].when], [null, "Piet Willemse", "logged"]);
});

test("nobody known is nobody, and a row without a person or a start says nothing", () => {
  assert.deepEqual(rankWhoDrove(DAY, [{ driver_id: null, started_at: `${DAY}T08:00:00Z`, ended_at: null }, { driver_id: "x", started_at: null, ended_at: null }], [log(null, DAY)], TODAY), []);
});

test("a name typed beside a reading is not a second person", () => {
  const found = rankWhoDrove("2026-12-06",
    [{ driver_id: "u1", started_at: "2026-12-06T14:18:00Z", ended_at: "2026-12-06T14:20:00Z" }],
    [{ driver_user_id: null, driver_name: "thabo khumalo ", occurred_on: "2026-12-06" }, { driver_user_id: null, driver_name: "Petrus", occurred_on: "2026-12-06" }],
    "2026-12-29");
  const lines = droveLines(found, (d) => (d.userId === "u1" ? "Thabo Khumalo" : d.name ?? ""), "en");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Thabo Khumalo \(.*16:18.*16:20/);
  assert.equal(lines[1], "Petrus");
});

test("days next to each other with the same person are one line, and somebody in between ends it", () => {
  const row = (key: string, day: string, name: string, reading: number | null) => ({ key, day, name, how: "In-app", reading });
  const found = hadItStretches([
    row("a", "2026-12-05", "Johannes", 4806), row("b", "2026-12-05", "johannes ", null), row("c", "2026-11-30", "Johannes", 4802),
    row("d", "2026-11-21", "Thabo", null), row("e", "2026-11-15", "Johannes", 4759),
  ]);
  assert.deepEqual(found.map((s) => [s.name, s.from, s.to, s.days, s.opened, s.closed]), [
    ["Johannes", "2026-11-30", "2026-12-05", 2, 4802, 4806],
    ["Thabo", "2026-11-21", "2026-11-21", 1, null, null],
    ["Johannes", "2026-11-15", "2026-11-15", 1, 4759, 4759],
  ]);
  assert.deepEqual(hadItStretches([]), []);
});
