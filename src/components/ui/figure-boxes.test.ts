/**
 * One way to ask for a figure, one way to read it (29 Dec 2026, open request 48).
 *
 * Chrome in English drops a comma typed in a `type="number"` box without a word, so "45,5" litres was saved as 455; and
 * every save had its own reading of a comma, so "1,500" rand of trip income was saved as R1,50. `Input` and
 * lib/typed-number.ts hold the one answer to each; these keep the next form from bringing its own.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const SRC = join(process.cwd(), "src");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}
const files = sources(SRC).map((path) => ({
  name: relative(SRC, path).replace(/\\/g, "/"),
  text: readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, ""),
}));
const line = (text: string, at: number) => text.slice(0, at).split("\n").length;

test("a figure with decimals is asked for with Input, never with a number box of its own", () => {
  const own: string[] = [];
  for (const { name, text } of files) {
    for (const m of text.matchAll(/<input\b[^>]*?>/g)) {
      if (/type="number"/.test(m[0]) && /step="(any|\d*\.\d+)"|inputMode="decimal"/.test(m[0])) own.push(`${name}:${line(text, m.index)}`);
    }
  }
  assert.deepEqual(own, []);
});

test("a typed figure is read by typedNumber or parseRandsToCents, never by a reading of its own", () => {
  // The two readers, and the ones that pick a number out of a spoken or written sentence.
  const readers = ["lib/typed-number.ts", "lib/money.ts", "lib/assistant/parser.ts", "lib/assistant/spoken-clarification.ts"];
  const own: string[] = [];
  for (const { name, text } of files) {
    if (readers.includes(name)) continue;
    for (const m of text.matchAll(/\.replace\((?:","|',|\/,\/g?), ?["']\.["']\)/g)) own.push(`${name}:${line(text, m.index)}`);
  }
  assert.deepEqual(own, []);
});

test("a save does not read a box with Number(), except what no person types", () => {
  // Places on the map, whole basis points and whole cents in hidden fields, the order of a line.
  const hidden = /^(lat|lng|vat_rate_bps|current_vat_rate_bps|sort_order|name|k|key)$/;
  const own: string[] = [];
  for (const { name, text } of files) {
    for (const m of text.matchAll(/\bNumber\((?:String\()?(?:formData|fd|form|f)\.get\(["'`]?([\w$.{}]+)/g)) {
      if (!hidden.test(m[1])) own.push(`${name}:${line(text, m.index)} ${m[1]}`);
    }
  }
  assert.deepEqual(own, []);
});

(globalThis as { React?: typeof React }).React = React;
const box = async (props: Record<string, unknown>) => {
  const { Input } = await import("./input");
  return renderToStaticMarkup(React.createElement(Input, props));
};

test("a box that takes decimals is a text box with the number keys, and carries its limits for FieldChecks", async () => {
  const litres = await box({ name: "litres", type: "number", inputMode: "decimal", step: "0.1", min: 0.1, max: 900 });
  assert.match(litres, /type="text"/);
  assert.match(litres, /inputMode="decimal"/i);
  assert.match(litres, /data-figure="1"/);
  assert.match(litres, /data-min="0.1"/);
  assert.match(litres, /data-max="900"/);
  assert.doesNotMatch(litres, / (step|min|max)=/);
  // The hours of a job, asked for without a step, take two.
  assert.match(await box({ name: "hours", inputMode: "decimal" }), /data-figure="2"/);
});

test("a figure holds at nought unless the box says it may be below it", async () => {
  assert.match(await box({ name: "amount", inputMode: "decimal" }), /data-min="0"/);
  const bank = await box({ name: "open", inputMode: "decimal", signed: true });
  assert.doesNotMatch(bank, /data-min/);
  assert.doesNotMatch(bank, /signed/);
});

test("a box opens with its figure as the app writes figures", async () => {
  const gap = String.fromCharCode(0x202f);
  assert.match(await box({ name: "amount", inputMode: "decimal", defaultValue: 2462.5 }), new RegExp(`value="2${gap}462,5"`));
  assert.match(await box({ name: "amount", inputMode: "decimal", defaultValue: "2462.50" }), new RegExp(`value="2${gap}462,50"`));
  assert.match(await box({ name: "amount", inputMode: "decimal", defaultValue: "" }), /value=""/);
});

test("a whole number stays a number box, with the keys that have no comma", async () => {
  const months = await box({ name: "interval_months", type: "number", min: 1 });
  assert.match(months, /type="number"/);
  assert.match(months, /inputMode="numeric"/i);
  assert.match(months, / min="1"/);
  assert.doesNotMatch(months, /data-figure/);
});
