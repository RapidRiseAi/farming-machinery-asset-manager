import assert from "node:assert/strict";
import test from "node:test";
import { watchdogAlertEmail } from "./watchdog-alert";

const AT = "2026-12-07T16:19:00.000Z";

test("a restart for refused sign-ins says what happened, when (UTC and SAST), and what to check", () => {
  const mail = watchdogAlertEmail({ kind: "restart_requested", reason: "token_clock", at: AT });
  assert.ok(mail);
  assert.match(mail.subject, /restarted itself/);
  assert.match(mail.text, /2026-12-07 16:19 UTC/);
  assert.match(mail.text, /18:19 SAST/);
  assert.match(mail.text, /PGRST303/);
  assert.match(mail.text, /\/api\/health/);
});

test("a restart for a dead database names that reason, and an old post without a reason means it", () => {
  const withReason = watchdogAlertEmail({ kind: "restart_requested", reason: "db_down", at: AT });
  const without = watchdogAlertEmail({ kind: "restart_requested", at: AT });
  assert.ok(withReason && without);
  assert.match(withReason.text, /stopped answering/);
  assert.equal(without.text, withReason.text);
});

test("a restart it could not make tells the founder to restart by hand and how to re-arm it", () => {
  const mail = watchdogAlertEmail({ kind: "restart_not_armed", reason: "db_down", at: AT });
  assert.ok(mail);
  assert.match(mail.subject, /cannot restart/);
  assert.match(mail.text, /Restart project/);
  assert.match(mail.text, /supabase_management_token/);
});

test("anything else is refused, so a garbled or forged post never reaches an inbox", () => {
  for (const payload of [
    null,
    "restart_requested",
    {},
    { kind: "restart_requested" },
    { kind: "restart_requested", at: "yesterday" },
    { kind: "drop_tables", reason: "db_down", at: AT },
    { kind: "restart_requested", reason: "<script>", at: AT },
  ]) {
    assert.equal(watchdogAlertEmail(payload), null, JSON.stringify(payload));
  }
});
