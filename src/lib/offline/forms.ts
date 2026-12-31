// Every save in the app works offline (offline-first, phase 2, 16 Dec 2026, the founder: "this
// should technically be an offline app").
//
// Every form and save button here runs a server action: the page posts one request carrying the
// action's id in a "Next-Action" header and the form's fields as React encoded them. When that
// request cannot reach FLEETWISE (no signal), it is kept on the phone exactly as it was, and the
// page is told "done, nothing changed" (a plain 200), so the form settles and its dialog closes as
// after any save. With signal it is posted again, as itself:
//
// * The action's id changes with every build, but the build's manifest names each action by file
//   and export ("src/app/(app)/jobcards/[id]/actions.ts#addLine"). The request is kept under that
//   name and sent with whatever id the CURRENT build gives it (/api/offline/actions).
// * It runs as the signed-in person, with every check the action makes. A refusal (the action's
//   "?error=" redirect, a returned { error }, or a failure) is kept for review on /queue.
//   A form with a request id (runOnce) carries it, so a post that landed twice is applied once.
//
// The field captures (readings, problems, fuel, checklists, job lines) keep their own offline path
// (capture.ts); their forms never post while offline, so they never get here. Finishing a job did too, until its form
// asked for the work, the day and the reading as well (30 Dec 2026): `complete_job` stays for phones that still hold one.

import { storedActorId } from "./capture";
import { enqueue } from "./queue";
import type { FormEntry, QueuedMutation } from "./types";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { newRequestId } from "@/lib/request-id";
import { editableOfLastSubmit, lastSubmitted, needsSignalNow, summaryOfLastSubmit, trackSubmits } from "./form-summary";
import { fieldName } from "./waiting-text";
import { DRAWN_HEADER, isScreenRequest, MADE_HEADER, noteDrawn, SEEN_HEADER, seenAtFor, watchFormTouches } from "./seen";
import { fetchSave, fetchScreen, isRouterRequest, tellWorker } from "./screen-wait";
import { canReachServer } from "./reach";

/** Fired on window when a save was kept on the phone (the shell shows a note). */
export const KEPT_OFFLINE_EVENT = "fleetwise:kept-offline";
export const ACTION_NAMES_PATH = "/api/offline/actions";
const NAMES_KEY = "fleetwise:action-names";
const ACTION_HEADER = "next-action";
const TREE_HEADER = "next-router-state-tree";
/** The answer a kept save gets on the page: row 0, no result ("a"), nothing to redraw ("f"). */
export const KEPT_ANSWER = '0:{"a":"$undefined","f":[]}\n';

export type ActionNames = { build: string; actions: Record<string, string> };

/**
 * Saves that make no sense kept for later: signing out, paying, two-step, Rapid Rise's admin and
 * support desks. They need signal now, and fail as they always did.
 */
export function needsSignal(name: string | null | undefined): boolean {
  if (!name) return false;
  return /#signOut$/.test(name) || /\/(billing|activate|suspended|closed|admin|mfa|support)\//.test(name);
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readActionNames(store: Pick<Storage, "getItem"> | null = safeStorage()): ActionNames | null {
  try {
    const raw = store?.getItem(NAMES_KEY);
    const parsed = raw ? (JSON.parse(raw) as ActionNames) : null;
    return parsed && typeof parsed.build === "string" && parsed.actions && typeof parsed.actions === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/** The current build's action names, from the server; kept on the phone for offline use. */
export async function refreshActionNames(fetchImpl: typeof fetch = fetch): Promise<ActionNames | null> {
  try {
    const res = await fetchImpl(ACTION_NAMES_PATH, { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as ActionNames;
    if (!body || typeof body.build !== "string" || typeof body.actions !== "object") return null;
    try {
      safeStorage()?.setItem(NAMES_KEY, JSON.stringify(body));
    } catch {
      /* storage full or off: the names are fetched again when needed */
    }
    return body;
  } catch {
    return null;
  }
}

/** A request body as something IndexedDB can keep: a string, or the fields and files of a form. */
export function keepBody(body: unknown): { text?: string; entries?: FormEntry[] } | null {
  if (typeof body === "string") return { text: body };
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const entries: FormEntry[] = [];
    for (const [name, value] of body.entries()) {
      if (typeof value === "string") entries.push([name, value]);
      else entries.push([name, value, value.name || "file"]);
    }
    return { entries };
  }
  return null;
}

export function bodyOf(m: Pick<QueuedMutation, "form_entries" | "form_text">): BodyInit {
  if (m.form_entries) {
    const fd = new FormData();
    for (const entry of m.form_entries) {
      if (entry.length === 3) fd.append(entry[0], entry[1], entry[2]);
      else fd.append(entry[0], entry[1]);
    }
    return fd;
  }
  return m.form_text ?? "";
}

/**
 * The id to send a kept save with: the current build's id for its stable name when the names are
 * known, else the id it was made with. (On Vercel each function holds only its own actions' names,
 * so the list can be empty: the id it had is then tried, and the server says if it no longer exists.)
 */
export function currentActionId(m: Pick<QueuedMutation, "form_action" | "form_action_id">, names: ActionNames | null): string | null {
  if (m.form_action && names) {
    for (const [id, name] of Object.entries(names.actions)) if (name === m.form_action) return id;
  }
  return m.form_action_id ?? null;
}

export type ReplayResult = { state: "applied" } | { state: "transient" } | { state: "refused"; code: string };

/**
 * What the server's answer to a replayed save means. `redirect` is the action's x-action-redirect
 * header ("/jobcards/1?error=line-locked;push"); `text` the answer's body, where a returned
 * `{ error }` shows as the action's result.
 */
export function replayOutcome(res: { status: number; redirect: string | null; text: string; notFound?: boolean }): ReplayResult {
  // The action is no longer in FLEETWISE (renamed or removed in a release since it was saved).
  if (res.notFound) return { state: "refused", code: "form_changed" };
  if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) return { state: "transient" };
  const target = (res.redirect ?? "").split(";")[0];
  if (target) {
    let url: URL | null = null;
    try {
      url = new URL(target, "https://app.invalid");
    } catch {
      url = null;
    }
    // Signed out meanwhile: keep it until the same person is back.
    if (url && url.pathname.startsWith("/login")) return { state: "transient" };
    const error = url?.searchParams.get("error");
    // The same save is still running on the server (it got there before the signal went, and runOnce
    // holds the request id): not a refusal, the next try gets its answer.
    if (error === "still-saving") return { state: "transient" };
    // What the save asked for is already so (sent, voided, settled): by this save itself, whose first
    // try got there before the signal went, or by someone else meanwhile. Nothing is left to do.
    if (error === "already-sent" || error === "already-void" || error === "already-settled") return { state: "applied" };
    if (error) return { state: "refused", code: error };
    return { state: "applied" };
  }
  if (res.status >= 400) return { state: "refused", code: res.status === 404 ? "form_page_gone" : "form_failed" };
  // The action returned a value: React writes it as row 0, {"a": result, ...}.
  const row = res.text.split("\n").find((line) => line.startsWith("0:"));
  if (row) {
    try {
      const parsed = JSON.parse(row.slice(2)) as { a?: { error?: unknown } };
      if (parsed?.a && typeof parsed.a === "object" && typeof parsed.a.error === "string" && parsed.a.error) {
        return { state: "refused", code: parsed.a.error };
      }
    } catch {
      /* not a plain result: taken as saved */
    }
  }
  return { state: "applied" };
}

/** Send one kept save, as itself, with the current build's id for its action. */
export async function replayForm(m: QueuedMutation, fetchImpl: typeof fetch = fetch): Promise<ReplayResult> {
  const names = await refreshActionNames(fetchImpl);
  const id = currentActionId(m, names);
  if (!id) return { state: "refused", code: "form_changed" };
  let res: Response;
  try {
    res = await fetchWithTimeout(m.form_path || "/", {
      method: "POST",
      headers: {
        Accept: "text/x-component",
        "Next-Action": id,
        ...(m.form_tree ? { "Next-Router-State-Tree": m.form_tree } : {}),
        // When its screen was drawn and when the person pressed save: an edit that meets someone
        // else's newer change waits for a decision rather than undoing it (20261217090000).
        ...(m.seen_at ? { [SEEN_HEADER]: m.seen_at } : {}),
        [MADE_HEADER]: m.client_ts,
        ...(m.form_text !== undefined && !m.form_entries ? { "Content-Type": "text/plain;charset=UTF-8" } : {}),
      },
      body: bodyOf(m),
      credentials: "same-origin",
      timeoutMs: 30_000,
      fetchImpl,
    });
  } catch {
    return { state: "transient" };
  }
  const text = await res.text().catch(() => "");
  return replayOutcome({
    status: res.status,
    redirect: res.headers.get("x-action-redirect"),
    text,
    notFound: res.headers.get("x-nextjs-action-not-found") === "1",
  });
}

/**
 * The record a kept form makes and the id it will have (records made offline, local-records.ts):
 * a create form says so with `data-offline-create="<kind>"`, and names the field holding its id
 * with `data-offline-id` (the request id by default). Read from what was sent, so the id is the
 * one FLEETWISE will give the record.
 */
export function createsOf(form: Element | null, entries: FormEntry[] | undefined): { kind: string; id: string } | undefined {
  const kind = form?.getAttribute("data-offline-create");
  if (!kind || !entries) return undefined;
  const field = form?.getAttribute("data-offline-id") || "request_id";
  for (const entry of entries) {
    if (entry.length !== 2 || fieldName(entry[0]) !== field) continue;
    const id = entry[1].trim().toLowerCase();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return { kind, id };
  }
  return undefined;
}

function header(init: RequestInit | undefined, name: string): string | null {
  const h = init?.headers;
  if (!h) return null;
  if (h instanceof Headers) return h.get(name);
  if (Array.isArray(h)) return h.find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === name) return v;
  return null;
}

let installed = false;

/**
 * Wrap the page's fetch once: a server action that cannot reach FLEETWISE is kept on the phone and
 * answered "done". Every other request, and every action that reaches the server, is untouched.
 */
export function installOfflineActions(onKept: () => void): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  trackSubmits();
  watchFormTouches();
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const plain = typeof input === "string" || input instanceof URL;
    const actionId = plain ? header(init, ACTION_HEADER) : null;
    if (!actionId || (init?.method ?? "GET").toUpperCase() !== "POST") {
      const routerHeaders = plain && init?.headers ? new Headers(init.headers) : null;
      if (!routerHeaders || !isRouterRequest(routerHeaders)) return original(input, init);
      // The router asking for a screen, or fetching one ahead (a tap waits on a fetch-ahead still
      // under way, so one stuck on weak signal left the tap doing nothing): give up in time
      // (screen-wait.ts). For a screen itself, also note when the server drew it.
      const res = await fetchScreen(original, input, init, { onSlow: () => tellWorker("slow") });
      if (isScreenRequest(routerHeaders)) noteDrawn(new URL(String(input), window.location.href).pathname, res.headers.get(DRAWN_HEADER));
      return res;
    }
    // Every save says when its screen was drawn and when it was pressed (a kept save sent later
    // already carries both, and keeps them).
    const sendHeaders = new Headers(init?.headers);
    if (!sendHeaders.has(SEEN_HEADER)) {
      const seen = seenAtFor(lastSubmitted()?.form, window.location.pathname);
      if (seen) sendHeaders.set(SEEN_HEADER, seen);
    }
    if (!sendHeaders.has(MADE_HEADER)) sendHeaders.set(MADE_HEADER, new Date().toISOString());
    init = { ...init, headers: sendHeaders };
    const name = readActionNames()?.actions[actionId] ?? null;
    const url = new URL(String(input) || window.location.href, window.location.href);
    // The build's names are empty on Vercel, so the page and the form decide too (form-summary.ts).
    const live = needsSignal(name) || needsSignalNow(url.pathname, lastSubmitted());
    try {
      // A save that must happen live (a payment, signing out) waits for its answer as before; any other
      // gives up once FLEETWISE cannot be reached, and is kept below (fetchSave).
      const res = live ? await original(input, init) : await fetchSave(original, input, init, { reachable: () => canReachServer() });
      // A save that moved to another screen drew it in the same answer.
      const moved = (res.headers.get("x-action-redirect") ?? "").split(";")[0];
      if (moved) {
        try {
          noteDrawn(new URL(moved, window.location.href).pathname, res.headers.get(DRAWN_HEADER));
        } catch {
          /* not a path on this site */
        }
      }
      return res;
    } catch (failure) {
      // Only a request that could not be sent at all (no signal); an answer, even an error, is the server's.
      if (!(failure instanceof TypeError)) throw failure;
      const body = keepBody(init?.body);
      if (live || !body) throw failure;
      const m: QueuedMutation = {
        client_id: newRequestId(),
        actor_id: storedActorId(),
        client_ts: sendHeaders.get(MADE_HEADER) ?? new Date().toISOString(),
        type: "form",
        scope: "app",
        fields: {},
        queued_at: Date.now(),
        form_action: name,
        form_action_id: actionId,
        form_path: `${url.pathname}${url.search}`,
        form_tree: header(init, TREE_HEADER) ?? undefined,
        form_title: (document.querySelector("[role=dialog] h2")?.textContent || document.title || "").trim().slice(0, 120),
        form_summary: summaryOfLastSubmit(),
        seen_at: sendHeaders.get(SEEN_HEADER),
        creates: createsOf(lastSubmitted()?.form ?? null, body.entries),
        form_fields: editableOfLastSubmit(),
        ...(body.entries ? { form_entries: body.entries } : { form_text: body.text }),
      };
      try {
        await enqueue(m);
      } catch {
        throw failure;
      }
      window.dispatchEvent(new Event(KEPT_OFFLINE_EVENT));
      onKept();
      // "Done, nothing changed", in the form the router reads (an action's answer: no result, no
      // screen to patch): the form settles and its dialog closes, as after any save.
      return new Response(KEPT_ANSWER, { status: 200, headers: { "Content-Type": "text/x-component" } });
    }
  };
}
