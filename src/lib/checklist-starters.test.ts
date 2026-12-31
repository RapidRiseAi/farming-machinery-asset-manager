import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inReadersWords, starterText } from "@/lib/checklist-starters";
import { ownCopiesReplaceStarters } from "@/lib/checklists";

test("a ready-made checklist speaks the reader's language, and a business's own keeps its words", () => {
  assert.equal(starterText("Oil level OK", "af"), "Olievlak is reg");
  assert.equal(starterText("Oil level OK", "en"), "Oil level OK");
  // Reworded in the admin: shown as it is written there.
  assert.equal(starterText("Oil between the marks", "af"), "Oil between the marks");
  assert.equal(starterText(null, "af"), null);
  assert.equal(inReadersWords({ farm_id: null, name: "Before you drive" }, "af").name, "Voor jy ry");
  assert.equal(inReadersWords({ farm_id: "f", name: "Before you drive" }, "af").name, "Before you drive");
});

test("a copy made in Afrikaans replaces the ready-made one it came from", () => {
  const starter = { id: "s", farm_id: null, name: "Before you drive", machine_type: null };
  const copy = { id: "c", farm_id: "f", name: "Voor jy ry", machine_type: null };
  assert.deepEqual(ownCopiesReplaceStarters([starter, copy], "f").map((t) => t.id), ["c"]);
});

test("every question of the ready-made walk-round has its Afrikaans words", () => {
  const sql = readFileSync("supabase/migrations/20261230130000_ready_made_checks_report_problems.sql", "utf8");
  const labels = [...sql.matchAll(/'(?:checkbox|photo|text)',\s+'([^']+)'/g)].map((m) => m[1]);
  assert.equal(labels.length, 8);
  for (const label of labels) assert.notEqual(starterText(label, "af"), label, label);
});
