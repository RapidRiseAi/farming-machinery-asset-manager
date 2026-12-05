// Downloads and printing inside the FLEETWISE Android app (5 December 2026).
//
// The app's WebView has no download handler and ignores window.print(), so in the app a
// report or a QR sheet did nothing at all. App 1.2.0 carries a small plugin of its own
// (android/.../FilesPlugin.java): `open` takes a file the page fetched and opens it in an app
// that can show it (or the share sheet), `print` prints the page through Android's print
// service. In a browser nothing here changes anything. An older app without the plugin is
// told to update, never left with a button that silently does nothing.

import { isNativeApp } from "./platform";

type FilesPlugin = {
  open(options: { name: string; mime: string; data: string }): Promise<{ how?: string }>;
  print(options: { title: string }): Promise<void>;
};

/** Where the work went: the browser did it, the app did it, or the app is too old to. */
export type NativeOutcome = "browser" | "app" | "old-app";

let cached: Promise<FilesPlugin | null> | null = null;

function filesPlugin(): Promise<FilesPlugin | null> {
  cached ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }) =>
      Capacitor.isPluginAvailable("FleetwiseFiles") ? registerPlugin<FilesPlugin>("FleetwiseFiles") : null,
    )
    .catch(() => null);
  return cached;
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/** In the app, hand a fetched file to the phone. In a browser, "browser": save it as before. */
export async function openFileInApp(blob: Blob, name: string): Promise<NativeOutcome> {
  if (!isNativeApp()) return "browser";
  const plugin = await filesPlugin();
  if (!plugin) return "old-app";
  await plugin.open({ name, mime: blob.type || "application/octet-stream", data: await base64Of(blob) });
  return "app";
}

/** Print this page: the browser's print, or the app's. */
export async function printPage(title: string): Promise<NativeOutcome> {
  if (!isNativeApp()) {
    window.print();
    return "browser";
  }
  const plugin = await filesPlugin();
  if (!plugin) return "old-app";
  await plugin.print({ title });
  return "app";
}
