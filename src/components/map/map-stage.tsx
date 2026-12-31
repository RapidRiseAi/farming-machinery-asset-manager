"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { GeolocateControl, Map as MapLibreMap, Marker } from "maplibre-gl";

import { boundsOf } from "@/lib/map-data";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { ArrowUpRightIcon, ChevronRightIcon, CloseIcon, FrameIcon, NavigateIcon } from "@/components/ui/icons";
import { MapScreen, sheetCoverPx, type SheetSize } from "./map-screen";
import { HOME, lineColours, loadMapLibre, mapStyle, useDark } from "./map-style";

/**
 * The map's one page (27 Dec 2026, open request 45, the founder: "only have one page with buttons to
 * access what you want ... easy to plan a route, see a route, start a route, start tracking and see
 * current locations and route histories ... use buttons and pop up pages or page transitions").
 *
 * The map lives here, in the layout of /map, so it stays on the screen while the panels change under
 * it: the buttons (/map), Trips, a trip, Vehicles now, History, a drive. Each panel is its own page in
 * the sheet, so the phone's Back button steps back through them, and comes up into the sheet as a
 * phone app's next screen does. A panel says what the map should show (`ShowOnMap`: a trip's route,
 * a drive's route); with none, the map shows the fleet: every vehicle where it was last heard from,
 * named, problems with a place, trips still to drive as planned routes and drives under way.
 *
 * A tap on a vehicle or a problem, on the map or in a list, shows its card in the sheet (Open,
 * Directions); the panel waits under it. Asks the server again every minute while it is in front, so
 * positions move without a reload. Map text is built from text nodes: names came from people's typing.
 */
export type HubPin = {
  id: string;
  lat: number;
  lng: number;
  label: string;
  detail: string;
  tone: "live" | "seen" | "old" | "fault" | "stop";
  href?: string;
  /** What the card's Open button says (a vehicle, a problem); `labels.open` otherwise. */
  openLabel?: string;
  /** How old a vehicle's position is, beside its name on the map ("5 min", "2 d"). */
  age?: string;
};
export type HubLine = { id: string; kind: "planned" | "driven"; coords: [number, number][] };
export type StageLabels = {
  open: string;
  directions: string;
  close: string;
  showAll: string;
  myLocation: string;
  grow: string;
  shrink: string;
};

/** What a panel asks the map to show instead of the fleet. */
export type MapFocus = { pins: HubPin[]; lines: HubLine[] };

type Stage = {
  /** The fleet as the map shows it with no panel focus: the lists read their vehicles from here. */
  pins: HubPin[];
  focus: (what: MapFocus | null) => void;
  select: (id: string) => void;
  setSheet: (size: SheetSize) => void;
};

const StageContext = createContext<Stage | null>(null);

export function useMapStage(): Stage {
  const stage = useContext(StageContext);
  if (!stage) throw new Error("useMapStage outside the map's page");
  return stage;
}

// What carries white letters keeps the brand's literal colours in both themes.
const GREEN = "#00572C";
const GOLD = "#936505";
const RED = "#b3201f";
const GREY = "#716e64";
const REFRESH_MS = 60_000;

export const toneColour = (tone: HubPin["tone"]) => (tone === "fault" ? RED : tone === "stop" ? GOLD : tone === "old" ? GREY : GREEN);
export const isVehicle = (pin: HubPin) => pin.tone === "live" || pin.tone === "seen" || pin.tone === "old";

function pinElement(pin: HubPin, chosen: boolean): HTMLElement {
  const el = document.createElement("div");
  if (pin.tone === "fault") {
    el.className = cn("rounded-full border-2 border-white shadow", chosen ? "size-6" : "size-4");
    el.style.background = RED;
    return el;
  }
  if (pin.tone === "stop") {
    el.className = "flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow";
    el.style.background = GOLD;
    el.textContent = pin.label.slice(0, 1);
    return el;
  }
  // A vehicle: a dot and its name, like a friend on a phone's map; the chosen one stands out.
  el.className = cn(
    "flex max-w-[13rem] items-center gap-1.5 rounded-full border-2 py-0.5 pl-1 pr-1.5 text-xs font-semibold text-white shadow-md transition-transform",
    chosen ? "scale-110 border-gold-500" : "border-white",
  );
  el.style.background = pin.tone === "old" ? GREY : GREEN;
  const dot = document.createElement("span");
  dot.className = "size-2.5 shrink-0 rounded-full bg-white";
  if (pin.tone === "live") dot.style.boxShadow = "0 0 0 3px rgba(255,255,255,0.35)";
  const name = document.createElement("span");
  name.className = "truncate";
  name.textContent = pin.label;
  el.append(dot, name);
  // When it was last heard from, on the map itself (28 Dec 2026, open request 46).
  if (pin.age) {
    const age = document.createElement("span");
    age.className = "shrink-0 rounded-full bg-black/35 px-1.5 text-2xs font-bold leading-4";
    age.textContent = pin.age;
    el.append(age);
  }
  return el;
}

/** Google Maps directions to a point, from wherever the phone is. */
export const directionsTo = (pin: { lat: number; lng: number }) =>
  `https://www.google.com/maps/dir/?api=1&destination=${pin.lat.toFixed(6)},${pin.lng.toFixed(6)}`;

const roundButton =
  "focus-ring inline-flex size-12 items-center justify-center rounded-full border border-sand-200 bg-surface/95 text-xl text-ink shadow-md backdrop-blur hover:bg-surface active:translate-y-px";

export function MapStage({ pins, lines, labels, children }: { pins: HubPin[]; lines: HubLine[]; labels: StageLabels; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const locateRef = useRef<GeolocateControl | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const [ready, setReady] = useState(false);
  const [sheet, setSheet] = useState<SheetSize>("peek");
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  // Fitted once to what is shown; again whenever a panel asks for something else, never on the
  // minute's refresh (the person's own panning stands).
  const fittedFor = useRef<string | null>(null);

  const shown = useMemo(() => focus ?? { pins, lines }, [focus, pins, lines]);
  const chosen = selected ? (shown.pins.find((p) => p.id === selected) ?? pins.find((p) => p.id === selected) ?? null) : null;

  // == The map, once (and once more when the theme changes under it) ================================
  const dark = useDark();
  useEffect(() => {
    let cancelled = false;
    const placed = markers.current;
    const ink = lineColours(dark);
    void Promise.all([loadMapLibre(), mapStyle(dark)]).then(([lib, style]) => {
      if (cancelled || !holder.current) return;
      libRef.current = lib;
      const map = new lib.Map({ container: holder.current, style, center: HOME, zoom: 4.5, attributionControl: false });
      map.addControl(new lib.AttributionControl({ compact: true }), "bottom-left");
      // Pinch to zoom on a phone, as in every maps app; buttons where there is a mouse.
      if (window.matchMedia("(min-width: 1024px)").matches) map.addControl(new lib.NavigationControl({ showCompass: false }), "bottom-right");
      // The blue dot is MapLibre's; its button is ours (the round one over the map), so it is never
      // hidden under the sheet.
      const locate = new lib.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false });
      map.addControl(locate, "bottom-right");
      locateRef.current = locate;
      mapRef.current = map;
      map.on("click", () => setSelected(null));
      map.on("load", () => {
        map.addSource("hub-lines", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: "hub-planned", type: "line", source: "hub-lines", filter: ["==", ["get", "kind"], "planned"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ink.planned, "line-width": 4, "line-dasharray": [2, 1.5] },
        });
        map.addLayer({
          id: "hub-driven", type: "line", source: "hub-lines", filter: ["==", ["get", "kind"], "driven"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ink.driven, "line-width": 5 },
        });
        setReady(true);
      });
    });
    return () => {
      cancelled = true;
      placed.forEach((marker) => marker.remove());
      placed.clear();
      mapRef.current?.remove();
      mapRef.current = null;
      fittedFor.current = null;
      setReady(false);
    };
  }, [dark]);

  const fit = useCallback((map: MapLibreMap, what: MapFocus, duration: number) => {
    const box = boundsOf([...what.pins, ...what.lines.flatMap((l) => l.coords.map(([lng, lat]) => ({ lat, lng })))]);
    // Above the sheet as it stands, so nothing fitted sits under it.
    const cover = sheetCoverPx(holder.current?.closest("[data-map-screen]"), sheetRef.current);
    if (box) map.fitBounds(box, { padding: { top: 84, bottom: 40 + cover, left: 64, right: 72 }, maxZoom: 14, duration });
  }, []);

  // == Pins and lines follow what is shown (the page refreshes every minute) =========================
  useEffect(() => {
    const lib = libRef.current;
    const map = mapRef.current;
    if (!lib || !map || !ready) return;
    const keep = new Set(shown.pins.map((p) => p.id));
    for (const [id, marker] of markers.current) {
      if (!keep.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const pin of shown.pins) {
      const existing = markers.current.get(pin.id);
      if (existing) {
        // Moved in place: a chosen card stays chosen across the minute's refresh.
        existing.setLngLat([pin.lng, pin.lat]);
        existing.getElement().replaceChildren(pinElement(pin, pin.id === selected));
        continue;
      }
      // MapLibre positions the outer element; the chip inside is ours to redraw.
      const outer = document.createElement("div");
      outer.style.cursor = "pointer";
      // A vehicle's name and age over a problem's dot at the same place (28 Dec 2026: the dot hid the name).
      outer.style.zIndex = isVehicle(pin) ? "2" : "1";
      outer.append(pinElement(pin, pin.id === selected));
      outer.addEventListener("click", (e) => {
        e.stopPropagation();
        selectRef.current(pin.id, false);
      });
      const marker = new lib.Marker({ element: outer }).setLngLat([pin.lng, pin.lat]).addTo(map);
      markers.current.set(pin.id, marker);
    }
    const source = map.getSource("hub-lines") as import("maplibre-gl").GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: shown.lines.filter((l) => l.coords.length > 1).map((l) => ({
        type: "Feature", properties: { kind: l.kind }, geometry: { type: "LineString", coordinates: l.coords },
      })),
    });
    const key = focus ? `focus:${focus.pins.map((p) => p.id).join(",")}:${focus.lines.map((l) => l.id).join(",")}` : "fleet";
    if (fittedFor.current !== key) {
      const first = fittedFor.current === null;
      fittedFor.current = key;
      fit(map, shown, first ? 0 : 600);
    }
    // `selected` redraws the chips; the fit above runs once per thing shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, ready, selected, focus]);

  // A tap on a pin chooses it (its card shows in the sheet); a tap on the map lets it go.
  const selectRef = useRef<(id: string, fly: boolean) => void>(() => undefined);
  selectRef.current = (id: string, fly: boolean) => {
    setSelected(id);
    setSheet("peek");
    const map = mapRef.current;
    const marker = markers.current.get(id);
    if (map && marker && fly) map.flyTo({ center: marker.getLngLat(), zoom: Math.max(map.getZoom(), 13), duration: 600 });
  };

  // A new panel starts with nothing chosen over it.
  useEffect(() => {
    setSelected(null);
  }, [pathname]);

  // == Fresh positions while the page is in front ===================================================
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const stage = useMemo<Stage>(
    () => ({
      pins,
      focus: setFocus,
      select: (id) => selectRef.current(id, true),
      setSheet,
    }),
    [pins],
  );

  // == Over the map: show everything, and where am I ================================================
  const top = (
    <div className="flex flex-col items-end gap-2 self-end">
      <button
        type="button"
        onClick={() => {
          setSelected(null);
          if (mapRef.current) fit(mapRef.current, shown, 600);
        }}
        aria-label={labels.showAll}
        title={labels.showAll}
        className={roundButton}
      >
        <FrameIcon aria-hidden />
      </button>
      <button type="button" onClick={() => void locateRef.current?.trigger()} aria-label={labels.myLocation} title={labels.myLocation} className={roundButton}>
        <NavigateIcon aria-hidden />
      </button>
    </div>
  );

  // == A chosen vehicle or problem: its card, over the panel ========================================
  const card = chosen ? (
    <div className="fw-panel-in flex flex-col gap-3 pt-1" data-map-card>
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: toneColour(chosen.tone) }} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-lg font-bold leading-tight text-ink">{chosen.label}</h2>
          <p className="mt-0.5 break-words text-sm text-ink-muted">{chosen.detail}</p>
        </div>
        <button type="button" onClick={() => setSelected(null)} aria-label={labels.close} className="focus-ring -mr-2 -mt-1 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-sand-600 hover:bg-sand-100">
          <CloseIcon aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {chosen.href ? (
          <Link href={chosen.href} className={buttonVariants({ variant: "primary", fullWidth: true })}>
            {chosen.openLabel ?? labels.open} <ChevronRightIcon aria-hidden />
          </Link>
        ) : null}
        <a href={directionsTo(chosen)} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "secondary", fullWidth: true }), !chosen.href && "col-span-2")}>
          <NavigateIcon aria-hidden /> {labels.directions} <ArrowUpRightIcon aria-hidden />
        </a>
      </div>
    </div>
  ) : null;

  return (
    <StageContext.Provider value={stage}>
      <MapScreen
        className="map-hub"
        map={<div ref={holder} className="h-full w-full" />}
        top={top}
        size={sheet}
        onSize={setSheet}
        labels={{ grow: labels.grow, shrink: labels.shrink }}
        sheet={
          <>
            {card}
            {/* The panel stays mounted under a chosen card, so closing the card puts it back as it was. */}
            <div key={pathname} className={cn("fw-panel-in", card && "hidden")}>{children}</div>
          </>
        }
      />
    </StageContext.Provider>
  );
}

/** A panel's own view of the map: shown while the panel is, the fleet again once it goes. */
export function ShowOnMap({ pins, lines }: MapFocus) {
  const { focus } = useMapStage();
  const key = JSON.stringify([pins.map((p) => [p.id, p.lat, p.lng, p.tone]), lines.map((l) => [l.id, l.coords.length])]);
  useEffect(() => {
    focus({ pins, lines });
    return () => focus(null);
    // Keyed by what is drawn, so the minute's refresh with the same route does not refit the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, focus]);
  return null;
}

/** How far up a panel wants the sheet when it opens: the buttons let down, a list half up. */
export function SheetAt({ size }: { size: SheetSize }) {
  const { setSheet } = useMapStage();
  useEffect(() => {
    setSheet(size);
  }, [size, setSheet]);
  return null;
}
