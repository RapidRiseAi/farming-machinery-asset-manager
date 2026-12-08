/**
 * The account the live sign-in check signs in as (`/api/health/live`, lib/ops/live-check.ts).
 *
 * One fenced test farm and one operator on it, both marked test, so the check exercises the same
 * row security a real person's first page does without touching any real farm. The account has
 * no password: the check signs in through an admin sign-in link, which sends no email. Fixed ids,
 * so a re-run changes nothing and `--remove` takes away exactly this.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment or from a
 * `.env.local` in the current folder (run it from a scratch folder, never with the repo's).
 *
 *   node scripts/seed_uptime_monitor.mjs --create
 *   node scripts/seed_uptime_monitor.mjs --remove
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

export const MONITOR = {
  farm: "fa000000-0000-4000-8000-0000000000a1",
  user: "fa000000-0000-4000-8000-0000000000b1",
  // The same address as UPTIME_MONITOR_EMAIL in src/lib/ops/live-check.ts and the tidy in
  // 20261208090000; one of the founder's test personas, which the test-account fence knows.
  email: "therandomneon+uptime-monitor@gmail.com",
};

function env(name) {
  if (process.env[name]) return process.env[name];
  if (!fs.existsSync(".env.local")) return null;
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

const CREATE = process.argv.includes("--create");
const REMOVE = process.argv.includes("--remove");
if (CREATE === REMOVE) {
  console.log("Pass --create or --remove.");
  process.exit(2);
}
const url = env("NEXT_PUBLIC_SUPABASE_URL");
const key = env("SUPABASE_SERVICE_ROLE_KEY");
if (!url || !key) {
  console.log("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Nothing was written.");
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const must = (result, where) => {
  if (result.error) throw new Error(`${where}: ${result.error.code ?? ""} ${result.error.message}`);
  return result.data;
};

if (REMOVE) {
  must(await db.from("users").delete().eq("id", MONITOR.user), "profile");
  const gone = await db.auth.admin.deleteUser(MONITOR.user);
  if (gone.error && gone.error.status !== 404) throw new Error(`sign-in: ${gone.error.message}`);
  must(await db.from("farms").delete().eq("id", MONITOR.farm), "farm");
  console.log("Uptime monitor removed (profile, sign-in, farm).");
  process.exit(0);
}

must(
  await db.from("farms").upsert(
    {
      id: MONITOR.farm,
      name: "FLEETWISE uptime monitor (test)",
      plan: "complete",
      status: "active",
      billing_period: "monthly",
      billing_email: MONITOR.email,
      is_test: true,
    },
    { onConflict: "id" },
  ),
  "farm",
);

const existing = await db.auth.admin.getUserById(MONITOR.user);
if (existing.data?.user) {
  if (existing.data.user.email !== MONITOR.email) throw new Error("sign-in: the fixed id holds another address");
} else {
  must(
    await db.auth.admin.createUser({
      id: MONITOR.user,
      email: MONITOR.email,
      email_confirm: true,
      user_metadata: { name: "Uptime monitor (test)" },
    }),
    "sign-in",
  );
}

must(
  await db.from("users").upsert(
    {
      id: MONITOR.user,
      farm_id: MONITOR.farm,
      role: "operator",
      name: "Uptime monitor (test)",
      email: MONITOR.email,
      active: true,
      is_test: true,
    },
    { onConflict: "id" },
  ),
  "profile",
);
console.log("Uptime monitor ready: a test farm and one operator, no password.");
