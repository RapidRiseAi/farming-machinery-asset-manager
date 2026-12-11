/**
 * Rules shared by the server and the page about a device that receives notifications
 * (20261211090000). No Node or browser APIs here: both sides import it.
 */

/**
 * The first Android app version with the push plugin AND the Firebase file. A build with the plugin
 * but without the file closes when asked to register (the plugin calls Firebase, which throws, and
 * Capacitor rethrows), so the page never asks an older app, and the Android workflow refuses to
 * build this version or later without the file.
 */
export const NATIVE_PUSH_MIN_VERSION = "1.3.0";

/** A Firebase registration token as the app hands it out: letters, digits, colon, underscore, hyphen. */
export function isFcmToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= 20 && value.length <= 4096 && /^[A-Za-z0-9:_-]+$/.test(value);
}

/**
 * Where tapping a notification goes: one of the app's own pages, never another site. The delivery
 * pass sends `notificationUrl(...)`, always a path; anything else opens the alerts list.
 */
export function pushTapPath(url: unknown): string {
  if (typeof url !== "string") return "/notifications";
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\") || /[\u0000-\u001f]/.test(url)) {
    return "/notifications";
  }
  return url;
}
