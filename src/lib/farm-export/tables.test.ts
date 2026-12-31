/**
 * What the copy of a business's records holds, checked against the migrations: nothing is left out without a reason, and
 * nothing in it is refused because one of its columns is withheld. Both had happened (31 Dec 2026): the answers of every
 * checklist were not in it, and the tyres and the diesel moved between tanks were refused whole for the sake of a price.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { EXPORT_TABLES, LEFT_OUT, NEVER_EXPORTED } from "./tables";
import { SHEETS } from "./workbook";

const DIR = join(import.meta.dirname, "../../../supabase/migrations");
const SQL = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
const byName = new Map(EXPORT_TABLES.map((t) => [t.name, t]));

test("every table of a business is in its export, or is named with the reason why not", () => {
  const made = new Map([...SQL.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\)/gi)].map((m) => [m[1], m[2]]));
  const gone = new Set([...SQL.matchAll(/drop table (?:if exists )?(?:public\.)?(\w+)/gi)].map((m) => m[1]));
  const ofBusiness = [...made].filter(([name, body]) => /^\s*farm_id\s/m.test(body) && !gone.has(name)).map(([name]) => name);
  assert.ok(ofBusiness.length > 130, `only ${ofBusiness.length} tables found: the search no longer fits the migrations`);
  assert.deepEqual(ofBusiness.filter((name) => !byName.has(name) && !(name in LEFT_OUT) && !NEVER_EXPORTED.test(name)), []);
  assert.deepEqual(Object.keys(LEFT_OUT).filter((name) => byName.has(name)), [], "in the export and left out of it");
});

test("a table with a withheld column is asked for by name, or it is refused whole", () => {
  const withheld = new Set([...SQL.matchAll(/grant\s+select\s*\([^)]*\)\s*on\s+(?:table\s+)?public\.(\w+)\s+to\s+[a-z_,\s]*authenticated/gi)].map((m) => m[1]));
  assert.ok(withheld.has("machines") && withheld.has("tyres") && withheld.has("fuel_transfers"));
  assert.deepEqual([...withheld].filter((name) => {
    const read = byName.get(name);
    return read && !read.columns && (read.source ?? name) === name;
  }), []);
});

test("every table has a sheet of its own, with a name that Excel takes", () => {
  assert.deepEqual(EXPORT_TABLES.filter((t) => !SHEETS[t.name]).map((t) => t.name), []);
  assert.deepEqual(Object.keys(SHEETS).filter((name) => !byName.has(name)), []);
  const names = Object.values(SHEETS).map(([book, sheet]) => `${book}/${sheet.toLowerCase()}`);
  assert.equal(new Set(names).size, names.length, "two sheets with one name in a workbook, which Excel does not open");
  assert.deepEqual(Object.values(SHEETS).filter(([, sheet]) => sheet.length > 31 || /[:\\/?*[\]]/.test(sheet)), []);
});
