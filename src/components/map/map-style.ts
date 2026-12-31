import { useSyncExternalStore } from "react";
import type { StyleSpecification } from "maplibre-gl";

/**
 * What every map in FLEETWISE shares: the tiles, where to look with nothing to show, and the
 * colours of what is drawn over them.
 *
 * Tiles come from OpenFreeMap for now, which needs no key or server and has no uptime promise.
 * That is fine while the map is in testing; move to self-hosted tiles before release.
 */
const DAY_STYLE = "https://tiles.openfreemap.org/styles/liberty";

/**
 * The same map at night (31 Dec 2026: in the dark theme half the screen stayed bright white). The service's own dark
 * drawing leaves the names near black and the farm roads out, so this is the day's map with every layer kept and its
 * colours changed: by the layer's name, the first line that fits. `null` leaves a layer out (light pictures and relief).
 */
const GROUND = "rgb(25, 29, 25)";
const NIGHT: [RegExp, string | null][] = [
  [/^background$/, GROUND],
  [/^natural_earth$|wetland|pattern/, null],
  [/^water$|^waterway_(river|other|tunnel)$/, "rgb(24, 44, 56)"],
  [/^(waterway|water_name)/, "rgb(125, 165, 190)"],
  [/^park|wood|grass|cemetery|pitch|landuse_track/, "rgb(29, 45, 33)"],
  [/^land|aeroway/, "rgb(34, 39, 34)"],
  [/_casing$/, "rgb(16, 19, 16)"],
  [/rail/, "rgb(70, 75, 68)"],
  [/^(road|bridge|tunnel)_motorway/, "rgb(150, 122, 64)"],
  [/^(road|bridge|tunnel)_trunk/, "rgb(121, 107, 72)"],
  [/^(road|bridge|tunnel)_(secondary|link)/, "rgb(98, 96, 78)"],
  [/^(road|bridge|tunnel)_/, "rgb(74, 80, 72)"],
  [/^building/, "rgb(43, 48, 42)"],
  [/^boundary/, "rgb(120, 117, 106)"],
  [/^(label|airport)/, "rgb(232, 229, 218)"],
  [/^(highway-name|poi)/, "rgb(178, 176, 168)"],
];

function atNight(style: StyleSpecification): StyleSpecification {
  const layers = style.layers.map((layer) => {
    const colour = NIGHT.find(([name]) => name.test(layer.id))?.[1];
    if (colour === undefined) return layer;
    if (colour === null) return { ...layer, layout: { ...layer.layout, visibility: "none" } };
    const paint: Record<string, unknown> = { ...layer.paint };
    if (layer.type === "symbol") Object.assign(paint, { "text-color": colour, "text-halo-color": "rgba(16, 19, 16, 0.85)" });
    else if (layer.type === "fill") Object.assign(paint, { "fill-color": colour, "fill-outline-color": colour });
    else paint[`${layer.type}-color`] = colour;
    return { ...layer, paint };
  });
  return { ...style, layers: layers as StyleSpecification["layers"] };
}

/** The drawing for a new map: by its address in the day, the changed one at night (or the day's, when it cannot be read). */
export async function mapStyle(dark: boolean): Promise<string | StyleSpecification> {
  if (!dark) return DAY_STYLE;
  try {
    const answer = await fetch(DAY_STYLE);
    return answer.ok ? atNight((await answer.json()) as StyleSpecification) : DAY_STYLE;
  } catch {
    return DAY_STYLE;
  }
}

/** A line drawn over the map: the way driven and the way planned, readable on the day's map and on the night's. */
export const lineColours = (dark: boolean) =>
  dark ? { driven: "#5faa84", planned: "#eaa50c" } : { driven: "#00572C", planned: "#936505" };

function isDark(): boolean {
  const chosen = document.documentElement.getAttribute("data-theme");
  return chosen === "dark" || (chosen !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}
function onTheme(changed: () => void): () => void {
  const phone = window.matchMedia("(prefers-color-scheme: dark)");
  phone.addEventListener("change", changed);
  const switched = new MutationObserver(changed);
  switched.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    phone.removeEventListener("change", changed);
    switched.disconnect();
  };
}
/** Whether FLEETWISE is dark now, by its own switch or the phone's: a map in an effect that names this is drawn again. */
export const useDark = () => useSyncExternalStore(onTheme, isDark, () => false);

/** South Africa, for when there is nothing to fit the map to yet. */
export const HOME: [number, number] = [25.5, -29];

/**
 * MapLibre, loaded only when a map is opened, with its worker named. Since version 6 it ships
 * as ES modules with named exports only (there is no default export), and its worker is a file
 * of its own that a bundler cannot find from the library's guess. Written as `new URL(...,
 * import.meta.url)`, webpack copies the worker into /_next/static with a hashed name, so it
 * loads from this site: the policy's worker-src 'self' covers it. Called before the first map;
 * the worker pool starts with that map.
 */
export async function loadMapLibre(): Promise<typeof import("maplibre-gl")> {
  const lib = await import("maplibre-gl");
  if (!lib.getWorkerUrl()) lib.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
  return lib;
}

export type ThemeToken = "brand-ink" | "accent-ink" | "sand-400" | "status-overdue";

/**
 * A theme colour as the map library wants it. The theme keeps colours as three numbers
 * ("1 69 36") so Tailwind can add opacity, which is not a colour on its own: reading them as
 * one gave every marker `currentColor` until 11 November.
 */
export function themeColour(token: ThemeToken, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim();
  const parts = raw.split(/[\s,]+/).filter(Boolean);
  return parts.length === 3 ? `rgb(${parts.join(", ")})` : fallback;
}
