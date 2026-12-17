// Flush engine: replays queued mutations to /api/sync, idempotently.
// A module-level guard prevents overlapping flushes; auto-flush registration is
// idempotent so both the app shell and the public QR page can arm it safely.

import { onAppReturn } from "@/lib/app-return";
import { dequeue, enqueue, listMutations, pendingCount } from "./queue";
import { createdBy, dependsOn, rememberSentRecord } from "./local-records";
import type { QueuedMutation } from "./types";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { sendCaptureMedia } from "./media";
import { replayForm } from "./forms";

let flushing = false;
let armed = false;

export function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

/**
 * Rebuild the multipart body the /api/sync route expects for one mutation. Its files are not
 * in it: they go straight to Storage afterwards (media.ts). The withMedia shape is the older
 * one, which the server route still accepts from installed older apps.
 */
export function buildFormData(m: QueuedMutation, { withMedia = false }: { withMedia?: boolean } = {}): FormData {
  const fd = new FormData();
  fd.set("client_id", m.client_id);
  fd.set("client_ts", m.client_ts);
  fd.set("type", m.type);
  fd.set("scope", m.scope);
  if (m.actor_id) fd.set("actor_id", m.actor_id);
  fd.set("payload", JSON.stringify(m.fields));
  if (withMedia && m.photo) fd.set("photo", m.photo, "photo.jpg");
  if (withMedia && m.voice) fd.set("voice", m.voice, "voice.webm");
  return fd;
}

function dispatch(name: string, detail?: unknown) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(name, detail === undefined ? undefined : { detail }));
  }
}

/** The screens a sent save changed: the page it was made on and the records it names. */
export function pagesTouched(m: Pick<QueuedMutation, "form_path" | "fields">): string[] {
  const out: string[] = [];
  if (m.form_path) out.push(m.form_path.split("?")[0] || "/");
  const f = m.fields ?? {};
  if (f.machine_id) out.push(`/machines/${f.machine_id}`);
  if (f.job_card_id) out.push(`/jobcards/${f.job_card_id}`);
  return out;
}

/**
 * Ask the service worker to keep a fresh copy of the screens a sent save changed (offline-first,
 * phase 3): the copy it kept is from before the save, and offline it would show the old values
 * again until the next warm, hours later.
 */
function refreshKeptCopies(paths: Set<string>): void {
  if (!paths.size || typeof navigator === "undefined" || !navigator.serviceWorker?.controller) return;
  if (typeof window !== "undefined") paths.add(window.location.pathname);
  try {
    navigator.serviceWorker.controller.postMessage({ type: "refresh", paths: [...paths].slice(0, 12) });
  } catch {
    /* the next warm refreshes them */
  }
}

async function safeCount(): Promise<number> {
  try {
    return await pendingCount();
  } catch {
    return 0;
  }
}

/**
 * Flush the queue. Each mutation is POSTed once; the server dedupes by client UUID so
 * replays are safe. Response handling:
 *   applied        → durable server acknowledgement → drop locally.
 *   429/5xx        → transient (rate limit / server) → stop, retry later.
 *   conflict/4xx   → retain for review and continue with other captures.
 *   network error  → stop, retry on next online/visibility event.
 */
export async function flush(): Promise<{ applied: number; remaining: number }> {
  if (flushing || !isOnline()) return { applied: 0, remaining: await safeCount() };
  flushing = true;
  dispatch("fleetwise:syncing");
  let applied = 0;
  const touched = new Set<string>();
  try {
    const items = await listMutations();
    // A record made offline that FLEETWISE refused: what was added to it on the phone waits with it
    // (it names a record that does not exist) instead of being refused one by one.
    const refusedRecords = new Set<string>();
    for (const m of items) {
      if (dependsOn(m, items).some((id) => refusedRecords.has(id))) {
        if (m.sync_error !== "waits-for-record") await enqueue({ ...m, sync_error: "waits-for-record" });
        if (createdBy(m)) refusedRecords.add(m.client_id);
        continue;
      }
      // A kept form is sent as itself, to its own page (forms.ts), not through /api/sync.
      if (m.type === "form") {
        const result = await replayForm(m);
        if (result.state === "transient") break;
        if (result.state === "refused") {
          await enqueue({ ...m, sync_error: result.code });
          if (createdBy(m)) refusedRecords.add(m.client_id);
          continue;
        }
        await dequeue(m.client_id);
        applied += 1;
        pagesTouched(m).forEach((p) => touched.add(p));
        continue;
      }
      let res: Response;
      try {
        res = await fetchWithTimeout("/api/sync", { method: "POST", body: buildFormData(m) });
      } catch {
        break; // network dropped mid-flush
      }
      const body = await res.json().catch(() => null) as { status?: string; error?: string; entity_id?: string; farm_id?: string } | null;
      if (res.ok && body?.status === "applied") {
        // The fault is saved; its photo and voice note follow, straight to Storage.
        const faultId = body.entity_id ?? m.entity_id;
        // Its address made offline leads to FLEETWISE's own record from now on (records made offline).
        if (m.type === "report_fault" && faultId) rememberSentRecord(m.client_id, faultId);
        const farmId = body.farm_id ?? m.farm_id;
        if (m.type === "report_fault" && (m.photo || m.voice) && faultId && farmId) {
          const media = await sendCaptureMedia(m, { id: faultId, farmId });
          if (media.state === "transient") {
            await enqueue({ ...m, entity_id: faultId, farm_id: farmId });
            break; // the connection is poor: try the rest later
          }
          if (media.state === "refused") {
            await enqueue({ ...m, entity_id: faultId, farm_id: farmId, sync_error: media.code });
            continue;
          }
        }
        await dequeue(m.client_id);
        applied += 1;
        pagesTouched(m).forEach((p) => touched.add(p));
      } else if (res.status === 429 || res.status >= 500) {
        break; // transient, keep queued, retry later
      } else {
        await enqueue({ ...m, sync_error: body?.status === "conflict" ? "conflict" : body?.error ?? "capture_needs_review" });
        if (createdBy(m)) refusedRecords.add(m.client_id);
      }
    }
  } finally {
    flushing = false;
    refreshKeptCopies(touched);
    dispatch("fleetwise:flushed", { applied });
  }
  return { applied, remaining: await safeCount() };
}

/** How often to try again while a capture is still waiting to send (5 Dec 2026). */
const RETRY_MS = 60_000;

/**
 * Arm auto-flush. Idempotent. Sends on reconnect, when the app comes back to the front, and
 * every minute while a capture is still waiting.
 *
 * The app coming back is `onAppReturn`: a tab's visibilitychange, and in the Android app
 * Capacitor's app state as well, which a WebView does not always turn into visibilitychange.
 * The minute retry covers a phone whose connection returned without an "online" event (a
 * WebView switching networks often fires none). It only runs while some capture has no
 * `sync_error`: one the server refused waits for a person, and re-sending it every minute
 * would only be refused every minute.
 */
export function registerAutoFlush(): void {
  if (armed || typeof window === "undefined") return;
  armed = true;
  const trigger = () => { void flush().catch(() => { /* Storage stays authoritative; retry later. */ }); };
  window.addEventListener("online", trigger);
  onAppReturn(() => {
    if (isOnline()) trigger();
  });
  window.setInterval(() => {
    if (flushing || !isOnline()) return;
    void listMutations()
      .then((items) => {
        if (items.some((m) => !m.sync_error)) trigger();
      })
      .catch(() => undefined);
  }, RETRY_MS);
  if (isOnline()) trigger();
}
