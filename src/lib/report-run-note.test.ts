import assert from "node:assert/strict";
import test from "node:test";

import { reportRunNote } from "./report-run-note";

test("a report that arrived says nothing", () => {
  assert.equal(reportRunNote(null, ["a@b.co.za"], "en"), null);
});

test("what went wrong is said in words, never what a computer answered", () => {
  assert.match(reportRunNote("email-not-configured", ["a@b.co.za"], "en")!, /^Email was not working/);
  const built = reportRunNote("build: column fuel.x does not exist", ["a@b.co.za"], "en")!;
  assert.doesNotMatch(built, /column|build:/);
  assert.match(reportRunNote("build: x", [], "af")!, /verslag/);
});

test("it names the people it did not reach, and only them", () => {
  const some = reportRunNote("jan@x.co.za: no such mailbox; not sent, piet@x.co.za: refused", ["jan@x.co.za", "piet@x.co.za", "sannie@x.co.za"], "en")!;
  assert.match(some, /jan@x\.co\.za, piet@x\.co\.za/);
  assert.doesNotMatch(some, /sannie|mailbox/);
  // An answer without an address was about everyone on the list.
  assert.match(reportRunNote("The address does not exist", ["jan@x.co.za"], "af")!, /jan@x\.co\.za/);
});
