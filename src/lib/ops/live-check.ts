/**
 * "Can a person sign in and read their own data right now?" (8 Dec 2026), for an outside
 * uptime monitor, through `/api/health/live`.
 *
 * `/api/health` asks the database with the service key, which was issued long ago, so on 7 Dec
 * it answered "ok" all through the outage in which Supabase's API refused every NEW token as
 * "issued at future" (PGRST303). This check does what a person does: Auth issues a fresh session
 * for a fenced test account, and the API is asked for that account's own row WITH that session.
 * It passes only when Auth answers, the API accepts the new token, row security lets the person
 * see themselves, and Postgres answers behind it.
 *
 * The session comes from an admin sign-in link (no email is sent and no password exists, so the
 * bot check on /login does not apply and nothing can leak) and is signed out at the end, so each
 * run leaves no session behind. Every step has its own time limit, and a failure names the step
 * and a code only: never a token, a key or a row.
 */

/** The fenced test account the check signs in as (`scripts/seed_uptime_monitor.mjs` makes it).
 *  A constant on purpose: a stale environment variable must not point the check elsewhere. */
export const UPTIME_MONITOR_EMAIL = "therandomneon+uptime-monitor@gmail.com";

export type LiveStep = "auth_link" | "auth_verify" | "api";

export type LiveCheckResult =
  | { ok: true; ms: number; signedOut: boolean }
  | { ok: false; step: LiveStep; code: string; ms: number };

export type LiveCheckInput = {
  url: string;
  anonKey: string;
  serviceKey: string;
  email?: string;
  /** Each request's own limit. Four requests, so the whole check stays inside a monitor's 30 s. */
  stepTimeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
};

const DEFAULT_STEP_TIMEOUT_MS = 6_000;

class StepFailure extends Error {
  constructor(readonly step: LiveStep, readonly code: string) {
    super(`${step}:${code}`);
  }
}

/** A short code for a request that never answered: our limit, or no route to the host. */
function networkCode(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  return name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable";
}

/** PostgREST and Auth put a machine code in their error body (`PGRST303`, `otp_expired`).
 *  Only a short code-shaped string is kept, so a body can never carry text into the answer. */
function bodyCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  for (const value of [b.code, b.error_code, b.error]) {
    if (typeof value === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(value)) return value;
  }
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function runLiveCheck(input: LiveCheckInput): Promise<LiveCheckResult> {
  const doFetch = input.fetch ?? fetch;
  const now = input.now ?? Date.now;
  const limit = input.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  const base = input.url.replace(/\/+$/, "");
  const email = input.email ?? UPTIME_MONITOR_EMAIL;
  const started = now();

  const call = async (step: LiveStep, path: string, init: RequestInit): Promise<{ status: number; body: unknown }> => {
    let response: Response;
    try {
      response = await doFetch(base + path, { ...init, cache: "no-store", signal: AbortSignal.timeout(limit) });
    } catch (err) {
      throw new StepFailure(step, networkCode(err));
    }
    const body = await readJson(response);
    if (!response.ok) throw new StepFailure(step, bodyCode(body) ?? `http_${response.status}`);
    return { status: response.status, body };
  };

  try {
    // 1. Auth makes a one-time sign-in link for the monitor account (service key, no email sent).
    const link = await call("auth_link", "/auth/v1/admin/generate_link", {
      method: "POST",
      headers: { apikey: input.serviceKey, authorization: `Bearer ${input.serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({ type: "magiclink", email }),
    });
    const l = link.body as { hashed_token?: unknown; properties?: { hashed_token?: unknown } } | null;
    const hashed = l?.hashed_token ?? l?.properties?.hashed_token;
    if (typeof hashed !== "string" || !hashed) throw new StepFailure("auth_link", "no_token");

    // 2. Auth trades it for a session, exactly as a person's link would: a token issued NOW.
    const verified = await call("auth_verify", "/auth/v1/verify", {
      method: "POST",
      headers: { apikey: input.anonKey, "content-type": "application/json" },
      body: JSON.stringify({ type: "magiclink", token_hash: hashed }),
    });
    const v = verified.body as { access_token?: unknown; user?: { id?: unknown } } | null;
    const token = v?.access_token;
    const userId = v?.user?.id;
    if (typeof token !== "string" || !token || typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      throw new StepFailure("auth_verify", "no_session");
    }

    // 3. The API, with that fresh token, reads the person's own row through row security.
    let rows: unknown;
    let signedOut = false;
    try {
      rows = (
        await call("api", `/rest/v1/users?select=id&id=eq.${userId}`, {
          headers: { apikey: input.anonKey, authorization: `Bearer ${token}`, accept: "application/json" },
        })
      ).body;
    } finally {
      // 4. Signed out whatever the API said, so a run never leaves a session behind.
      signedOut = await doFetch(`${base}/auth/v1/logout?scope=local`, {
        method: "POST",
        headers: { apikey: input.anonKey, authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(limit),
      })
        .then((r) => r.ok)
        .catch(() => false);
    }
    if (!Array.isArray(rows) || rows.length !== 1) throw new StepFailure("api", "no_profile");
    return { ok: true, ms: now() - started, signedOut };
  } catch (err) {
    if (err instanceof StepFailure) return { ok: false, step: err.step, code: err.code, ms: now() - started };
    return { ok: false, step: "api", code: "unexpected", ms: now() - started };
  }
}
