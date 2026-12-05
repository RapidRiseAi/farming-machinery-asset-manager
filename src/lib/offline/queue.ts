// Offline mutation queue, persistence + change notification.
// Subscribers (the shell sync-status pill) are notified locally and across tabs
// (BroadcastChannel) whenever the queue changes.

import { idbCount, idbDelete, idbGetAll, idbPut } from "./db";
import type { QueuedMutation } from "./types";

const CHANNEL = "fleetwise-offline";
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function ensureChannel() {
  if (channel === null && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => listeners.forEach((l) => l());
  }
}

function emit() {
  listeners.forEach((l) => l());
  ensureChannel();
  channel?.postMessage("changed");
}

/** Subscribe to queue changes; returns an unsubscribe fn. */
export function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  ensureChannel();
  return () => listeners.delete(cb);
}

/**
 * Ask the phone to keep this site's storage (5 Dec 2026), the first time a capture is kept
 * offline on this page load. Without it a browser may clear IndexedDB under storage pressure,
 * and with it the queue of unsent captures. Asked here and not on load: Firefox shows a
 * prompt for it, which only makes sense once there is something worth keeping. Chrome and
 * the Android WebView decide without asking. A refusal changes nothing else.
 */
let persistenceAsked = false;
function keepStorage(): void {
  if (persistenceAsked || typeof navigator === "undefined") return;
  persistenceAsked = true;
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    /* no StorageManager: nothing to ask */
  }
}

export async function enqueue(m: QueuedMutation): Promise<void> {
  keepStorage();
  await idbPut(m);
  emit();
}

export async function dequeue(clientId: string): Promise<void> {
  await idbDelete(clientId);
  emit();
}

export async function listMutations(): Promise<QueuedMutation[]> {
  return idbGetAll();
}

export async function pendingCount(): Promise<number> {
  try {
    return await idbCount();
  } catch {
    return 0;
  }
}

/** A fresh client idempotency key for a captured mutation. */
export function newMutationId(): string {
  return crypto.randomUUID();
}
