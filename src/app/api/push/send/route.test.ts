import assert from "node:assert/strict";
import test from "node:test";

import { GET } from "./route";

/**
 * Who may run a delivery pass: the nightly cron's bearer, and since 20261210130000 the
 * database's every-minute scheduler, which holds the WhatsApp worker's bearer. Nobody else.
 */

const CRON = ["cron", "secret", "for", "tests"].join("-");
const WORKER = ["worker", "secret", "for", "tests"].join("-");

async function withEnv(fn: () => Promise<void>): Promise<void> {
  const names = ["CRON_SECRET", "WHATSAPP_CRON_SECRET", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  process.env.CRON_SECRET = CRON;
  process.env.WHATSAPP_CRON_SECRET = WORKER;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.fleetwise.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ["anon", "test"].join("-");
  process.env.SUPABASE_SERVICE_ROLE_KEY = ["service", "test"].join("-");
  // The database answers nothing useful; only whether the door opened matters here.
  globalThis.fetch = (async () => new Response(JSON.stringify({ message: "down" }), { status: 500 })) as typeof globalThis.fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = realFetch;
    for (const k of names) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const call = (auth: string | null) =>
  GET(new Request("https://app.fleetwise.test/api/push/send", auth ? { headers: { authorization: auth } } : undefined));

test("the nightly cron's bearer and the minute scheduler's both open it", async () => {
  await withEnv(async () => {
    assert.notEqual((await call(`Bearer ${CRON}`)).status, 401);
    assert.notEqual((await call(`Bearer ${WORKER}`)).status, 401);
  });
});

test("anything else is refused", async () => {
  await withEnv(async () => {
    for (const auth of [null, "Bearer ", `Bearer ${CRON}x`, `bearer ${WORKER}`, WORKER]) {
      assert.equal((await call(auth)).status, 401, String(auth));
    }
  });
});
