import assert from "node:assert/strict";
import test from "node:test";
import { markTrackAfterStart, takeTrackAfterStart, TRACK_AFTER_START_MS } from "./track-after-start";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    size: () => data.size,
  };
}

test("a drive started with Record my route ticked starts recording once, and only soon after", () => {
  const s = memory();
  markTrackAfterStart(1_000, s);
  assert.equal(takeTrackAfterStart(1_000 + 5_000, s), true, "the card that follows the start records");
  assert.equal(takeTrackAfterStart(1_000 + 6_000, s), false, "once: a second card does not");
  assert.equal(s.size(), 0);

  markTrackAfterStart(1_000, s);
  assert.equal(takeTrackAfterStart(1_000 + TRACK_AFTER_START_MS, s), false, "a tick from minutes ago means an older drive");
  assert.equal(s.size(), 0, "and it is cleared anyway");

  assert.equal(takeTrackAfterStart(5_000, s), false, "nothing ticked, nothing recorded");
  markTrackAfterStart(10_000, s);
  assert.equal(takeTrackAfterStart(9_000, s), false, "a clock that went back is not trusted");
});

test("storage that refuses never breaks the drive: the person taps Record my route themselves", () => {
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
  assert.doesNotThrow(() => markTrackAfterStart(1, broken));
  assert.equal(takeTrackAfterStart(2, broken), false);
  assert.equal(takeTrackAfterStart(2, null), false);
});
