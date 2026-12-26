// The phone's permissions, for the first-start screen and Your account (26 Dec 2026).
//
// App 1.4.0 carries a plugin (FleetwisePermissions, android/.../PermissionsPlugin.java) that tells
// the page each permission's state, asks for any of them, and opens this app's page in the phone's
// settings, the only place Android lets a permission be switched off. An older app (1.3.0) has no
// plugin: the page then asks the way each feature always did (the location and microphone
// questions come from the WebView, notifications from the push plugin), and cannot read the
// states back or open the settings page.

import { isNativeApp } from "./platform";

export type PhonePermission = "notifications" | "location" | "microphone";
export const PHONE_PERMISSIONS: PhonePermission[] = ["notifications", "location", "microphone"];

/** "granted", "denied" (asked and refused), "prompt" (never asked, or may be asked again), "unknown". */
export type PermissionAnswer = "granted" | "denied" | "prompt" | "unknown";
export type PermissionStates = Record<PhonePermission, PermissionAnswer>;

type Plugin = {
  checkPermissions(): Promise<Record<string, string>>;
  requestPermissions(options: { permissions: PhonePermission[] }): Promise<Record<string, string>>;
  openSettings(): Promise<void>;
};

/**
 * The plugin, held in a box: a Capacitor plugin is a Proxy that answers every property as a native
 * method, `then` included, so a promise must never resolve TO it (the FleetwiseFiles.then() crash,
 * 7 Dec 2026). Return `{ plugin }`.
 */
type Box = { plugin: Plugin };
let cached: Promise<Box | null> | null = null;
function permissionsPlugin(): Promise<Box | null> {
  if (!isNativeApp()) return Promise.resolve(null);
  cached ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }): Box | null =>
      Capacitor.isPluginAvailable("FleetwisePermissions") ? { plugin: registerPlugin<Plugin>("FleetwisePermissions") } : null)
    .catch(() => null);
  return cached;
}

/** Capacitor's words for a state, as ours. "prompt-with-rationale" can still be asked. */
export function answerOf(value: unknown): PermissionAnswer {
  if (value === "granted") return "granted";
  if (value === "denied") return "denied";
  if (value === "prompt" || value === "prompt-with-rationale") return "prompt";
  return "unknown";
}

function statesOf(raw: Record<string, string> | null | undefined): PermissionStates {
  return {
    notifications: answerOf(raw?.notifications),
    location: answerOf(raw?.location),
    microphone: answerOf(raw?.microphone),
  };
}

/** True in an app that can read the states and open the settings page (1.4.0 and later). */
export async function permissionsManaged(): Promise<boolean> {
  return (await permissionsPlugin()) !== null;
}

export async function checkPhonePermissions(): Promise<PermissionStates> {
  const box = await permissionsPlugin();
  if (box) {
    try { return statesOf(await box.plugin.checkPermissions()); } catch { /* fall through */ }
  }
  return fallbackStates();
}

/** Asks Android for each permission in turn (one question each) and answers every state. */
export async function requestPhonePermissions(which: PhonePermission[]): Promise<PermissionStates> {
  const box = await permissionsPlugin();
  if (box) {
    let states = await checkPhonePermissions();
    for (const p of which) {
      if (states[p] === "granted") continue;
      try { states = statesOf(await box.plugin.requestPermissions({ permissions: [p] })); } catch { /* keep asking the rest */ }
    }
    return states;
  }
  const states = await fallbackStates();
  for (const p of which) states[p] = await fallbackAsk(p);
  return states;
}

/** This app's page in the phone's settings. False when the app cannot open it (before 1.4.0). */
export async function openPhoneSettings(): Promise<boolean> {
  const box = await permissionsPlugin();
  if (!box) return false;
  try { await box.plugin.openSettings(); return true; } catch { return false; }
}

// == An app without the plugin (1.3.0) ==============================================================

async function fallbackStates(): Promise<PermissionStates> {
  const states: PermissionStates = { notifications: "unknown", location: "unknown", microphone: "unknown" };
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    states.notifications = answerOf((await PushNotifications.checkPermissions()).receive);
  } catch { /* unknown */ }
  for (const [p, name] of [["location", "geolocation"], ["microphone", "microphone"]] as const) {
    try {
      const status = await navigator.permissions.query({ name: name as PermissionName });
      states[p] = answerOf(status.state);
    } catch { /* unknown */ }
  }
  return states;
}

async function fallbackAsk(p: PhonePermission): Promise<PermissionAnswer> {
  try {
    if (p === "notifications") {
      const { PushNotifications } = await import("@capacitor/push-notifications");
      return answerOf((await PushNotifications.requestPermissions()).receive);
    }
    if (p === "location") {
      return await new Promise<PermissionAnswer>((resolve) =>
        navigator.geolocation.getCurrentPosition(
          () => resolve("granted"),
          (e) => resolve(e.code === e.PERMISSION_DENIED ? "denied" : "granted"),
          { timeout: 15_000, maximumAge: 600_000 },
        ));
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    return "granted";
  } catch {
    return p === "microphone" ? "denied" : "unknown";
  }
}
