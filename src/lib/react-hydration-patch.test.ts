import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";

/**
 * About one full page load in ten threw away the whole server-rendered page (React #418)
 * and rebuilt it in the browser; the streamed parts that arrived afterwards then failed with
 * "Cannot read properties of null (reading 'parentNode')" (6 Dec 2026, seen in Sentry and
 * reproduced on the live site). The server HTML of a failing load was identical to a passing
 * one: it happened whenever React began hydrating before the stream had finished.
 *
 * The cause is a React bug in the react-dom that next@15.5.x bundles (19.2.0-canary): when a
 * host element is replayed during hydration, the hydration cursor is not put back, so every
 * level below is off by one. Upstream fix: facebook/react#35494, "[Fiber] Correctly handle
 * replaying when hydrating", which Next only bundles from 16.4.
 *
 * `patches/next@15.5.29.patch` applies that change to Next's compiled react-dom (pnpm
 * `patchedDependencies`). This test fails if the installed copy lacks it: a Next upgrade that
 * no longer matches the patch, or an install that skipped it. Upstream uses the same function
 * name, so a Next that ships the fix itself passes as well, and the patch can then go.
 */
const require = createRequire(import.meta.url);
const compiled = join(dirname(require.resolve("next/package.json")), "dist", "compiled", "react-dom", "cjs");

for (const build of ["production", "development"]) {
  test(`next's bundled react-dom (${build}) restores the hydration cursor when it replays`, () => {
    const source = readFileSync(join(compiled, `react-dom-client.${build}.js`), "utf8");
    assert.match(source, /function popHydrationStateOnInterruptedWork\(fiber\)/, "the restore step is missing");
    // And it is CALLED where a host component is replayed, not merely defined.
    assert.match(
      source,
      /case 5:\s*resetHooksOnUnwind\((next|unitOfWork)\);\s*popHydrationStateOnInterruptedWork\(\1\);/,
      "the replay of a host component does not restore the cursor",
    );
  });
}
