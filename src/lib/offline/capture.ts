// High-level capture helpers used by the capture UIs. Online submits take the normal
// server-action / endpoint path unchanged; only when offline (or a submit fails) do we
// queue here with an idempotency UUID + client timestamp and confirm optimistically.

import { idbAvailable } from "./db";
import { enqueue, newMutationId } from "./queue";
import { flush, isOnline } from "./sync";
import type { MutationScope, MutationType, QueuedMutation } from "./types";
import { createClient } from "@/lib/supabase/client";
import { queuedCaptureId } from "./envelope";
import { canReachServer } from "./reach";
import { editableOfLastSubmit, summaryOfLastSubmit } from "./form-summary";

export { isOnline } from "./sync";
export { canReachServer } from "./reach";
export { subscribe, pendingCount } from "./queue";

/** IndexedDB present? If not, we can't queue and must stay online-only. */
export function canQueueOffline(): boolean {
  return idbAvailable();
}

/**
 * Who is signed in, from the stored session itself, even an expired one (7 Dec 2026). Supabase's
 * getSession() refreshes an expired session first, and with no signal that fails and it answers
 * "no session": an hour after the last signal every capture was refused as "could not keep it on
 * this phone", exactly when keeping it mattered. The id only says whose queue the capture joins;
 * the server checks the real session and permissions when it is sent.
 */
export function storedActorId(cookie: string = typeof document === "undefined" ? "" : document.cookie): string | undefined {
  try {
    const jar = new Map<string, string>();
    for (const part of cookie.split(/;\s*/)) {
      const at = part.indexOf("=");
      if (at > 0) jar.set(part.slice(0, at), decodeURIComponent(part.slice(at + 1)));
    }
    // One cookie, or chunks .0, .1, ... when the session is too long for one.
    const base = [...jar.keys()].find((k) => /^sb-[a-z0-9]+-auth-token(\.0)?$/.test(k))?.replace(/\.0$/, "");
    if (!base) return undefined;
    let raw = jar.get(base) ?? "";
    if (!raw) for (let i = 0; jar.has(`${base}.${i}`); i++) raw += jar.get(`${base}.${i}`);
    if (raw.startsWith("base64-")) {
      const b64 = raw.slice(7).replace(/-/g, "+").replace(/_/g, "/");
      const bytes = Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
      raw = new TextDecoder().decode(bytes);
    }
    const id = (JSON.parse(raw) as { user?: { id?: unknown } })?.user?.id;
    return typeof id === "string" && id ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Queue a mutation for later sync, kicking a flush immediately if we're online. */
export async function prepareMutation(input: {
  type: MutationType;
  scope: MutationScope;
  fields: Record<string, string>;
  photo?: Blob;
  voice?: Blob;
}): Promise<QueuedMutation> {
  // Local session identity is used only to partition drafts. The server validates
  // the actual session and current permissions again when the draft is replayed.
  const actorId = input.scope === "app"
    ? (await createClient().auth.getSession().then((r) => r.data.session?.user.id).catch(() => undefined)) ?? storedActorId()
    : undefined;
  if (input.scope === "app" && !actorId) throw new Error("capture_account_unavailable");
  const m: QueuedMutation = {
    // The online attempt's own request id when the form carries one (RequestIdInput): a save
    // whose answer was lost online and that is then queued is the same capture, and the server
    // recognises it by this id (apply_offline_capture_once, 20261119130000).
    client_id: queuedCaptureId(input.fields, newMutationId),
    actor_id: actorId,
    client_ts: new Date().toISOString(),
    type: input.type,
    scope: input.scope,
    fields: input.fields,
    photo: input.photo,
    voice: input.voice,
    queued_at: Date.now(),
    // The form as the person saw it, to show the capture on its screens while it waits (phase 3).
    form_summary: summaryOfLastSubmit(),
    form_fields: editableOfLastSubmit(),
  };
  return m;
}

export async function queueMutation(input: Parameters<typeof prepareMutation>[0]): Promise<QueuedMutation> {
  const m = await prepareMutation(input);
  await enqueue(m);
  if (isOnline()) void flush().catch(() => { /* Keep the committed local capture for retry. */ });
  return m;
}

/** Plain string fields from a form (drops File entries, media is handled separately). */
export function fieldsFromForm(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  new FormData(form).forEach((v, k) => {
    if (typeof v === "string") out[k] = v;
  });
  return out;
}

/** Forms waiting for the reachability answer, and forms whose next submit is the real one. */
const asking = new WeakSet<HTMLFormElement>();
const cleared = new WeakSet<HTMLFormElement>();

/**
 * Send a server-action capture form now, or keep it on the phone (7 Dec 2026). Call it from the
 * form's onSubmit. It holds the submit, asks whether FLEETWISE can be reached (reach.ts), and
 * then either submits the form again for real, the same button pressed, so React runs its
 * action with its usual pending state, or calls `keep` to queue it. It used to trust
 * `navigator.onLine`, which the Android app always reports as online, so a capture made with no
 * signal was sent, failed, and was lost.
 *
 * Without IndexedDB there is nowhere to keep anything: the form submits as it always did.
 * A second tap while the answer is awaited is ignored.
 */
export function submitOrKeep(event: { currentTarget: HTMLFormElement; nativeEvent: Event; preventDefault(): void }, keep: (form: HTMLFormElement) => void | Promise<void>): void {
  const form = event.currentTarget;
  if (cleared.has(form)) {
    cleared.delete(form);
    return;
  }
  if (!canQueueOffline()) return;
  event.preventDefault();
  if (asking.has(form)) return;
  asking.add(form);
  form.setAttribute("aria-busy", "true");
  const pressed = (event.nativeEvent as SubmitEvent).submitter;
  void canReachServer().then(async (reachable) => {
    asking.delete(form);
    form.removeAttribute("aria-busy");
    if (!reachable) {
      await keep(form);
      return;
    }
    const button = pressed instanceof HTMLButtonElement || pressed instanceof HTMLInputElement ? pressed : null;
    // In a task of its own, never inside the submit that started this (28 Dec 2026, open request 47).
    // A reachability answer under 8 s old (reach.ts, FRESH_MS) resolves at once, so this callback ran
    // while the first submit event was still being dispatched, and the HTML standard ignores
    // requestSubmit on a form that is still firing its submit: no event, no error, no save. Every
    // reading, fuel draw and job card line saved within 8 s of a page opening (it pings on load) or
    // of the last save did nothing at all; the second tap, later, worked.
    resubmit(form, button);
  });
}

/** The real submit, after the event that was held has finished. */
export function resubmit(form: HTMLFormElement, button: HTMLButtonElement | HTMLInputElement | null, later: (run: () => void) => void = (run) => setTimeout(run, 0)): void {
  later(() => {
    cleared.add(form);
    try {
      form.requestSubmit(button && button.form === form ? button : undefined);
    } catch {
      form.requestSubmit();
    } finally {
      // The submit event fires inside requestSubmit; if anything stopped it, start clean.
      cleared.delete(form);
    }
  });
}
