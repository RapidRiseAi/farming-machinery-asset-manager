import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { NOTICE_EVENT, noticeDuration, noticeHostGone, noticeHostReady, showNotice, type Notice } from "./notice";

const heard: Notice[] = [];
beforeEach(() => {
  heard.length = 0;
  const target = new EventTarget();
  target.addEventListener(NOTICE_EVENT, (event) => heard.push((event as CustomEvent<Notice>).detail));
  (globalThis as { window?: unknown }).window = target;
  noticeHostReady();
  noticeHostGone();
});

test("what a page says before the host is listening waits for it, in order", () => {
  showNotice({ tone: "success", message: "Saved." });
  showNotice({ tone: "info", message: "Second" });
  assert.equal(heard.length, 0, "nobody was listening yet");
  assert.deepEqual(noticeHostReady().map((n) => n.message), ["Saved.", "Second"]);
  assert.equal(noticeHostReady().length, 0, "handed over once");
  showNotice({ tone: "success", message: "Now" });
  assert.deepEqual(heard.map((n) => n.message), ["Now"]);
});

test("on the server there is nobody to tell", () => {
  delete (globalThis as { window?: unknown }).window;
  assert.doesNotThrow(() => showNotice({ tone: "success", message: "Saved." }));
});

test("a confirmation stays as long as its words need, an error until it is read", () => {
  assert.ok(noticeDuration("success", "Saved.") < 5_000);
  assert.ok(noticeDuration("success", "x".repeat(60)) > noticeDuration("success", "Saved."));
  assert.equal(noticeDuration("success", "x".repeat(500)), 10_000);
  assert.equal(noticeDuration("error", "No"), 12_000);
});
