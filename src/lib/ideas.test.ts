import assert from "node:assert/strict";
import test from "node:test";
import { ideaScreenshotPath, screenshotType, IDEA_SCREENSHOT_MAX_BYTES } from "./ideas";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

test("a screenshot is known by its first bytes", () => {
  assert.deepEqual(screenshotType(bytes(0xff, 0xd8, 0xff, 0xe0)), { ext: "jpg", mime: "image/jpeg" });
  assert.deepEqual(screenshotType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), { ext: "png", mime: "image/png" });
  const webp = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ");
  assert.deepEqual(screenshotType(webp), { ext: "webp", mime: "image/webp" });
});

test("anything else is refused, whatever it is called", () => {
  // HTML, a PDF, a GIF, a RIFF that is not WebP (a WAV), an empty file, a truncated PNG.
  for (const head of [
    new TextEncoder().encode("<html><script>"),
    new TextEncoder().encode("%PDF-1.7\n%"),
    new TextEncoder().encode("GIF89a......"),
    new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WAVEfmt "),
    new Uint8Array(0),
    new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  ]) {
    assert.equal(screenshotType(head), null, new TextDecoder().decode(head));
  }
});

test("the path is the sender's own folder, in the shape the database accepts", () => {
  const user = "cd100000-0000-4000-8000-000000000001";
  const file = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const path = ideaScreenshotPath(user, file, "png");
  assert.equal(path, `ideas/${user}/${file}.png`);
  // The same pattern as feedback_items_screenshot_path_ck (20261210090000).
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  assert.match(path, new RegExp(`^ideas/${uuid}/${uuid}\\.(jpg|png|webp)$`));
});

test("the screenshot fits one server action under Vercel's 4.5 MB body", () => {
  assert.ok(IDEA_SCREENSHOT_MAX_BYTES <= 4 * 1024 * 1024);
});
