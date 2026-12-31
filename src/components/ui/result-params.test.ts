/**
 * The address bar forgets what an action reported, and remembers everything else.
 *
 * `ClearResultParams` runs this against `window.location.href` after a Flash is on screen.
 * Getting it wrong in one direction replays "Saved" on every refresh; in the other it
 * drops a filter or a step the page needs, which is worse, so both are pinned here.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { RESULT_PARAMS, listWithResult, minusKept, withoutResultParams } from "./result-params";

const ORIGIN = "https://app.example.test";

test("drops the result key and nothing else", () => {
  assert.equal(withoutResultParams(`${ORIGIN}/documents?saved=1`), "/documents");
  assert.equal(
    withoutResultParams(`${ORIGIN}/machines?type=tractor&saved=1&q=john`),
    "/machines?type=tractor&q=john",
  );
});

test("drops several result keys at once, and an error with its text", () => {
  assert.equal(
    withoutResultParams(`${ORIGIN}/banking?imported=4&seen=6&status=open`),
    "/banking?status=open",
  );
  assert.equal(withoutResultParams(`${ORIGIN}/fuel?error=too%20high`), "/fuel");
});

test("returns null when there is nothing to clear, so no history call is made", () => {
  assert.equal(withoutResultParams(`${ORIGIN}/machines`), null);
  assert.equal(withoutResultParams(`${ORIGIN}/machines?type=tractor`), null);
});

test("keeps the state keys that look like outcomes but are not", () => {
  // /machines?retired=1 is a filter, /billing?checkout= and ?change= are steps.
  assert.equal(withoutResultParams(`${ORIGIN}/machines?retired=1`), null);
  assert.equal(withoutResultParams(`${ORIGIN}/billing?checkout=paid&change=plan&saved=x`), "/billing?checkout=paid&change=plan");
  for (const state of ["status", "q", "from", "to", "type", "sort", "page", "open", "edit", "retired", "checkout", "change", "reset", "resume", "email", "next"]) {
    assert.ok(!RESULT_PARAMS.includes(state), `${state} is page state and must never be cleared`);
  }
});

test("keeps the hash", () => {
  assert.equal(withoutResultParams(`${ORIGIN}/settings?saved=1#billing`), "/settings#billing");
});

test("keeps capture acknowledgements so job-card drafts clear only after their save", () => {
  assert.equal(
    withoutResultParams(`${ORIGIN}/jobcards/job-1?saved=1&intake_token=intake-1&line_token=line-1&kit_token=kit-1`),
    "/jobcards/job-1?intake_token=intake-1&line_token=line-1&kit_token=kit-1",
  );
});

test("honours an explicit key list", () => {
  assert.equal(withoutResultParams(`${ORIGIN}/billing?saved=slots-added&error=x`, ["saved"]), "/billing?error=x");
  assert.equal(withoutResultParams(`${ORIGIN}/billing?saved=1`, []), null);
});

test("a KeepResultParams marker protects its keys from every Flash", () => {
  // /billing: the card-expiry Flash renders on every visit, and must not clear the
  // sticky "do not pay again" `saved` notice.
  const keys = minusKept(RESULT_PARAMS, ["saved", null, "  "]);
  assert.ok(!keys.includes("saved"));
  assert.ok(keys.includes("error"));
  assert.equal(withoutResultParams(`${ORIGIN}/billing?saved=pending&error=x`, keys), "/billing?saved=pending");
  assert.deepEqual(minusKept(["saved", "error"], ["error saved"]), []);
});

test("a save on a filtered list goes back to it filtered, with only its own result", () => {
  const from = `${ORIGIN}/expenses?show=unpaid&q=john%20deere&page=2&saved=1`;
  assert.equal(listWithResult(from, "/expenses", "?error=not-found"), "/expenses?show=unpaid&q=john+deere&page=2&error=not-found");
  // What opened a pop-up on arrival is not asked for again; the tab and the filter are.
  assert.equal(listWithResult(`${ORIGIN}/faults?urgency=critical&report=1`, "/faults", "?saved=resolved", ["report"]), "/faults?urgency=critical&saved=resolved");
  assert.equal(listWithResult(`${ORIGIN}/parts?view=catalogue&q=filter`, "/parts", "?saved=1"), "/parts?view=catalogue&q=filter&saved=1");
  // A kept save sent from another page, or from no page: the plain list.
  for (const other of [`${ORIGIN}/dashboard?show=unpaid`, "", null]) assert.equal(listWithResult(other, "/expenses", "?saved=1"), "/expenses?saved=1");
});

test("a malformed address is left alone", () => {
  assert.equal(withoutResultParams("not a url"), null);
});

/** Every `<Flash ...>` tag in the app, whole, with the file it is in. */
function flashTags(): Array<{ file: string; tag: string }> {
  const out: Array<{ file: string; tag: string }> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (at.endsWith(".tsx") && !at.endsWith("flash.tsx")) {
        const source = readFileSync(at, "utf8");
        for (let from = source.indexOf("<Flash"); from !== -1; from = source.indexOf("<Flash", from + 1)) {
          let depth = 0;
          let end = from;
          for (; end < source.length; end += 1) {
            if (source[end] === "{") depth += 1;
            else if (source[end] === "}") depth -= 1;
            else if (source[end] === ">" && depth === 0) break;
          }
          out.push({ file: at, tag: source.slice(from, end + 1) });
        }
      }
    }
  };
  walk("src");
  return out;
}

test("every confirmation names a result the address is cleared of, or stays on the page", () => {
  // A short success is said once, when its result leaves the address (ResultNotice). One whose key is in
  // neither RESULT_PARAMS nor its own clearParams would be said again on every visit to that address.
  const tags = flashTags().filter(({ tag }) => /tone="success"/.test(tag));
  assert.ok(tags.length > 80, `only ${tags.length} confirmations found: the scan broke`);
  const lost = tags.filter(({ tag }) => {
    if (/\binline\b/.test(tag) || /clearParams=/.test(tag)) return false;
    const used = [...tag.matchAll(/\bsp\.(\w+)/g)].map((m) => m[1]);
    return used.length > 0 && !used.some((key) => RESULT_PARAMS.includes(key));
  });
  assert.deepEqual(lost.map(({ file, tag }) => `${file}: ${tag.replace(/\s+/g, " ").slice(0, 120)}`), []);
});
