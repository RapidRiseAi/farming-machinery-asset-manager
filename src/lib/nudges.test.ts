import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { formatNotification, notificationTitle, notificationUrl } from "@/lib/notifications/format";
import { NUDGE_FEATURES, NUDGE_KINDS, isNudgeTemplate, nudgeTemplate, nudgeUrl } from "@/lib/nudges";
import { setupSteps } from "@/lib/setup-steps";

/**
 * Tips from FLEETWISE (20261210120000). The rules are SQL; these pin the app's half to them: the
 * same kinds, steps, features and trip companies, a sentence and a title for each in both
 * languages, and a destination that is the page the tip is about.
 */

const SQL = fs.readFileSync(path.join(process.cwd(), "supabase/migrations/20261210120000_customer_nudges.sql"), "utf8");

test("the kinds and features are the ones the SQL sends", () => {
  for (const kind of NUDGE_KINDS) assert.match(SQL, new RegExp(`'${kind}'`), `SQL lacks ${kind}`);
  assert.match(SQL, /values \(1, 'fuel'\), \(2, 'checklists'\), \(3, 'trips'\)/);
  assert.deepEqual([...NUDGE_FEATURES], ["fuel", "checklists", "trips"]);
});

test("the set-up steps are /onboarding's, in its order", () => {
  const keys = setupSteps({ machines: 0, plans: 0, qrLabelsDone: false, users: 0 }).map((s) => s.key);
  const inSql = [...SQL.matchAll(/then '(step\d)'/g)].map((m) => m[1]);
  assert.deepEqual(inSql, keys);
});

test("the trip companies are the ones that start with trips on", () => {
  const modules = fs.readFileSync(path.join(process.cwd(), "src/lib/modules.ts"), "utf8");
  const ts = /TRIP_COMPANIES: readonly string\[\] = \[([^\]]+)\]/.exec(modules)?.[1] ?? "";
  const sql = /b\.company in \(([^)]+)\)/.exec(SQL)?.[1] ?? "";
  const list = (s: string) => [...s.matchAll(/["']([a-z_]+)["']/g)].map((m) => m[1]).sort();
  assert.ok(list(ts).length > 0);
  assert.deepEqual(list(sql), list(ts));
});

test("each tip opens the page it is about", () => {
  assert.equal(nudgeUrl("nudge_trial_ending", { ends_on: "2026-12-20" }), "/billing");
  assert.equal(nudgeUrl("nudge_setup", { step: "step1" }), "/machines/new");
  assert.equal(nudgeUrl("nudge_setup", { step: "step2" }), "/machines?service=none");
  assert.equal(nudgeUrl("nudge_setup", { step: "step3" }), "/machines/qr");
  assert.equal(nudgeUrl("nudge_setup", { step: "step4" }), "/team");
  assert.equal(nudgeUrl("nudge_setup", { step: "nonsense" }), "/onboarding");
  assert.equal(nudgeUrl("nudge_quiet", { days: 20 }), "/help");
  assert.equal(nudgeUrl("nudge_unused_feature", { feature: "fuel" }), "/fuel");
  assert.equal(nudgeUrl("nudge_unused_feature", { feature: "checklists" }), "/checklists");
  assert.equal(nudgeUrl("nudge_unused_feature", { feature: "trips" }), "/trips");
  assert.equal(nudgeUrl("nudge_unused_feature", { feature: "//evil.example" }), "/notifications");
  // The alert centre's own link uses it.
  assert.equal(notificationUrl("nudge_setup", { step: "step4" }), "/team");
  assert.equal(isNudgeTemplate("nudge_quiet"), true);
  assert.equal(isNudgeTemplate("weekly_digest"), false);
  assert.equal(isNudgeTemplate("nudge_other"), false);
});

test("every tip has a sentence and a title in English and Afrikaans, never a raw key", () => {
  const payloads: Record<string, Record<string, unknown>[]> = {
    trial_ending: [{ ends_on: "2026-12-20" }],
    setup: [{ step: "step1" }, { step: "step2" }, { step: "step3" }, { step: "step4" }],
    quiet: [{ days: 20 }, { days: null }],
    unused_feature: NUDGE_FEATURES.map((feature) => ({ feature })),
  };
  for (const lang of ["en", "af"] as const) {
    const seen = new Set<string>();
    for (const kind of NUDGE_KINDS) {
      const template = nudgeTemplate(kind);
      const title = notificationTitle(template, lang);
      assert.doesNotMatch(title, /pushTitle|nudge_/, `${lang} ${kind} title`);
      for (const payload of payloads[kind]) {
        const text = formatNotification(template, payload, lang);
        assert.doesNotMatch(text, /notifications\.|onboarding\.|\{[a-z]+\}|\{\{|nudge_/, `${lang} ${kind}: ${text}`);
        assert.ok(!seen.has(text), `${lang}: two tips read the same: ${text}`);
        seen.add(text);
      }
    }
  }
  assert.match(formatNotification("nudge_quiet", { days: 20 }, "en"), /20 days/);
  assert.match(formatNotification("nudge_setup", { step: "step4" }, "en"), /Invite your team/);
  assert.match(formatNotification("nudge_trial_ending", { ends_on: "2026-12-20" }, "en"), /20 Dec/);
});
