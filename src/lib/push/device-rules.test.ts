import assert from "node:assert/strict";
import test from "node:test";
import { NATIVE_PUSH_MIN_VERSION, isFcmToken, pushTapPath } from "./device-rules";
import { parseAppVersion } from "@/lib/native/app-version";

test("a Firebase token is letters, digits, colon, underscore and hyphen, of a sane length", () => {
  assert.equal(isFcmToken("dGVzdA:APA91bH-abc_DEF123456789"), true);
  assert.equal(isFcmToken("short"), false);
  assert.equal(isFcmToken("https://fcm.googleapis.com/fcm/send/abc"), false);
  assert.equal(isFcmToken("token with spaces and more letters"), false);
  assert.equal(isFcmToken("x".repeat(4097)), false);
  assert.equal(isFcmToken(42), false);
});

test("a tapped notification opens one of the app's own pages, never another site", () => {
  assert.equal(pushTapPath("/jobcards/1"), "/jobcards/1");
  assert.equal(pushTapPath("/chat"), "/chat");
  for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", null, 7, "/a\nb"]) {
    assert.equal(pushTapPath(bad), "/notifications", String(bad));
  }
});

test("the first app with notifications is a real version", () => {
  assert.deepEqual(parseAppVersion(NATIVE_PUSH_MIN_VERSION), [1, 3, 0]);
});
