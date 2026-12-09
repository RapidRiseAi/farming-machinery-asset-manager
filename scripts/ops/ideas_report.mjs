#!/usr/bin/env node
/**
 * The ideas report, ON DEMAND ONLY (docs/ops/WORKERS.md). Nothing schedules this: the founder
 * asks ("run the ideas report") and Claude runs it, so no usage is spent unless he does.
 *
 *   node scripts/ops/ideas_report.mjs                     the open ideas as JSON (stdout)
 *   node scripts/ops/ideas_report.mjs --since 2026-12-09  everything sent since a date
 *   node scripts/ops/ideas_report.mjs --save a.json       store assessments: [{ "id", "assessment" }]
 *   node scripts/ops/ideas_report.mjs --email report.md   email the report to the founder
 *
 * Run from a scratch folder holding a TEMPORARY .env.local with only what the step needs
 * (DATABASE_URL; for --email also RESEND_API_KEY, EMAIL_FROM and OPS_ALERT_EMAIL), deleted
 * after. Never from the repository, never with the key printed. Test accounts' ideas are left
 * out. Reads and writes only the ideas tables; the email goes to one fixed address.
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

async function withDb(fn) {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL missing");
  const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

if (arg("--save")) {
  const rows = JSON.parse(fs.readFileSync(arg("--save"), "utf8"));
  if (!Array.isArray(rows)) throw new Error("--save takes a JSON array of { id, assessment }");
  const saved = await withDb(async (c) => {
    let n = 0;
    for (const r of rows) {
      if (!/^[0-9a-f-]{36}$/i.test(String(r.id)) || typeof r.assessment !== "string" || !r.assessment.trim()) continue;
      await c.query(
        `insert into public.feedback_assessments (feedback_id, assessment, assessed_at)
         values ($1, $2, now())
         on conflict (feedback_id) do update set assessment = excluded.assessment, assessed_at = now()`,
        [r.id, r.assessment.slice(0, 12000)],
      );
      n += 1;
    }
    return n;
  });
  console.log(`saved ${saved} assessment(s)`);
} else if (arg("--email")) {
  const key = env("RESEND_API_KEY");
  const from = env("EMAIL_FROM");
  const to = env("OPS_ALERT_EMAIL") || env("AI_ALERT_EMAIL") || from;
  if (!key || !from || !to) throw new Error("RESEND_API_KEY, EMAIL_FROM and a recipient are needed");
  const text = fs.readFileSync(arg("--email"), "utf8");
  const day = new Date().toISOString().slice(0, 10);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `FLEETWISE <${from}>`, to: [to], subject: `FLEETWISE ideas report, ${day}`, text }),
  });
  const body = await res.json().catch(() => ({}));
  console.log(res.ok ? `sent (${body.id ?? "no id"})` : `not sent: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
} else {
  const since = arg("--since");
  const rows = await withDb(async (c) => (await c.query(
    `select i.id, i.kind, i.status, i.title, i.body, i.page_path, i.created_at,
            coalesce(f.name, w.trading_name, w.name) as business, u.role as sender_role,
            a.assessment as previous_assessment
       from public.feedback_items i
       join public.users u on u.id = i.user_id
       left join public.farms f on f.id = i.farm_id
       left join public.workshops w on w.id = i.workshop_id
       left join public.feedback_assessments a on a.feedback_id = i.id
      where i.deleted_at is null and not i.is_test
        and ($1::date is null and i.status in ('received', 'looking') or i.created_at >= $1::date)
      order by i.created_at`,
    [since],
  )).rows);
  console.log(JSON.stringify(rows, null, 2));
}
