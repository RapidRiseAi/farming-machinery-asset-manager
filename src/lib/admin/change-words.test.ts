import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { t } from "@/lib/i18n";
import { changeWords, inRuns } from "./change-words";

test("a change is said in words, in both languages", () => {
  assert.deepEqual(changeWords("farm_feature_access", "insert", "en"), { what: "Feature in testing", did: "Added" });
  assert.deepEqual(changeWords("farm_feature_access", "insert", "af"), { what: "Funksie wat getoets word", did: "Bygevoeg" });
});

test("something without words of its own is still shown, readable", () => {
  assert.deepEqual(changeWords("new_table_of_things", "archive", "en"), { what: "New table of things", did: "Archive" });
});

test("everything Rapid Rise's own pages save has words", () => {
  const root = join(process.cwd(), "src/app/(app)/admin");
  const files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith("actions.ts"));
  assert.ok(files.length > 5, "the actions of the admin pages were not found");
  const saved = new Set<string>();
  for (const f of files) {
    for (const m of readFileSync(join(root, f), "utf8").matchAll(/\.from\("([a-z_]+)"\)\s*\.(?:insert|update|upsert|delete)\(/g)) saved.add(m[1]);
  }
  assert.ok(saved.has("farms"), "no save was found");
  // Kept by its own table, not by the change log.
  const elsewhere = new Set(["ai_health_events", "ai_prices", "fx_rates", "feedback_assessments"]);
  for (const table of saved) {
    if (elsewhere.has(table)) continue;
    const key = `adminSecurity.what.${table}`;
    for (const lang of ["en", "af"] as const) assert.notEqual(t(key, lang), key, `${table} has no words in ${lang}`);
  }
});

test("the same change straight after itself is one line with a count", () => {
  assert.deepEqual(inRuns(["a", "a", "b", "a"], (x) => x), [{ first: "a", times: 2 }, { first: "b", times: 1 }, { first: "a", times: 1 }]);
  assert.deepEqual(inRuns([], String), []);
});
