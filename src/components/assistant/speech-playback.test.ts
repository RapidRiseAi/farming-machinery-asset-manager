import assert from "node:assert/strict";
import test from "node:test";
import { PLAYBACK_STALL_MS, playbackLooksFinished } from "./speech-client";

const el = (o: Partial<{ ended: boolean; paused: boolean; currentTime: number; duration: number }>) =>
  ({ ended: false, paused: false, currentTime: 0, duration: Number.NaN, ...o });

test("a reply is heard once the element ended, paused after playing, reached its end, or stood still", () => {
  assert.equal(playbackLooksFinished(el({ ended: true }), 0), true);
  assert.equal(playbackLooksFinished(el({ paused: true, currentTime: 3.2 }), 0), true);
  assert.equal(playbackLooksFinished(el({ currentTime: 9.9, duration: 10 }), 0), true);
  assert.equal(playbackLooksFinished(el({ currentTime: 4 }), PLAYBACK_STALL_MS), true);
});

test("a reply that has not started, or is still playing, is not finished", () => {
  assert.equal(playbackLooksFinished(el({ paused: true, currentTime: 0 }), 10_000), false, "never started");
  assert.equal(playbackLooksFinished(el({ currentTime: 4, duration: 10 }), 500), false, "still playing");
  assert.equal(playbackLooksFinished(el({ currentTime: 4 }), PLAYBACK_STALL_MS - 1), false, "a short pause");
});
