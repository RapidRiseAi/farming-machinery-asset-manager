/**
 * The three fixes this app carries in its copy of Next.js (patches/next@<version>.patch, applied by pnpm).
 * A version bump drops a patch without a word: the build still passes and the fault comes back. Next.js 16
 * has the second fix of its own, so an upgrade there may delete it from the patch, and this test with it. The
 * third (facebook/react #36134) is in a later React: check `pingSuspendedRoot` there before leaving it out.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const next = (file: string) => readFileSync(`node_modules/next/dist/${file}`, "utf8");

test("react-dom keeps its place when a suspended element is hydrated again", () => {
  assert.match(next("compiled/react-dom/cjs/react-dom-client.production.js"), /popHydrationStateOnInterruptedWork/);
});

test("a part that arrives while React is drawing is not forgotten", () => {
  // Without it a save went through and its pop-up kept spinning until the page was reloaded, on some pages two times in
  // three (29 Dec 2026, open request 48): the last piece of the new page came in the same moment React was drawing it.
  for (const [build, drawing] of [["production", "(executionContext & 2)"], ["development", "(executionContext & RenderContext)"]]) {
    const code = next(`compiled/react-dom/cjs/react-dom-client.${build}.js`);
    const ping = code.slice(code.indexOf("function pingSuspendedRoot"), code.indexOf("function retryTimedOutBoundary"));
    assert.ok(ping.includes(drawing), build);
    assert.equal(ping.split("workInProgressRootPingedLanes |= pingedLanes").length - 1, 2, build);
    assert.doesNotMatch(ping, /&&\s*prepareFreshStack/, build);
  }
});

test("a save that lands on a page keeps the old one on screen until the new one is ready", () => {
  // Without it every save showed nothing while the page was asked for a second time: 1.5 s on a good line,
  // 10 s on a slow phone (28 Dec 2026, open request 48).
  for (const build of ["client", "esm/client"]) {
    assert.match(next(`${build}/components/redirect-boundary.js`), /if \('handled' in error\)/, build);
    const reducer = next(`${build}/components/router-reducer/reducers/server-action-reducer.js`);
    assert.match(reducer, /redirectError\.handled = true;/, build);
    assert.match(reducer, /isPageOfRedirect\(currentTree, redirectLocation\)/, build);
  }
});
