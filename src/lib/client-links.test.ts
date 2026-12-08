import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CLIENT_LINK_TOKEN, CLIENT_MESSAGE_KINDS, VEHICLE_STATUSES, CLIENT_UPLOAD_MAX_BYTES,
  checkClientUpload, clientLinkUrl, clientUploadPath, hashClientLinkToken, isClientMessageKind,
  isVehicleStatus, newClientLinkToken, parseClientLinkDays,
} from "./client-links";
import { FUNCTION_BODY_MAX_BYTES, LEGACY_MULTIPART_MAX_BYTES } from "./limits";

const MIGRATION = readFileSync(
  new URL("../../supabase/migrations/20261208170000_partner_client_links.sql", import.meta.url),
  "utf8",
);

test("a new token has the page's shape and its hash is what the database checks", () => {
  const { token, tokenHash } = newClientLinkToken();
  assert.match(token, CLIENT_LINK_TOKEN);
  assert.match(tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(hashClientLinkToken(token), tokenHash);
  assert.notEqual(newClientLinkToken().token, token);
});

test("junk never reaches the database", () => {
  for (const bad of ["", "unknown", "x".repeat(31), "x".repeat(33), "a/b".padEnd(32, "c"), "a+b".padEnd(32, "c")]) {
    assert.equal(CLIENT_LINK_TOKEN.test(bad), false, bad);
  }
});

test("the link is built on our own origin", () => {
  assert.equal(clientLinkUrl("https://app.example.co.za/", "abc"), "https://app.example.co.za/c/abc");
});

test("how long a link lasts: the default, the three choices, nothing else", () => {
  assert.equal(parseClientLinkDays(null), 90);
  assert.equal(parseClientLinkDays(""), 90);
  assert.equal(parseClientLinkDays("30"), 30);
  assert.equal(parseClientLinkDays("365"), 365);
  for (const bad of ["7", "0", "-30", "400", "90.5", "abc"]) assert.equal(parseClientLinkDays(bad), "bad", bad);
});

test("the kinds and statuses match the table's checks", () => {
  for (const k of CLIENT_MESSAGE_KINDS) assert.ok(MIGRATION.includes(`'${k}'`), k);
  for (const s of VEHICLE_STATUSES) assert.ok(MIGRATION.includes(`'${s}'`), s);
  assert.equal(isClientMessageKind("question"), true);
  assert.equal(isClientMessageKind("shout"), false);
  assert.equal(isVehicleStatus("ready"), true);
  assert.equal(isVehicleStatus("lost"), false);
});

test("an upload path is the one shape the database accepts", () => {
  const w = "c1200000-0000-4000-9000-000000000001";
  const c = "c1300000-0000-4000-9000-000000000001";
  const f = "0e000000-0000-4000-9000-000000000001";
  const path = clientUploadPath(w, c, f, "application/pdf");
  assert.equal(path, `client-uploads/${w}/${c}/${f}.pdf`);
  assert.match(path!, new RegExp(`^client-uploads/${w}/${c}/[0-9a-f-]{36}\\.(jpg|png|webp|heic|pdf)$`));
  assert.equal(clientUploadPath(w, c, f, "text/html"), null);
});

test("a file from the form: none, too big, wrong type, or fine", () => {
  assert.deepEqual(checkClientUpload(null), { kind: "none" });
  assert.deepEqual(checkClientUpload("text"), { kind: "none" });
  assert.deepEqual(checkClientUpload(new File([], "empty.pdf", { type: "application/pdf" })), { kind: "none" });
  const big = new File([new Uint8Array(CLIENT_UPLOAD_MAX_BYTES + 1)], "big.pdf", { type: "application/pdf" });
  assert.deepEqual(checkClientUpload(big), { kind: "too-big" });
  assert.equal(checkClientUpload(new File(["<p>"], "x.html", { type: "text/html" })).kind, "bad-type");
  const ok = checkClientUpload(new File(["%PDF"], "x.pdf", { type: "APPLICATION/PDF" }));
  assert.equal(ok.kind, "ok");
  assert.equal(ok.kind === "ok" && ok.type, "application/pdf");
});

test("the upload cap fits through a function with the form around it, and under the table's", () => {
  assert.ok(CLIENT_UPLOAD_MAX_BYTES <= LEGACY_MULTIPART_MAX_BYTES);
  assert.ok(CLIENT_UPLOAD_MAX_BYTES < FUNCTION_BODY_MAX_BYTES);
  assert.ok(MIGRATION.includes("file_size between 1 and 10485760"));
});
