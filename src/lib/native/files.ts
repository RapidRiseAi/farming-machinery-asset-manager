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

/**
 * The plugin, held in a box. A Capacitor plugin is a Proxy that answers EVERY property name with
 * a native method, `then` included, so a promise that resolves to the plugin itself is taken for
 * a thenable: the promise calls `plugin.then()`, Android answers "FleetwiseFiles.then() is not
 * implemented", and every download and print in the app failed (Sentry, 7 Dec 2026). Never
 * return the plugin from an async function or a `.then`; return `{ plugin }`.
 */
type Box = { plugin: FilesPlugin };
let cached: Promise<Box | null> | null = null;

function filesPlugin(): Promise<Box | null> {
  cached ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }): Box | null =>
      Capacitor.isPluginAvailable("FleetwiseFiles") ? { plugin: registerPlugin<FilesPlugin>("FleetwiseFiles") } : null,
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
  const box = await filesPlugin();
  if (!box) return "old-app";
  await box.plugin.open({ name, mime: blob.type || "application/octet-stream", data: await base64Of(blob) });
  return "app";
}

/** Print this page: the browser's print, or the app's. */
export async function printPage(title: string): Promise<NativeOutcome> {
  if (!isNativeApp()) {
    window.print();
    return "browser";
  }
  const box = await filesPlugin();
  if (!box) return "old-app";
  await box.plugin.print({ title });
  return "app";
}
