import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Every program file of this release, so the phone can keep all of them for offline (18 Dec 2026).
 *
 * The service worker kept the files a kept screen names in its HTML, but the app also loads code only
 * when it is needed (a dialog's form, the next screen's own file), and those were never kept: on weak
 * signal the founder's tap on Job cards waited for ever on a file that was not on the phone, and the
 * "Log km" dialog did too (found replaying his steps on the live site, requests held). An installed app
 * has all of its code; this list lets the worker do the same once per release (public/sw.js, keepBuild).
 *
 * Built once, when the release is built (force-static): the files are those `next build` has just
 * written, so the list is exactly this release's. Nothing private: these files are public anyway.
 * The middleware skips this path, so it answers without asking who is signed in.
 */
export const dynamic = "force-static";

/** Code, styles and fonts. Not the PDF reader's worker (only "ask the manual" needs it, online). */
const KEEP = /\.(?:js|css|woff2)$/;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

export function GET() {
  const root = join(process.cwd(), ".next", "static");
  let files: string[] = [];
  try {
    files = walk(root)
      .filter((path) => KEEP.test(path))
      .map((path) => "/_next/static/" + relative(root, path).split(sep).join("/"))
      .sort();
  } catch {
    // No build output (a dev server): an empty list, and the worker keeps what the screens name.
  }
  return Response.json({ files }, { headers: { "Cache-Control": "public, max-age=0, must-revalidate" } });
}
