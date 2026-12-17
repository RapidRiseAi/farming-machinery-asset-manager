"use client";

/**
 * This device and notifications (20261211090000): a browser through Web Push, the Android app
 * through Firebase. The screens (push-toggle, push-prompt) and sign-out use these, so the rules live
 * in one place.
 *
 * Capacitor trap (CLAUDE.md): a plugin is a proxy that answers every property, `then` included, so
 * nothing here ever resolves a promise TO the plugin. It is imported and used inside the function.
 */
import type { PushNotificationsPlugin } from "@capacitor/push-notifications";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { nativePlatform } from "@/lib/native/platform";
import { compareAppVersions, parseAppVersion } from "@/lib/native/app-version";
import { NATIVE_PUSH_MIN_VERSION } from "./device-rules";

export type DeviceState = "on" | "off" | "denied";

const STORE_KEY = "fleetwise:push-device";
type Stored = { uid: string; token: string };

function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Stored>;
    return typeof value.uid === "string" && typeof value.token === "string" ? { uid: value.uid, token: value.token } : null;
  } catch {
    return null;
  }
}
function writeStored(value: Stored | null) {
  try {
    if (value) localStorage.setItem(STORE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    // A browser that refuses storage still works; it just asks again next time.
  }
}

async function post(path: string, body: unknown): Promise<void> {
  const res = await fetchWithTimeout(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
}

// ---- Web Push -------------------------------------------------------------------------------

export function webPushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** VAPID public key → bytes for PushManager.subscribe(applicationServerKey). */
function urlBase64ToBytes(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export async function webPushState(): Promise<DeviceState> {
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? "on" : "off";
  } catch {
    return "off";
  }
}

export async function enableWebPush(vapidKey: string): Promise<DeviceState> {
  // Held so a failure after the browser subscribed can undo it: otherwise the server has no record
  // while the browser does, and after a reload the switch says on for a device sent nothing.
  let created: PushSubscription | null = null;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "denied" : "off";
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(vapidKey) });
    created = sub;
    const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    await post("/api/push/subscribe", { endpoint: json.endpoint, keys: json.keys, ua: navigator.userAgent });
    return "on";
  } catch (failure) {
    if (created) await created.unsubscribe().catch(() => undefined);
    // The browser refuses the push service itself while notifications are allowed (a private
    // window, a browser that blocks push): "Registration failed - permission denied". That is the
    // device saying no, shown as such, not a failure to report (Sentry FLEET-WISE-1).
    if (failure instanceof DOMException && failure.name === "NotAllowedError") return "denied";
    throw failure;
  }
}

export async function disableWebPush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  // The server must forget it first, or it keeps sending to a device that said stop.
  await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

// ---- The Android app --------------------------------------------------------------------------

/**
 * Can this app take notifications? "ready": the app has the plugin and Firebase (1.3.0 and up);
 * "update": an older app; "none": not the app.
 */
export async function nativePushSupport(): Promise<"ready" | "update" | "none"> {
  if (nativePlatform() !== "android") return "none";
  try {
    const { Capacitor } = await import("@capacitor/core");
    const { App } = await import("@capacitor/app");
    const installed = parseAppVersion((await App.getInfo()).version);
    const minimum = parseAppVersion(NATIVE_PUSH_MIN_VERSION);
    if (!installed || !minimum || compareAppVersions(installed, minimum) < 0) return "update";
    return Capacitor.isPluginAvailable("PushNotifications") ? "ready" : "update";
  } catch {
    return "none";
  }
}

export async function nativePushState(userId: string): Promise<DeviceState> {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  const permission = await PushNotifications.checkPermissions();
  if (permission.receive === "denied") return "denied";
  const stored = readStored();
  return permission.receive === "granted" && stored?.uid === userId ? "on" : "off";
}

/** The app's Firebase token, from the plugin's registration event. */
function registerForToken(plugin: PushNotificationsPlugin): Promise<string> {
  return new Promise((resolve, reject) => {
    let done = false;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    const finish = (error: Error | null, token?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const handle of handles) void handle.then((h) => h.remove()).catch(() => undefined);
      if (error || !token) reject(error ?? new Error("push-register-failed"));
      else resolve(token);
    };
    const timer = setTimeout(() => finish(new Error("push-register-timeout")), 20_000);
    handles.push(plugin.addListener("registration", (t) => finish(null, t.value)));
    handles.push(plugin.addListener("registrationError", () => finish(new Error("push-register-failed"))));
    plugin.register().catch(() => finish(new Error("push-register-failed")));
  });
}

/** Ask, register, tell the server. `channelName` is what Android's settings call the alerts. */
export async function enableNativePush(userId: string, channelName: string, ask = true): Promise<DeviceState> {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  let permission = await PushNotifications.checkPermissions();
  if (permission.receive !== "granted" && ask) permission = await PushNotifications.requestPermissions();
  if (permission.receive !== "granted") return permission.receive === "denied" ? "denied" : "off";
  // The channel the server names (fcm.ts, "alerts"). Android 8 and up; creating it again is harmless.
  await PushNotifications.createChannel({ id: "alerts", name: channelName, importance: 4, visibility: 0 }).catch(() => undefined);
  const token = await registerForToken(PushNotifications);
  const stored = readStored();
  if (!(stored?.uid === userId && stored.token === token) || ask) {
    await post("/api/push/subscribe", { kind: "fcm", token, ua: navigator.userAgent });
  }
  writeStored({ uid: userId, token });
  return "on";
}

export async function disableNativePush(): Promise<void> {
  const stored = readStored();
  if (stored) await post("/api/push/unsubscribe", { endpoint: stored.token });
  writeStored(null);
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.unregister().catch(() => undefined);
}

/**
 * On opening the app: a phone that receives for this person keeps its token current (Firebase
 * replaces tokens now and then); a phone that received for SOMEONE ELSE is taken over by whoever
 * signed in now, so the last person's alerts stop arriving on it. Never asks for permission.
 */
export async function refreshNativePush(userId: string, channelName: string): Promise<void> {
  if ((await nativePushSupport()) !== "ready") return;
  const stored = readStored();
  if (!stored) return;
  await enableNativePush(userId, channelName, false);
}

// ---- Tapping a notification in the app ------------------------------------------------------------

/** Opens the page a tapped notification is about. Returns the way to stop listening. */
export async function listenForNotificationTaps(open: (url: unknown) => void): Promise<() => void> {
  if ((await nativePushSupport()) !== "ready") return () => undefined;
  const { PushNotifications } = await import("@capacitor/push-notifications");
  const handle = await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
    open((action.notification.data as Record<string, unknown> | undefined)?.url);
  });
  return () => void handle.remove();
}

// ---- Signing out ----------------------------------------------------------------------------------

/**
 * The next person on this phone or browser must not get this person's alerts. Best effort and
 * quick: signing out never waits on it for more than a few seconds and never fails because of it.
 */
export async function forgetThisDevice(): Promise<void> {
  const work = (async () => {
    if (readStored()) await disableNativePush().catch(() => writeStored(null));
    if (nativePlatform() === null && webPushSupported()) await disableWebPush().catch(() => undefined);
  })();
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 4_000))]);
}
