import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { answerOf, PHONE_PERMISSIONS } from "./permissions";

const java = readFileSync("android/app/src/main/java/za/co/fleetwise/app/PermissionsPlugin.java", "utf8");
const activity = readFileSync("android/app/src/main/java/za/co/fleetwise/app/MainActivity.java", "utf8");
const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");

test("the page and the app's plugin name the same three permissions", () => {
  const aliases = [...java.matchAll(/alias = "([a-z]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(aliases, [...PHONE_PERMISSIONS].sort());
  assert.match(java, /name = "FleetwisePermissions"/);
  assert.match(activity, /registerPlugin\(PermissionsPlugin\.class\)/, "registered before the bridge starts");
  // A permission the plugin asks for must be in the app (the location ones arrive with the
  // background-geolocation plugin's own manifest).
  for (const p of ["RECORD_AUDIO", "POST_NOTIFICATIONS"]) assert.match(manifest, new RegExp(`android.permission.${p}"`));
});

test("Capacitor's words for a state", () => {
  assert.equal(answerOf("granted"), "granted");
  assert.equal(answerOf("denied"), "denied");
  assert.equal(answerOf("prompt"), "prompt");
  assert.equal(answerOf("prompt-with-rationale"), "prompt", "Android will still ask");
  assert.equal(answerOf(undefined), "unknown");
});
