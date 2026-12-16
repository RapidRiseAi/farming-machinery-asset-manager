import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage } from "@/lib/chat/protocol";
import { chatDayKey, chatDayLabel, chatRows, chatTime, deliveredToEveryone, readByEveryone } from "./timeline";

const msg = (id: string, sender: string, at: string): ChatMessage => ({
  id, sender_id: sender, sequence: 0, body: id, published_at: at, edited_at: null, deleted_at: null,
});
const words = { today: "Today", yesterday: "Yesterday" };

test("a day is decided in South Africa, not by the device clock", () => {
  // 23:30 UTC on the 6th is 01:30 SAST on the 7th.
  assert.equal(chatDayKey("2026-12-06T23:30:00Z"), "2026-12-07");
  assert.equal(chatDayKey("2026-12-06T21:59:00Z"), "2026-12-06");
});

test("runs group one person's messages and break on a new person, a new day or a long pause", () => {
  const rows = chatRows([
    msg("a", "p1", "2026-12-06T10:00:00Z"),
    msg("b", "p1", "2026-12-06T10:02:00Z"), // same run
    msg("c", "p2", "2026-12-06T10:03:00Z"), // new person
    msg("d", "p2", "2026-12-06T10:30:00Z"), // long pause
    msg("e", "p2", "2026-12-06T22:30:00Z"), // next day in SAST
  ]);
  assert.deepEqual(rows.map((r) => [r.message.id, r.newDay, r.startsRun, r.endsRun]), [
    ["a", true, true, false],
    ["b", false, false, true],
    ["c", false, true, true],
    ["d", false, true, true],
    ["e", true, true, true],
  ]);
});

test("day labels: today, yesterday, a weekday this week, then a date", () => {
  const now = new Date("2026-12-07T08:00:00Z");
  assert.equal(chatDayLabel("2026-12-07", now, "en-ZA", words), "Today");
  assert.equal(chatDayLabel("2026-12-06", now, "en-ZA", words), "Yesterday");
  assert.equal(chatDayLabel("2026-12-03", now, "en-ZA", words), "Thursday");
  assert.match(chatDayLabel("2026-11-20", now, "en-ZA", words), /20 November/);
  assert.doesNotMatch(chatDayLabel("2026-11-20", now, "en-ZA", words), /2026/);
  assert.match(chatDayLabel("2025-12-20", now, "en-ZA", words), /2025/);
  // Just after midnight SAST it is already the next day.
  assert.equal(chatDayLabel("2026-12-07", new Date("2026-12-06T22:30:00Z"), "en-ZA", words), "Today");
});

test("times are 24-hour SAST", () => {
  assert.equal(chatTime("2026-12-06T20:02:45Z", "en-ZA"), "22:02");
  assert.equal(chatTime("2026-12-06T22:05:00Z", "af-ZA"), "00:05");
});

test("two blue ticks only when every other member has read that far", () => {
  const members = [{ id: "me", read: 9 }, { id: "a", read: 7 }, { id: "b", read: 5 }];
  assert.equal(readByEveryone(5, members, "me"), true);
  assert.equal(readByEveryone(6, members, "me"), false, "b has not read 6");
  assert.equal(readByEveryone(1, [{ id: "me", read: 9 }], "me"), false, "nobody else to read it");
  assert.equal(readByEveryone(1, [{ id: "me" }, { id: "a" }], "me"), false, "no read position is not read");
});

test("two grey ticks once it reached everyone else, before they read it (20261216160000)", () => {
  const members = [{ id: "me" }, { id: "a", delivered: 7, read: 3 }, { id: "b", delivered: 6, read: 6 }];
  assert.equal(deliveredToEveryone(6, members, "me"), true);
  assert.equal(deliveredToEveryone(7, members, "me"), false, "b's phone has not had 7");
  assert.equal(deliveredToEveryone(1, [{ id: "me" }], "me"), false, "no one else: never delivered");
  assert.equal(deliveredToEveryone(5, [{ id: "me" }, { id: "c", read: 5 }], "me"), true, "read means delivered");
});
