import { test } from "node:test";
import assert from "node:assert/strict";
import { drawnAtFor, earlier, forgetDrawn, isDrawnTime, isScreenRequest, noteDrawn, seenAtFor } from "./seen";

test("only a real server time counts", () => {
  assert.ok(isDrawnTime("2026-12-17T08:00:00.000Z"));
  assert.ok(!isDrawnTime("2026-12-17 08:00"));
  assert.ok(!isDrawnTime(null));
  assert.ok(!isDrawnTime("2026-12-17T08:00:00+02:00"), "the server always writes UTC");
});

test("the earlier time wins, so a stale value never passes as seen", () => {
  assert.equal(earlier("2026-12-17T08:00:00.000Z", "2026-12-17T09:00:00.000Z"), "2026-12-17T08:00:00.000Z");
  assert.equal(earlier(null, "2026-12-17T09:00:00.000Z"), "2026-12-17T09:00:00.000Z");
  assert.equal(earlier("junk", null), null);
});

test("a screen's time comes from its own answer, else the page's", () => {
  forgetDrawn();
  const doc = { querySelector: () => ({ getAttribute: () => "2026-12-17T07:00:00.000Z" }) } as unknown as Document;
  assert.equal(drawnAtFor("/machines/x", doc), "2026-12-17T07:00:00.000Z");
  noteDrawn("/machines/x", "2026-12-17T08:00:00.000Z");
  noteDrawn("/machines/x", "not a time");
  assert.equal(drawnAtFor("/machines/x", doc), "2026-12-17T08:00:00.000Z");
  assert.equal(seenAtFor(null, "/machines/x", doc), "2026-12-17T08:00:00.000Z");
});

test("a prefetch is not a screen being drawn", () => {
  assert.ok(isScreenRequest(new Headers({ RSC: "1" })));
  assert.ok(!isScreenRequest(new Headers({ RSC: "1", "Next-Router-Prefetch": "1" })));
  assert.ok(!isScreenRequest(new Headers({})));
});
