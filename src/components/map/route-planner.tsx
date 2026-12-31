"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MapLibreMap, Marker } from "maplibre-gl";

import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { RequestIdInput } from "@/components/ui/request-id-input";
import {
  ChevronLeftIcon,
  ArrowRightIcon, ArrowUpIcon, ChevronDownIcon, CloseIcon, EditIcon, PinIcon, PlusIcon, SearchIcon, SwapIcon,
} from "@/components/ui/icons";
import { cn } from "@/components/ui/cn";
import { boundsOf } from "@/lib/map-data";
import { googleMapsLink, wazeLink } from "@/lib/routing/links";
import { HOME, lineColours, loadMapLibre, mapStyle, themeColour, useDark } from "./map-style";
import { MapScreen, sheetCoverPx, type SheetSize } from "./map-screen";

/**
 * Planning a route the way a navigation app does (rebuilt 26 Dec 2026, the founder: "I kept
 * struggling to find things like the route planner; I want that entire workflow rebuilt with a very
 * easy and familiar feel"). It reads like Google Maps' directions: "From" (your location, when the
 * phone allows it) and "Where to?" at the top with swap and add stop, recent places under an empty
 * box, the map, then the routes offered (fastest and shortest named) and Start, which hands the
 * route to Google Maps or Waze. A trip's planner saves the chosen route to the trip; the planner on
 * its own (/routes) can save it as a new trip.
 *
 * Routes come from the server (/api/routing/routes), which holds the route service's key; nothing is
 * saved until the person saves, and the server then asks for the routes again and keeps the one
 * chosen.
 *
 * What a box says and where its pin is must agree when the plan is saved:
 *  - A search puts its best match on the map at once, with the other matches listed to switch
 *    to, and a trip's own place names are looked up as the planner opens.
 *  - Whatever the person does to a box (types, drops or drags its pin, chooses a place,
 *    searches again) outranks an answer still on its way for it. Each box counts its changes,
 *    and an answer is used only if its box has not changed since it was asked for.
 *  - A box typed over after its pin was set says the pin has not moved, and Save waits until
 *    the person searches it or keeps the pin under the new name.
 *
 * Map text is built from text nodes: a place name came from a person's typing or a search.
 */

type Point = {
  key: string;
  lat: number | null;
  lng: number | null;
  label: string;
  /** Named from the map (a dropped or dragged pin) until the person types over it. */
  auto: boolean;
  /** Typed in since its pin was set: the text may no longer say where the pin is. */
  edited: boolean;
};
type Option = { distance_m: number; duration_s: number; line: [number, number][] };
type Place = { label: string; lat: number; lng: number };
/** What a box's last search said: other matches, nothing found, too short to search, or a failure. */
type Found = { others: Place[]; none?: boolean; short?: boolean; error?: string };

export type PlannerLabels = {
  start: string;
  stop: string;
  end: string;
  searchPlaceholder: string;
  search: string;
  finding: string;
  noResults: string;
  otherMatches: string;
  tooShort: string;
  notPlaced: string;
  notMoved: string;
  keepPin: string;
  unresolved: string;
  pin: string;
  pinning: string;
  addStop: string;
  remove: string;
  up: string;
  down: string;
  routes: string;
  routeOption: string;
  onlyOne: string;
  loading: string;
  needEnds: string;
  save: string;
  cancel: string;
  pinned: string;
  dragHint: string;
  hoursMinutes: string;
  minutes: string;
  attribution: string;
  errors: Record<string, string>;
  /** The familiar words (26 Dec 2026). */
  fromPlaceholder: string;
  toPlaceholder: string;
  stopPlaceholder: string;
  myLocation: string;
  useMyLocation: string;
  locating: string;
  locationDenied: string;
  swap: string;
  clear: string;
  chooseOnMap: string;
  tapMapFor: string;
  recent: string;
  fastest: string;
  shortest: string;
  startGoogle: string;
  startWaze: string;
  startHint: string;
  saveAsTrip: string;
  saveAsTripHint: string;
  vehicle: string;
  driver: string;
  noDriver: string;
  plannedStart: string;
  saveTrip: string;
  /** The map screen (27 Dec 2026). */
  done: string;
  editPlaces: string;
  grow: string;
  shrink: string;
};

export type PlannerStop = { lat: number; lng: number; label: string };

/** Saving a plan made on its own as a new trip (owners and managers, where trips are on the plan). */
export type SaveAsTrip = {
  action: (formData: FormData) => void | Promise<void>;
  vehicles: { id: string; name: string }[];
  drivers: { id: string; name: string }[];
};

let counter = 0;
const newKey = () => `p${(counter += 1)}`;
const placed = (p: Point): p is Point & { lat: number; lng: number } => p.lat != null && p.lng != null;
const letter = (i: number) => String.fromCharCode(65 + (i % 26));

/** Places chosen before, on this phone: the first thing under an empty box, as in a navigation app. */
const RECENT_KEY = "fleetwise:recent-places";
const RECENT_MAX = 6;
function readRecent(): Place[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((p): p is Place =>
      !!p && typeof p.label === "string" && Number.isFinite(p.lat) && Number.isFinite(p.lng)).slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}
function remember(p: Place) {
  try {
    const list = [p, ...readRecent().filter((r) => r.label !== p.label)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch { /* nothing to keep */ }
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const rest = { ...record };
  delete rest[key];
  return rest;
}

function withoutKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  if (!set.has(key)) return set;
  const next = new Set(set);
  next.delete(key);
  return next;
}

// What carries white letters keeps the brand's literal colours in both themes: the light green of the dark theme would
// wash out under them.
const GREEN = "#00572C";
const GOLD = "#936505";

const backClass =
  "focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full text-xl text-ink active:translate-y-px";

const iconButton =
  "focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full text-lg text-sand-700 hover:bg-sand-100 disabled:opacity-40";

export function RoutePlanner({
  tripId = null,
  initialStops,
  origin,
  destination,
  savedDistanceM,
  labels,
  numberLocale,
  saveAction,
  saveAsTrip,
  cancelHref,
  withBar = false,
  back,
  heading,
}: {
  /** The trip being planned; null for the planner on its own (/routes). */
  tripId?: string | null;
  initialStops: PlannerStop[];
  origin: string;
  destination: string;
  /** The saved route's length, to choose the same route again when the routes come back. */
  savedDistanceM: number | null;
  labels: PlannerLabels;
  numberLocale: string;
  /** A trip's planner: keeps the chosen route on the trip. */
  saveAction?: (formData: FormData) => void | Promise<void>;
  /** The planner on its own: saves the plan as a new trip. */
  saveAsTrip?: SaveAsTrip | null;
  cancelHref?: string;
  /** The page puts a slim row of its own above the map on a phone (a trip's way back). */
  withBar?: boolean;
  /** The planner on its own, opened from the map: a round Back to it on a phone, as every panel has. */
  back?: { href: string; label: string };
  /** The screen's name beside Back on a phone (the page's title). */
  heading?: ReactNode;
}) {
  const [points, setPoints] = useState<Point[]>(() =>
    initialStops.length >= 2
      ? initialStops.map((s) => ({ key: newKey(), lat: s.lat, lng: s.lng, label: s.label, auto: false, edited: false }))
      : [
          { key: newKey(), lat: null, lng: null, label: origin, auto: false, edited: false },
          { key: newKey(), lat: null, lng: null, label: destination, auto: false, edited: false },
        ],
  );
  const [active, setActive] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [recent, setRecent] = useState<Place[]>([]);
  const [options, setOptions] = useState<Option[]>([]);
  const [chosen, setChosen] = useState(0);
  const matchSaved = useRef(savedDistanceM);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Record<string, Found>>({});
  /** Boxes with a search on its way, by the change it was asked for at. */
  const [searching, setSearching] = useState<Record<string, number>>({});
  /** Boxes the opening lookup has still to reach. */
  const [queued, setQueued] = useState<ReadonlySet<string>>(() => new Set());
  const [ready, setReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationProblem, setLocationProblem] = useState<string | null>(null);
  /** On a phone the boxes fold into one line once a route is found, as in a maps app; a tap opens them. */
  const [editing, setEditing] = useState(true);
  const [sheet, setSheet] = useState<SheetSize>("peek");

  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const pointsRef = useRef(points);
  const activeRef = useRef(active);
  pointsRef.current = points;
  activeRef.current = active;
  const holder = useRef<HTMLDivElement>(null);
  /** Each box's changes, counted. An answer asked for at an older count is out of date. */
  const changes = useRef(new Map<string, number>());
  /** Boxes the person has acted on: the opening lookup leaves them alone. */
  const touched = useRef(new Set<string>());

  const tripQuery = tripId ? `trip=${encodeURIComponent(tripId)}&` : "";
  const ends = points.length >= 2 && placed(points[0]) && placed(points[points.length - 1]);
  const route = useMemo(() => (ends ? points.filter(placed).map((p) => ({ lat: p.lat, lng: p.lng })) : []), [points, ends]);
  const routeKey = JSON.stringify(route);

  const roleOf = (i: number) => (i === 0 ? labels.start : i === points.length - 1 ? labels.end : labels.stop.replace("{n}", String(i)));
  const placeholderOf = (i: number) => (i === 0 ? labels.fromPlaceholder : i === points.length - 1 ? labels.toPlaceholder : labels.stopPlaceholder);

  useEffect(() => setRecent(readRecent()), []);

  // == Who changed a box last ==================================================
  const change = (key: string): number => {
    const n = (changes.current.get(key) ?? 0) + 1;
    changes.current.set(key, n);
    return n;
  };

  /** The person acted on this box: what was on its way for it, or listed under it, is over. */
  const takeOver = (key: string): number => {
    touched.current.add(key);
    setQueued((q) => withoutKey(q, key));
    setSearching((s) => without(s, key));
    setFound((f) => without(f, key));
    return change(key);
  };

  // == Naming a pin ============================================================
  const nameIt = async (key: string, at: number, lat: number, lng: number) => {
    const response = await fetch(`/api/routing/search?${tripQuery}lat=${lat}&lng=${lng}`).catch(() => null);
    const json = response?.ok ? ((await response.json().catch(() => null)) as { label?: string | null } | null) : null;
    const label = json?.label;
    // A name for where the pin was before it moved again is not its name.
    if (!label || changes.current.get(key) !== at) return;
    setPoints((list) => list.map((p) => (p.key === key && p.auto ? { ...p, label } : p)));
  };

  const place = (key: string, lat: number, lng: number) => {
    const at = takeOver(key);
    setPoints((list) => list.map((p) => (p.key === key ? { ...p, lat, lng, label: labels.pinned, auto: true, edited: false } : p)));
    void nameIt(key, at, lat, lng);
  };

  // == The map, once (and once more when the theme changes under it) ============
  const dark = useDark();
  useEffect(() => {
    let cancelled = false;
    const placedMarkers = markers.current;
    void Promise.all([loadMapLibre(), mapStyle(dark)]).then(([lib, style]) => {
      if (cancelled || !holder.current) return;
      libRef.current = lib;
      const map = new lib.Map({ container: holder.current, style, center: HOME, zoom: 4.5, attributionControl: false });
      map.addControl(new lib.AttributionControl({ compact: true, customAttribution: labels.attribution }), "bottom-right");
      if (window.matchMedia("(min-width: 1024px)").matches) map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      mapRef.current = map;

      map.on("click", (e) => {
        // A tap on a route chooses it; that is handled by the line layers.
        if (map.getLayer("routes-alt") && map.queryRenderedFeatures(e.point, { layers: ["routes-alt"] }).length > 0) return;
        const list = pointsRef.current;
        const key = activeRef.current ?? list.find((p) => !placed(p))?.key ?? null;
        if (!key) return;
        place(key, e.lngLat.lat, e.lngLat.lng);
        const after = list.findIndex((p) => p.key === key);
        const next = list.find((p, i) => i > after && !placed(p));
        setActive(next?.key ?? null);
      });

      map.on("load", () => {
        map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: "routes-alt",
          type: "line",
          source: "routes",
          filter: ["==", ["get", "chosen"], false],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": themeColour("sand-400", "#716e64"), "line-width": 6, "line-opacity": 0.75 },
        });
        map.addLayer({
          id: "routes-chosen",
          type: "line",
          source: "routes",
          filter: ["==", ["get", "chosen"], true],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": lineColours(dark).driven, "line-width": 7 },
        });
        map.on("click", "routes-alt", (e) => {
          const idx = Number(e.features?.[0]?.properties?.idx);
          if (Number.isFinite(idx)) setChosen(idx);
        });
        map.on("mouseenter", "routes-alt", () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", "routes-alt", () => (map.getCanvas().style.cursor = ""));
        setReady(true);
      });
    });
    return () => {
      cancelled = true;
      placedMarkers.forEach((m) => m.remove());
      placedMarkers.clear();
      mapRef.current?.remove();
      mapRef.current = null;
      setReady(false);
    };
    // The map is made once a theme; handlers read the latest points through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  // == Pins follow the points ==================================================
  useEffect(() => {
    const lib = libRef.current;
    const map = mapRef.current;
    if (!lib || !map || !ready) return;
    const seen = new Set<string>();
    points.forEach((p, i) => {
      if (!placed(p)) return;
      seen.add(p.key);
      let marker = markers.current.get(p.key);
      if (!marker) {
        const el = document.createElement("div");
        el.className =
          "flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-sm font-bold text-white shadow-md";
        el.style.background = GREEN;
        const created = new lib.Marker({ element: el, draggable: true }).setLngLat([p.lng, p.lat]).addTo(map);
        const key = p.key;
        created.on("dragend", () => {
          const at = created.getLngLat();
          place(key, at.lat, at.lng);
        });
        markers.current.set(key, created);
        marker = created;
      }
      marker.setLngLat([p.lng, p.lat]);
      const el = marker.getElement();
      el.textContent = letter(i);
      el.setAttribute("aria-label", `${roleOf(i)}: ${p.label}`);
      el.style.background = i === 0 || i === points.length - 1 ? GREEN : GOLD;
    });
    for (const [key, marker] of markers.current) {
      if (!seen.has(key)) {
        marker.remove();
        markers.current.delete(key);
      }
    }
    // roleOf reads labels and the count, both covered by points.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, ready]);

  // == Routes for the points, shortly after they stop changing =================
  useEffect(() => {
    if (route.length < 2) {
      setOptions([]);
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("loading");
      setProblem(null);
      const response = await fetch("/api/routing/routes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(tripId ? { trip_id: tripId, points: route } : { points: route }),
        signal: controller.signal,
      }).catch(() => null);
      if (controller.signal.aborted) return;
      const json = (await response?.json().catch(() => null)) as { options?: Option[]; error?: string } | null;
      if (!response?.ok || !json?.options) {
        setOptions([]);
        setStatus("error");
        setProblem(labels.errors[json?.error ?? "unavailable"] ?? labels.errors.unavailable);
        return;
      }
      const list = json.options;
      setOptions(list);
      // Reopening a saved plan: choose the route it saved, not simply the first one offered.
      const saved = matchSaved.current;
      matchSaved.current = null;
      if (saved != null) {
        let best = 0;
        list.forEach((o, idx) => {
          if (Math.abs(o.distance_m - saved) < Math.abs(list[best].distance_m - saved)) best = idx;
        });
        setChosen(best);
      } else {
        setChosen((c) => (c < list.length ? c : 0));
      }
      setStatus("idle");
    }, 450);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // routeKey stands for route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, tripId]);

  // == Lines on the map, and the view fitted to them ===========================
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const source = map.getSource("routes") as GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: options.map((o, idx) => ({
        type: "Feature",
        properties: { idx, chosen: idx === chosen },
        geometry: { type: "LineString", coordinates: o.line },
      })),
    });
  }, [options, chosen, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const shown = [
      ...points.filter(placed).map((p) => ({ lat: p.lat, lng: p.lng })),
      ...(options[0]?.line ?? []).map(([lng, lat]) => ({ lat, lng })),
    ];
    const box = boundsOf(shown);
    const wide = window.matchMedia("(min-width: 1024px)").matches;
    // On a phone the sheet rises to half as routes arrive (below): fitted above it, so the route's end shows.
    const cover = sheetCoverPx(holder.current?.closest("[data-map-screen]"), options.length > 0 ? "half" : "peek");
    if (box && shown.length > 1) map.fitBounds(box, { padding: wide ? 60 : { top: 96, bottom: 40 + cover, left: 36, right: 36 }, maxZoom: 13, duration: 300 });
    else if (shown.length === 1) map.easeTo({ center: [shown[0].lng, shown[0].lat], zoom: 11, duration: 300 });
    // Fitted when a new set of routes arrives, not on every choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, ready]);

  useEffect(() => {
    if (options.length === 0) return;
    // Not while a place is being chosen on the map; a box that was just searched is done with, so on
    // a phone the keyboard closes and the route shows, as in a maps app.
    if (activeRef.current === null) {
      setEditing(false);
      const typing = document.activeElement;
      if (typing instanceof HTMLInputElement && typing.id.startsWith("rp_") && !window.matchMedia("(min-width: 1024px)").matches) typing.blur();
    }
    setSheet((size) => (size === "peek" ? "half" : size));
    // Only when a new set of routes arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options]);

  // == Searching ===============================================================
  const put = (key: string, p: Place) => {
    setPoints((list) =>
      list.map((x) => (x.key === key ? { ...x, lat: p.lat, lng: p.lng, label: p.label, auto: false, edited: false } : x)),
    );
    if (p.label !== labels.myLocation) {
      remember(p);
      setRecent(readRecent());
    }
  };

  /** A place search's refusal in its own words: never the route allowance's. */
  const searchProblem = (code: string | undefined): string =>
    code === "busy"
      ? labels.errors.busy
      : !code || code === "unavailable"
        ? labels.errors.searchDown
        : (labels.errors[code] ?? labels.errors.searchDown);

  /**
   * Finds the box's text. As in a navigation app the best match goes on the map at once; the
   * other matches stay listed to switch to. `opening` marks the lookup as the planner opens,
   * which the person did not ask for and which stops if they leave.
   */
  const search = async (key: string, opening: { signal: AbortSignal } | null = null) => {
    const point = pointsRef.current.find((p) => p.key === key);
    if (!point) return;
    const query = point.label.trim();
    const at = opening ? change(key) : takeOver(key);
    if (query.length < 3) {
      setFound((f) => ({ ...f, [key]: { others: [], short: true } }));
      return;
    }
    setSearching((s) => ({ ...s, [key]: at }));
    const response = await fetch(`/api/routing/search?${tripQuery}q=${encodeURIComponent(query)}`, {
      signal: opening?.signal,
    }).catch(() => null);
    const json = (await response?.json().catch(() => null)) as { places?: Place[]; error?: string } | null;
    setSearching((s) => (s[key] === at ? without(s, key) : s));
    // The person changed this box while the answer was on its way: theirs stands.
    if (changes.current.get(key) !== at || opening?.signal.aborted) return;
    if (!response?.ok) {
      setFound((f) => ({ ...f, [key]: { others: [], error: searchProblem(json?.error) } }));
      return;
    }
    const places = json?.places ?? [];
    if (places[0]) {
      put(key, places[0]);
      // Found: the box no longer waits for a tap on the map.
      setActive((a) => (a === key ? null : a));
      setFound((f) => ({ ...f, [key]: { others: places.slice(1) } }));
    } else {
      setFound((f) => ({ ...f, [key]: { others: [], none: true } }));
      // "Tap the map to drop a pin": the tap now lands on this box. Not on opening, when the
      // person has asked for nothing yet.
      if (!opening) setActive(key);
    }
  };

  const choosePlace = (key: string, p: Place) => {
    takeOver(key);
    put(key, p);
    setActive(null);
    setFocused(null);
  };

  /** The pin stays where it is, under the name typed over it. */
  const keepPin = (key: string) => {
    takeOver(key);
    setPoints((list) => list.map((x) => (x.key === key ? { ...x, auto: false, edited: false } : x)));
    setActive((a) => (a === key ? null : a));
  };

  // == Your location ===========================================================
  /** The start box to where the phone is, as a navigation app starts. Quiet: no message on failure. */
  const fromHere = (quiet = false) => {
    if (!("geolocation" in navigator)) {
      if (!quiet) setLocationProblem(labels.locationDenied);
      return;
    }
    const key = pointsRef.current[0]?.key;
    if (!key) return;
    setLocating(true);
    setLocationProblem(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        // The person put something in the start box meanwhile: theirs stands.
        const start = pointsRef.current[0];
        if (!start || start.key !== key || (quiet && (placed(start) || start.label.trim() !== ""))) return;
        takeOver(key);
        put(key, { label: labels.myLocation, lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setLocating(false);
        if (!quiet) setLocationProblem(labels.locationDenied);
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };

  // A new plan starts from where the phone is, when the phone already allows it (nothing is asked).
  useEffect(() => {
    if (tripId || initialStops.length >= 2 || origin.trim() !== "") return;
    const permissions = (navigator as Navigator & { permissions?: Permissions }).permissions;
    void permissions?.query({ name: "geolocation" as PermissionName })
      .then((state) => { if (state.state === "granted") fromHere(true); })
      .catch(() => undefined);
    // Once, as the planner opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A trip that names its places but has no pins yet: the names are looked up as the planner
  // opens, as if Search had been pressed, one box after the other (the place search takes one
  // request a second for all of FLEETWISE). A box the person has already typed in, pinned or
  // searched is theirs and is left alone. Leaving the page stops the lookup.
  useEffect(() => {
    if (initialStops.length >= 2) return;
    const names = pointsRef.current.filter((p) => !placed(p) && p.label.trim() !== "").map((p) => p.key);
    if (names.length === 0) return;
    const controller = new AbortController();
    setQueued(new Set(names));
    void (async () => {
      for (const key of names) {
        if (controller.signal.aborted) return;
        setQueued((q) => withoutKey(q, key));
        const now = pointsRef.current.find((p) => p.key === key);
        if (!now || placed(now) || touched.current.has(key)) continue;
        await search(key, { signal: controller.signal });
      }
    })();
    return () => {
      controller.abort();
      setQueued(new Set());
    };
    // Once, as the planner opens; each box is read through the ref when the lookup reaches it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // == The list ================================================================
  const move = (i: number, by: -1 | 1) =>
    setPoints((list) => {
      const j = i + by;
      if (j < 0 || j >= list.length) return list;
      const copy = [...list];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });

  /** From and Where to change places, stops reversed with them, as in a navigation app. */
  const swap = () => setPoints((list) => [...list].reverse());

  const addStop = () => {
    const key = newKey();
    setPoints((list) => [
      ...list.slice(0, -1),
      { key, lat: null, lng: null, label: "", auto: false, edited: false },
      list[list.length - 1],
    ]);
    setActive(key);
  };

  const remove = (key: string) => {
    takeOver(key);
    setPoints((list) => (list.length > 2 ? list.filter((p) => p.key !== key) : list));
    setActive((a) => (a === key ? null : a));
  };

  /** Empties a box (a stop between is taken out). */
  const clear = (key: string, i: number) => {
    if (i > 0 && i < pointsRef.current.length - 1) {
      remove(key);
      return;
    }
    takeOver(key);
    setPoints((list) => list.map((x) => (x.key === key ? { ...x, lat: null, lng: null, label: "", auto: false, edited: false } : x)));
    setFocused(key);
  };

  const km = (m: number) => `${new Intl.NumberFormat(numberLocale, { maximumFractionDigits: m < 10_000 ? 1 : 0 }).format(m / 1000)} km`;
  const time = (s: number) => {
    const h = Math.floor(s / 3600);
    const min = Math.round((s % 3600) / 60);
    return h > 0 ? labels.hoursMinutes.replace("{h}", String(h)).replace("{m}", String(min)) : labels.minutes.replace("{m}", String(min));
  };

  const busy = (key: string) => key in searching;
  const lookingUp = (key: string) => key in searching || queued.has(key);
  // A box whose text and pin may disagree, or a stop named but not on the map: saving now
  // would keep the wrong place, or quietly drop the stop.
  const unresolved = points.some(
    (p, i) => (placed(p) && p.edited) || (!placed(p) && p.label.trim() !== "" && i > 0 && i < points.length - 1),
  );
  const anySearch = Object.keys(searching).length > 0 || queued.size > 0;

  const savedStops = points.filter(placed).map((p) => ({ lat: p.lat, lng: p.lng, label: p.label.trim() }));
  const canSave = options.length > 0 && status !== "loading" && !anySearch && !unresolved;
  const fastest = options.length > 1 ? options.reduce((b, o, i) => (o.duration_s < options[b].duration_s ? i : b), 0) : -1;
  const shortest = options.length > 1 ? options.reduce((b, o, i) => (o.distance_m < options[b].distance_m ? i : b), 0) : -1;
  const google = canSave ? googleMapsLink(savedStops) : null;
  const waze = canSave ? wazeLink(savedStops[savedStops.length - 1]) : null;
  const activeIndex = points.findIndex((p) => p.key === active);

  const compact = !editing && ends && options.length > 0;
  const first = points[0];
  const last = points[points.length - 1];
  const backLink = (extra: string) =>
    back ? (
      <Link href={back.href} aria-label={back.label} title={back.label} className={cn(backClass, extra)}>
        <ChevronLeftIcon aria-hidden />
      </Link>
    ) : null;

  return (
    <MapScreen
      topIn="panel"
      className={cn(withBar && "map-screen-bar", options.length === 0 && "planner-idle")}
      size={sheet}
      onSize={setSheet}
      labels={{ grow: labels.grow, shrink: labels.shrink }}
      map={<div ref={holder} className="h-full w-full" />}
      top={
        <>
          {/* == Where from, where to: one line once a route is found (a phone), the boxes otherwise ==
              28 Dec 2026 (open request 46, "too cluttered, you can barely look at the map"): Back and the
              screen's name sit in the card's own header row, never a row of their own over the map. */}
          {compact ? (
            <div className="flex items-center gap-2 lg:hidden">
            {back ? backLink("shadow-md border border-sand-200 bg-surface") : null}
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={labels.editPlaces}
              className="focus-ring flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-sand-200 bg-surface px-3 text-left shadow-lg"
            >
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-2xs font-bold text-white">A</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{first.label}</span>
              <ArrowRightIcon aria-hidden className="shrink-0 text-sand-500" />
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-2xs font-bold text-white">{letter(points.length - 1)}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{last.label}</span>
              <EditIcon aria-hidden className="shrink-0 text-brand-ink" />
            </button>
            </div>
          ) : null}
          <div className={cn("max-h-[55dvh] overflow-y-auto rounded-2xl border border-sand-200 bg-surface p-2 shadow-lg lg:max-h-none lg:overflow-visible lg:shadow-sm", compact && "max-lg:hidden")}>
            <div className="mb-1 flex items-center gap-2 pl-0.5">
              {back ? <span className="lg:hidden">{backLink("bg-surface-sunken hover:bg-sand-200")}</span> : null}
              {heading ? <div className="min-w-0 flex-1 lg:hidden">{heading}</div> : <div className="flex-1" />}
              {points.length < 25 ? (
                <button type="button" onClick={addStop} className={buttonVariants({ variant: "secondary", size: "sm", className: "shrink-0" })}>
                  <PlusIcon aria-hidden /> {labels.addStop}
                </button>
              ) : null}
              {options.length > 0 ? (
                <button type="button" onClick={() => setEditing(false)} className={buttonVariants({ variant: "primary", size: "sm", className: "shrink-0 lg:hidden" })}>
                  {labels.done}
                </button>
              ) : null}
            </div>
            <div className="flex items-stretch gap-1">
              <ol className="flex min-w-0 flex-1 flex-col">
                {points.map((p, i) => {
                  const f = found[p.key];
                  const isEnd = i === 0 || i === points.length - 1;
                  const showRecent = focused === p.key && p.label.trim() === "" && !placed(p) && recent.length > 0;
                  // Room in the box for its buttons only when they show, so "Choose the start" fits.
                  const showSearch = p.label.trim() !== "" && (p.edited || !placed(p));
                  const showClear = p.label !== "" || !isEnd;
                  const buttons = Number(showSearch) + Number(showClear);
                  return (
                    <li key={p.key} className="relative">
                      {/* The dotted line from one place to the next, as in a navigation app. */}
                      {i < points.length - 1 ? (
                        <span aria-hidden className="absolute left-[15px] top-9 h-[calc(100%-1.5rem)] border-l-2 border-dotted border-sand-300" />
                      ) : null}
                      <div className="flex items-center gap-1.5 py-1">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white",
                            isEnd ? "bg-brand-600" : "bg-gold-600",
                          )}
                        >
                          {letter(i)}
                        </span>
                        <label className="sr-only" htmlFor={`rp_${p.key}`}>{roleOf(i)}</label>
                        <div className={cn("relative min-w-0 flex-1 rounded-xl", active === p.key && "ring-2 ring-brand-600")}>
                          <input
                            id={`rp_${p.key}`}
                            value={p.label}
                            placeholder={placeholderOf(i)}
                            maxLength={160}
                            enterKeyHint="search"
                            autoComplete="off"
                            onFocus={() => setFocused(p.key)}
                            onBlur={() => setTimeout(() => setFocused((k) => (k === p.key ? null : k)), 200)}
                            onChange={(e) => {
                              const label = e.target.value;
                              takeOver(p.key);
                              setPoints((list) => list.map((x) => (x.key === p.key ? { ...x, label, auto: false, edited: true } : x)));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                if (!busy(p.key)) void search(p.key);
                              }
                            }}
                            className={cn("min-h-11 w-full min-w-0 rounded-xl border border-sand-200 bg-sand-50 py-2 pl-3 text-base text-ink placeholder:text-sand-500", buttons === 2 ? "pr-20" : buttons === 1 ? "pr-11" : "pr-3")}
                          />
                          <span className="absolute inset-y-0 right-1 flex items-center">
                            {showSearch ? (
                              <button type="button" onClick={() => void search(p.key)} disabled={busy(p.key)} className="focus-ring inline-flex size-9 items-center justify-center rounded-full text-brand-ink hover:bg-sand-100" aria-label={`${labels.search}: ${roleOf(i)}`}>
                                <SearchIcon />
                              </button>
                            ) : null}
                            {showClear ? (
                              <button type="button" onClick={() => clear(p.key, i)} className="focus-ring inline-flex size-9 items-center justify-center rounded-full text-sand-600 hover:bg-sand-100" aria-label={`${isEnd ? labels.clear : labels.remove}: ${roleOf(i)}`}>
                                <CloseIcon />
                              </button>
                            ) : null}
                          </span>
                        </div>
                        <button
                          type="button"
                          aria-pressed={active === p.key}
                          onClick={() => setActive(active === p.key ? null : p.key)}
                          className={cn(iconButton, active === p.key && "bg-brand-tint text-brand-ink")}
                          aria-label={`${labels.chooseOnMap}: ${roleOf(i)}`}
                          title={labels.chooseOnMap}
                        >
                          <PinIcon />
                        </button>
                        {!isEnd ? (
                          <span className="flex flex-col">
                            <button type="button" onClick={() => move(i, -1)} className="focus-ring inline-flex h-6 w-8 items-center justify-center rounded text-sand-600" aria-label={`${labels.up}: ${roleOf(i)}`}>
                              <ArrowUpIcon />
                            </button>
                            <button type="button" onClick={() => move(i, 1)} className="focus-ring inline-flex h-6 w-8 items-center justify-center rounded text-sand-600" aria-label={`${labels.down}: ${roleOf(i)}`}>
                              <ChevronDownIcon />
                            </button>
                          </span>
                        ) : null}
                      </div>
                      <div className="pl-10">
                        {i === 0 && (p.label === "" || (locating && !placed(p))) ? (
                          <button type="button" onClick={() => fromHere(false)} disabled={locating} className="focus-ring mb-1 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-brand-tint px-3.5 text-sm font-medium text-brand-ink">
                            <PinIcon aria-hidden /> {locating ? labels.locating : labels.useMyLocation}
                          </button>
                        ) : null}
                        {i === 0 && locationProblem ? <p role="alert" className="mb-1 text-sm text-status-due">{locationProblem}</p> : null}
                        {lookingUp(p.key) ? <p role="status" className="mb-1 text-sm text-sand-600">{labels.finding}</p> : null}
                        {f?.error ? <p role="alert" className="mb-1 text-sm text-status-due">{f.error}</p> : null}
                        {f?.short ? <p role="status" className="mb-1 text-sm text-sand-600">{labels.tooShort}</p> : null}
                        {f?.none ? <p role="status" className="mb-1 text-sm text-sand-600">{labels.noResults}</p> : null}
                        {placed(p) && p.edited && !lookingUp(p.key) ? (
                          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                            <p className="font-medium text-status-due">{labels.notMoved}</p>
                            <button type="button" onClick={() => keepPin(p.key)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                              {labels.keepPin}
                            </button>
                          </div>
                        ) : null}
                        {!placed(p) && p.label.trim() !== "" && !lookingUp(p.key) && !f ? (
                          <p className="mb-1 text-sm text-sand-600">{labels.notPlaced}</p>
                        ) : null}
                        {showRecent ? (
                          <div className="mb-1">
                            <p className="px-1 text-xs font-medium uppercase tracking-wide text-sand-500">{labels.recent}</p>
                            <ul className="mt-1 flex flex-col divide-y divide-sand-100 rounded-xl border border-sand-200 bg-surface">
                              {recent.map((r, n) => (
                                <li key={n}>
                                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choosePlace(p.key, r)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm text-ink hover:bg-sand-50">
                                    <span aria-hidden className="text-sand-500"><PinIcon /></span>
                                    <span className="min-w-0 truncate">{r.label}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {f?.others.length ? (
                          <div className="mb-1">
                            <p className="px-1 text-xs text-sand-600">{labels.otherMatches}</p>
                            <ul className="mt-1 flex flex-col divide-y divide-sand-100 rounded-xl border border-sand-200 bg-surface">
                              {f.others.map((other, n) => (
                                <li key={n}>
                                  <button type="button" onClick={() => choosePlace(p.key, other)} className="min-h-11 w-full px-3 py-2 text-left text-sm text-ink hover:bg-sand-50">
                                    {other.label}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <button type="button" onClick={swap} className={cn(iconButton, "self-center")} aria-label={labels.swap} title={labels.swap}>
                <SwapIcon />
              </button>
            </div>
          </div>
        </>
      }
      sheet={
        <div className="flex flex-col gap-3">
          {/* Before there is a route: one line saying what to do next, nothing more (28 Dec 2026). */}
          <p className={cn("text-sm font-medium text-ink", options.length > 0 && !active && status !== "loading" && status !== "error" && "sr-only")} role="status">
            {status === "loading"
              ? labels.loading
              : status === "error"
                ? problem
                : active && activeIndex >= 0
                  ? labels.tapMapFor.replace("{letter}", letter(activeIndex))
                  : !ends
                    ? labels.needEnds
                    : unresolved
                      ? labels.unresolved
                      : labels.dragHint}
          </p>
          <div className={cn(options.length === 0 && "hidden")}>
            <h3 className="sr-only">{labels.routes}</h3>
            {options.length > 0 ? (
              <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
                {options.map((o, idx) => (
                  <li key={idx} className="min-w-[10.5rem] flex-1 lg:min-w-0">
                    <button
                      type="button"
                      aria-pressed={idx === chosen}
                      onClick={() => setChosen(idx)}
                      className={cn(
                        "focus-ring flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left",
                        idx === chosen ? "border-brand-600 bg-brand-tint" : "border-sand-200 bg-surface",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block text-lg font-bold tabular-nums text-ink">{time(o.duration_s)}</span>
                        <span className="block text-sm tabular-nums text-sand-700">{km(o.distance_m)}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1 text-xs font-semibold">
                        {idx === fastest ? <span className="rounded-full bg-brand-600 px-2 py-0.5 text-white">{labels.fastest}</span> : null}
                        {idx === shortest && shortest !== fastest ? <span className="rounded-full bg-gold-600 px-2 py-0.5 text-white">{labels.shortest}</span> : null}
                        {options.length > 1 && idx !== fastest && idx !== shortest ? (
                          <span className="text-sand-500">{labels.routeOption.replace("{n}", String(idx + 1))}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {options.length === 1 ? <p className="mt-2 text-sm text-sand-600">{labels.onlyOne}</p> : null}
          </div>

          {/* Start: turn-by-turn stays with the navigation apps drivers already use. */}
          {google ? (
            <div className="flex flex-col gap-2">
              <a href={google} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "primary", size: "lg", fullWidth: true })}>
                {labels.startGoogle}
              </a>
              {waze ? (
                <a href={waze} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary", fullWidth: true })}>
                  {labels.startWaze}
                </a>
              ) : null}
              {/* Only with stops between: it is about the stops. */}
              {points.length > 2 ? <p className="text-xs text-sand-600">{labels.startHint}</p> : null}
            </div>
          ) : null}

          {saveAction && tripId ? (
            <form action={saveAction} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="trip_id" value={tripId} />
              <input type="hidden" name="waypoints" value={JSON.stringify(savedStops)} />
              <input type="hidden" name="choice" value={String(chosen)} />
              <SubmitButton variant={google ? "secondary" : "primary"} disabled={!canSave}>
                {labels.save}
              </SubmitButton>
              {cancelHref ? <a href={cancelHref} className={buttonVariants({ variant: "ghost" })}>{labels.cancel}</a> : null}
            </form>
          ) : null}

          {saveAsTrip && !tripId && canSave ? (
            <DialogForm
              trigger={labels.saveAsTrip}
              triggerVariant="secondary"
              triggerFullWidth
              title={labels.saveAsTrip}
              description={labels.saveAsTripHint}
              closeLabel={labels.cancel}
              size="md"
            >
              <form action={saveAsTrip.action}>
                <RequestIdInput action="trips:create-with-route" />
                <input type="hidden" name="waypoints" value={JSON.stringify(savedStops)} />
                <input type="hidden" name="choice" value={String(chosen)} />
                <DialogFields columns={1}>
                  <Field label={labels.vehicle} htmlFor="rp_vehicle" required>
                    <Select id="rp_vehicle" name="machine_id" required defaultValue="">
                      <option value="" disabled>{labels.vehicle}</option>
                      {saveAsTrip.vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </Select>
                  </Field>
                  <Field label={labels.driver} htmlFor="rp_driver">
                    <Select id="rp_driver" name="driver_id" defaultValue="">
                      <option value="">{labels.noDriver}</option>
                      {saveAsTrip.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                  </Field>
                  <Field label={labels.plannedStart} htmlFor="rp_when">
                    <Input id="rp_when" name="planned_start" type="datetime-local" />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={labels.cancel}>
                  <SubmitButton variant="primary">{labels.saveTrip}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          ) : null}
          {/* With routes on the map, whose they are (the map's own credits say it too, behind its i). */}
          {options.length > 0 ? <p className="order-last text-xs text-sand-500">{labels.attribution}</p> : null}
        </div>
      }
    />
  );
}
