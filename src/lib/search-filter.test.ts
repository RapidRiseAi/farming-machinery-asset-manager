import assert from "node:assert/strict";
import test from "node:test";
import { sanitiseFilterTerm } from "./search-filter";

/** What Postgres makes of `ilike '%term%'`. */
const finds = (typed: string, name: string) => {
  const term = sanitiseFilterTerm(typed);
  return new RegExp([...term].map((c) => (c === "_" ? "." : c.replace(/[^\w\s]/g, "\\$&"))).join(""), "i").test(name);
};

test("nothing PostgREST reads as its own punctuation comes through", () => {
  for (const typed of ["a,status.eq.sold", "x)or(id.not.is.null", 'say "hi"', "50%", "*", "back\\slash"]) {
    assert.doesNotMatch(sanitiseFilterTerm(typed), /[,()."'\\%*]/, typed);
  }
});

test("a name with punctuation in it finds itself", () => {
  assert.ok(finds("O'Brien", "Pat O'Brien Motors"));
  assert.ok(finds("O\u2019Brien", "Pat O'Brien Motors"));
  assert.ok(finds("J.P. Botha (Pty) Ltd", "J.P. Botha (Pty) Ltd"));
  assert.ok(finds("(Pty)", "Agri Trek (Pty) Ltd"));
  assert.equal(finds("O'Brien", "Brink"), false);
});

test("a term of only punctuation is no term", () => {
  for (const typed of ["", "  ", "%", "**", "...", "''", " , "]) assert.equal(sanitiseFilterTerm(typed), "", JSON.stringify(typed));
});

test("gaps are one space and a long term is cut", () => {
  assert.equal(sanitiseFilterTerm("  john   deere "), "john deere");
  assert.equal(sanitiseFilterTerm("x".repeat(100)).length, 60);
});
