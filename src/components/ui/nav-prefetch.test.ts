import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The menu does not fetch its screens ahead (18 Dec 2026): opening "More" on the founder's phone fetched all
// ~30 menu screens at once, each a server render, over the connection his tap on Job cards needed.

const NAV = readFileSync(join(process.cwd(), "src", "components", "ui", "nav.tsx"), "utf8");

/** Every `<Link ...>` opening tag in the file, attributes included (JSX puts them on the following lines). */
function linkTags(source: string): string[] {
  const out: string[] = [];
  let at = source.indexOf("<Link");
  while (at !== -1) {
    out.push(source.slice(at, source.indexOf(">", source.indexOf("className", at))));
    at = source.indexOf("<Link", at + 1);
  }
  return out;
}

test("the side menu and the More sheet do not fetch ahead; the bottom tabs still do", () => {
  assert.match(NAV, /^const MENU_PREFETCH = false;$/m);
  const tags = linkTags(NAV);
  assert.equal(tags.length, 3, "the tab, the side menu and the More sheet links");
  const menus = tags.filter((t) => t.includes("prefetch={MENU_PREFETCH}"));
  assert.equal(menus.length, 2, "the side menu and the More sheet");
  const tab = tags.find((t) => !t.includes("prefetch="));
  assert.ok(tab && /min-h-\[56px\]/.test(NAV.slice(NAV.indexOf(tab), NAV.indexOf(tab) + 600)), "the bottom tab keeps fetching ahead");
});
