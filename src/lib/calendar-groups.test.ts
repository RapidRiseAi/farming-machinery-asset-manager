import { test } from "node:test";
import assert from "node:assert/strict";
import { CALENDAR_KINDS } from "./calendar";
import { GROUP_OF, SHOW_GROUPS, groupsToOffer, showGroup } from "./calendar-groups";

test("every kind of calendar item belongs to a group that can be shown", () => {
  for (const kind of CALENDAR_KINDS) assert.ok(SHOW_GROUPS.includes(GROUP_OF[kind]), kind);
});

test("the address names a group or nothing", () => {
  assert.equal(showGroup("trips"), "trips");
  assert.equal(showGroup("everything"), null);
  assert.equal(showGroup(null), null);
});

test("a quiet calendar has nothing to choose, a busy one offers what is on it", () => {
  assert.deepEqual(groupsToOffer(["task", "trip"], null), []);
  assert.deepEqual(groupsToOffer(Array(20).fill("task"), null), []);
  const busy = [...Array(10).fill("trip"), "invoice_due", "task", "job_card"] as Parameters<typeof groupsToOffer>[0];
  assert.deepEqual(groupsToOffer(busy, null), ["work", "trips", "money", "tasks"]);
  // A choice in the address can always be undone, even where nothing is left of it.
  assert.deepEqual(groupsToOffer(["task"], "papers"), ["papers", "tasks"]);
});
