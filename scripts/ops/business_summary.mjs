#!/usr/bin/env node
/**
 * The morning summary and the Monday report, ON DEMAND ONLY (docs/ops/WORKERS.md). Nothing
 * schedules this: the founder asks ("morning summary", "Monday report") and Claude runs it.
 *
 *   node scripts/ops/business_summary.mjs             the last 24 hours, as JSON (stdout)
 *   node scripts/ops/business_summary.mjs --days 7    the last week (the Monday report)
 *   node scripts/ops/business_summary.mjs --email summary.md --subject "Morning summary"
 *
 * Read-only. Run from a scratch folder holding a TEMPORARY .env.local with only DATABASE_URL
 * (for --email also RESEND_API_KEY, EMAIL_FROM and OPS_ALERT_EMAIL), deleted after; never from
 * the repository, never with a key printed. Test accounts are left out everywhere.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.join(process.cwd(), "package.json"));
const repoRequire = createRequire(new URL("../../package.json", import.meta.url));
const pg = (() => { try { return require("pg"); } catch { return repoRequire("pg"); } })();

function env(name) {
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) throw new Error("no .env.local in this folder (see the header)");
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

if (arg("--email")) {
  const key = env("RESEND_API_KEY");
  const from = env("EMAIL_FROM");
  const to = env("OPS_ALERT_EMAIL") || from;
  if (!key || !from || !to) throw new Error("RESEND_API_KEY, EMAIL_FROM and a recipient are needed");
  const text = fs.readFileSync(arg("--email"), "utf8");
  const subject = `FLEETWISE ${arg("--subject") || "summary"}, ${new Date().toISOString().slice(0, 10)}`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `FLEETWISE <${from}>`, to: [to], subject, text }),
  });
  const body = await res.json().catch(() => ({}));
  console.log(res.ok ? `sent (${body.id ?? "no id"})` : `not sent: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  process.exit(res.ok ? 0 : 1);
}

const days = Math.max(1, Math.min(31, Number(arg("--days") || 1)));
const url = env("DATABASE_URL");
if (!url) throw new Error("DATABASE_URL missing");
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const since = `now() - interval '${days} days'`;
const real = "not coalesce(f.is_test, false)";
const one = async (sql) => (await c.query(sql)).rows;
try {
  const report = {
    period: { days, until: new Date().toISOString() },
    signUps: await one(`select f.name, f.status, f.created_at from public.farms f
      where f.created_at > ${since} and f.deleted_at is null and ${real} order by f.created_at`),
    payments: (await one(`select count(*)::int as n, coalesce(sum(p.amount_incl_cents), 0)::bigint as cents
      from public.billing_payments p join public.farms f on f.id = p.farm_id
      where p.paid_at > ${since} and p.deleted_at is null and ${real}`))[0],
    failedCharges: await one(`select f.name, count(*)::int as n from public.billing_payment_attempts a
      join public.farms f on f.id = a.farm_id where a.status = 'failed' and a.created_at > ${since} and ${real}
      group by f.name order by n desc`),
    cancelled: await one(`select f.name, s.cancelled_at from public.billing_subscriptions s join public.farms f on f.id = s.farm_id
      where s.cancelled_at > ${since} and ${real} order by s.cancelled_at`),
    owed: (await one(`select count(*)::int as invoices, coalesce(sum(i.total_incl_cents - i.amount_paid_cents), 0)::bigint as cents
      from public.billing_invoices i join public.farms f on f.id = i.farm_id
      where i.status = 'open' and i.deleted_at is null and ${real}`))[0],
    support: {
      newCases: await one(`select t.subject, t.kind, t.created_at from public.support_tickets t left join public.farms f on f.id = t.farm_id
        where t.created_at > ${since} and ${real} order by t.created_at`),
      open: (await one(`select count(*)::int as n from public.support_tickets t left join public.farms f on f.id = t.farm_id
        where t.status in ('open', 'waiting') and ${real}`))[0].n,
    },
    ideas: await one(`select i.kind, i.title, i.created_at from public.feedback_items i
      where i.created_at > ${since} and i.deleted_at is null and not i.is_test order by i.created_at`),
    health: {
      apiRestarts: (await one(`select count(*)::int as n from app.api_watchdog_events where kind = 'restart_requested' and at > ${since}`))[0].n,
      refusedSignIns: (await one(`select count(*)::int as n from app.api_token_faults where at > ${since}`))[0].n,
      aiEventsOpen: (await one(`select count(*)::int as n from public.ai_health_events where resolved_at is null`))[0].n,
    },
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  await c.end();
}
