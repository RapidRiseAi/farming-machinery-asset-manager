import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Every row of a "⋯" menu carries its picture (31 Dec 2026). Half of them did, so a menu was a column of words with a mark
 * here and there, and the words did not even start on one line. `menuItemClass` draws the picture, but only if there is one.
 */
const files = execSync('git ls-files -co --exclude-standard "src/**/*.tsx"', { encoding: "utf8" })
  .split("\n")
  .filter((f) => f && !/ui\/(action-menu|dialog-form|confirm-dialog|submit-button|button)\.tsx$/.test(f));

/** From an opening tag to the `>` that ends it: the ones inside `{...}` and `=>` do not. */
function tagAt(source: string, from: number): string {
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return source.slice(from, i + 1);
  }
  return source.slice(from);
}

export function rowsWithoutPicture(source: string): number[] {
  const bare: number[] = [];
  const line = (i: number) => source.slice(0, i).split("\n").length;
  for (const m of source.matchAll(/<(Link|a|DownloadLink|button|label)\b/g)) {
    const tag = tagAt(source, m.index);
    if (!/menuItemClass\(/.test(tag)) continue;
    const inside = source.slice(m.index + tag.length, source.indexOf(`</${m[1]}>`, m.index));
    if (!/icon/i.test(inside)) bare.push(line(m.index));
  }
  for (const m of source.matchAll(/<(DialogForm|ConfirmDialog|SubmitButton)\b/g)) {
    const tag = tagAt(source, m.index);
    if (!/(?:triggerLook|look)=(?:"menuItem"|\{[^}]*menuItem)/.test(tag)) continue;
    if (!/(?:triggerIcon|leftIcon)=/.test(tag)) bare.push(line(m.index));
  }
  return bare;
}

test("a row with no picture is found, one with a picture is not", () => {
  assert.deepEqual(rowsWithoutPicture(`<Link href="/a" className={menuItemClass()}>Open</Link>`), [1]);
  assert.deepEqual(rowsWithoutPicture(`<Link href="/a" className={menuItemClass()}><EyeIcon />Open</Link>`), []);
  assert.deepEqual(rowsWithoutPicture(`\n<DialogForm\n  triggerLook="menuItem"\n  onOpen={() => x > 1}\n  trigger="Edit">`), [2]);
  assert.deepEqual(rowsWithoutPicture(`<SubmitButton look={a === "menuItem" ? a : undefined} leftIcon={<EyeIcon />}>`), []);
});

test("every row of a menu has its picture", () => {
  const bare = files.flatMap((f) => rowsWithoutPicture(readFileSync(f, "utf8")).map((l) => `${f}:${l}`));
  assert.deepEqual(bare, []);
});
