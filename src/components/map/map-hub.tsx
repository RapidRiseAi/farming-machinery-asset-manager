"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";

import { boundsOf } from "@/lib/map-data";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { segmentClass, segmentCountClass, segmentedBarClass } from "@/components/ui/segmented";
import { ArrowUpRightIcon, ChevronRightIcon, CloseIcon, PinIcon } from "@/components/ui/icons";
import { MapScreen, sheetCoverPx, type SheetSize } from "./map-screen";
import { HOME, MAP_STYLE, loadMapLibre } from "./map-style";

/**
 * The map, the way a phone's maps app reads (rebuilt 26 Dec 2026, laid out as one on 27 Dec, the
 * founder: "anything map related they'll try and go to the map"; "simplified, upgraded, better
 * looking and easier to use"). The map fills the screen; every vehicle is named on it where it was
 * last heard from (green while it reports, grey once it has gone quiet), trips as their planned
 * routes (dashed) and what was driven (solid), problems with a place (red, switchable). A tap on one
 * shows its card at the bottom (Open, Directions). The sheet under the map holds the person's own
 * driving card first, then the same things as lists in tabs: Driving now, Trips, Vehicles.
 *
 * The page asks the server again every minute while it is in front, so positions move without a
 * reload; what is chosen and how far the sheet is pulled up stay. Map text is built from text nodes:
 * names came from people's typing.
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
};
export type HubLine = { id: string; kind: "planned" | "driven"; coords: [number, number][] };
export type HubItem = {
  id: string;
  title: string;
  detail: string;
  badge?: { text: string; tone: "ok" | "warn" | "muted" };
  pinId?: string;
  href?: string;
};
export type HubGroup = { key: string; title: string; empty: string; items: HubItem[]; more?: { href: string; label: string } };
export type HubLabels = {
  problems: string;
  live: string;
  quiet: string;
  planned: string;
  driven: string;
  open: string;
  showOnMap: string;
  updated: string;
  directions: string;
  close: string;
  showAll: string;
  grow: string;
  shrink: string;
  lists: string;
};

const GREEN = "#00572C";
const GOLD = "#936505";
const RED = "#b3201f";
const GREY = "#716e64";
const REFRESH_MS = 60_000;

const toneColour = (tone: HubPin["tone"]) => (tone === "fault" ? RED : tone === "stop" ? GOLD : tone === "old" ? GREY : GREEN);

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
    "flex max-w-[11rem] items-center gap-1.5 rounded-full border-2 py-0.5 pl-1 pr-2.5 text-xs font-semibold text-white shadow-md transition-transform",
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
  return el;
}

/** Google Maps directions to a point, from wherever the phone is. */
const directionsTo = (pin: HubPin) => `https://www.google.com/maps/dir/?api=1&destination=${pin.lat.toFixed(6)},${pin.lng.toFixed(6)}`;

export function MapHub({
  pins, lines, groups, labels, focus = null, lead = null, top = null, sheetStart,
}: {
  pins: HubPin[];
  lines: HubLine[];
  groups: HubGroup[];
  labels: HubLabels;
  /** A pin to open on arrival (a trip or a drive opened from its own page). */
  focus?: string | null;
  /** First in the sheet: the person's own driving, or the trip or drive being looked at. */
  lead?: ReactNode;
  /** Floats over the top of the map before the filters (Plan a route, the page's name). */
  top?: ReactNode;
  /** How far up the sheet starts: half with something first in it, a peek otherwise. */
  sheetStart?: SheetSize;
}) {
  const router = useRouter();
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [problems, setProblems] = useState(true);
  // A trip or drive opened here centres on its vehicle; what it is stays first in the sheet.
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetSize>(sheetStart ?? (lead ? "half" : "peek"));
  const firstWithItems = groups.find((g) => g.items.length > 0)?.key ?? groups[0]?.key ?? "";
  const [tab, setTab] = useState(firstWithItems);
  const selectRef = useRef<(id: string, fly: boolean) => void>(() => undefined);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const shown = useMemo(() => pins.filter((p) => problems || p.tone !== "fault"), [pins, problems]);
  const chosen = selected ? (shown.find((p) => p.id === selected) ?? null) : null;

  // == The map, once ===============================================================================
  useEffect(() => {
    let cancelled = false;
    const placed = markers.current;
    void loadMapLibre().then((lib) => {
      if (cancelled || !holder.current) return;
      libRef.current = lib;
      const map = new lib.Map({ container: holder.current, style: MAP_STYLE, center: HOME, zoom: 4.5, attributionControl: false });
      map.addControl(new lib.AttributionControl({ compact: true }), "bottom-right");
      // Pinch to zoom on a phone, as in every maps app; buttons where there is a mouse.
      if (window.matchMedia("(min-width: 1024px)").matches) map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new lib.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }), "bottom-right");
      mapRef.current = map;
      map.on("click", () => setSelected(null));
      map.on("load", () => {
        map.addSource("hub-lines", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: "hub-planned", type: "line", source: "hub-lines", filter: ["==", ["get", "kind"], "planned"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": GOLD, "line-width": 4, "line-dasharray": [2, 1.5] },
        });
        map.addLayer({
          id: "hub-driven", type: "line", source: "hub-lines", filter: ["==", ["get", "kind"], "driven"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": GREEN, "line-width": 4 },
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
    };
  }, []);

  const fitAll = (map: MapLibreMap, duration: number) => {
    const box = boundsOf([...shown, ...lines.flatMap((l) => l.coords.map(([lng, lat]) => ({ lat, lng })))]);
    // Above the sheet as it stands, so nothing fitted sits under it.
    const cover = sheetCoverPx(holder.current?.closest("[data-map-screen]"), sheetRef.current);
    if (box) map.fitBounds(box, { padding: { top: 130, bottom: 40 + cover, left: 72, right: 72 }, maxZoom: 13, duration });
  };

  // == Pins and lines follow the data (the page refreshes every minute) =============================
  useEffect(() => {
    const lib = libRef.current;
    const map = mapRef.current;
    if (!lib || !map || !ready) return;
    const keep = new Set(shown.map((p) => p.id));
    for (const [id, marker] of markers.current) {
      if (!keep.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const pin of shown) {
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
      features: lines.filter((l) => l.coords.length > 1).map((l) => ({
        type: "Feature", properties: { kind: l.kind }, geometry: { type: "LineString", coordinates: l.coords },
      })),
    });
    // Fitted to everything once; after that the person's own panning stands.
    if (!fitted.current) {
      fitted.current = true;
      const target = focus ? shown.find((p) => p.id === focus) : undefined;
      if (target) map.easeTo({ center: [target.lng, target.lat], zoom: 13, duration: 0 });
      else fitAll(map, 0);
    }
    // `selected` redraws the chips; the fit above runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, lines, ready, focus, selected]);

  // A tap on a pin chooses it (its card shows in the peeking sheet); a tap on the map lets it go.
  selectRef.current = (id: string, fly: boolean) => {
    setSelected(id);
    setSheet("peek");
    const map = mapRef.current;
    const marker = markers.current.get(id);
    if (map && marker && fly) map.flyTo({ center: marker.getLngLat(), zoom: Math.max(map.getZoom(), 13), duration: 600 });
  };

  // == Fresh positions while the page is in front ===================================================
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const problemCount = pins.filter((p) => p.tone === "fault").length;
  const group = groups.find((g) => g.key === tab) ?? groups[0];

  const chip = "focus-ring inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border bg-surface/95 px-3.5 text-sm font-medium shadow-md backdrop-blur";

  const topBar = (
    <>
      {top}
      {problemCount > 0 || pins.length + lines.length > 0 ? (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {problemCount > 0 ? (
            <button
              type="button"
              aria-pressed={problems}
              onClick={() => setProblems((v) => !v)}
              className={cn(chip, problems ? "border-status-overdue/50 text-status-overdue" : "border-sand-200 text-ink-muted")}
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: problems ? RED : GREY }} />
              {labels.problems} <span className="tabular-nums">{problemCount}</span>
            </button>
          ) : null}
          {pins.length + lines.length > 0 ? (
            <button
              type="button"
              onClick={() => { setSelected(null); if (mapRef.current) fitAll(mapRef.current, 600); }}
              className={cn(chip, "border-sand-200 text-ink")}
            >
              {labels.showAll}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  // == The sheet ====================================================================================
  const card = chosen ? (
    <div className="flex flex-col gap-3 pt-1" data-map-card>
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: toneColour(chosen.tone) }} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-lg font-bold leading-tight text-ink">{chosen.label}</h2>
          <p className="mt-0.5 break-words text-sm text-ink-muted">{chosen.detail}</p>
        </div>
        <button type="button" onClick={() => setSelected(null)} aria-label={labels.close} className="focus-ring -mr-2 -mt-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-sand-600 hover:bg-sand-100">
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
          <PinIcon aria-hidden /> {labels.directions} <ArrowUpRightIcon aria-hidden />
        </a>
      </div>
    </div>
  ) : null;

  const lists = group ? (
    <section aria-label={labels.lists} className="flex flex-col gap-2">
      {groups.length > 1 ? (
        <div role="tablist" aria-label={labels.lists} className={segmentedBarClass()}>
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              role="tab"
              aria-selected={g.key === group.key}
              onClick={() => setTab(g.key)}
              className={segmentClass(g.key === group.key, "px-2")}
            >
              <span className="truncate">{g.title}</span>
              <span className={segmentCountClass(g.key === group.key)}>{g.items.length}</span>
            </button>
          ))}
        </div>
      ) : (
        <h2 className="text-base font-bold text-ink">{group.title}</h2>
      )}
      {group.items.length === 0 ? (
        <p className="px-1 py-2 text-sm text-ink-muted">{group.empty}</p>
      ) : (
        <ul role={groups.length > 1 ? "tabpanel" : undefined} className="flex flex-col divide-y divide-sand-100">
          {group.items.map((item) => {
            const pin = item.pinId ? shown.find((p) => p.id === item.pinId) : undefined;
            const body = (
              <>
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: pin ? toneColour(pin.tone) : GREY }} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold text-ink">{item.title}</span>
                    {item.badge ? (
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                        item.badge.tone === "ok" ? "bg-callout-ok-bg text-callout-ok-ink" : item.badge.tone === "warn" ? "bg-callout-warn-bg text-status-due" : "bg-surface-sunken text-ink-muted")}>
                        {item.badge.text}
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-sm text-ink-muted">{item.detail}</span>
                </span>
                <ChevronRightIcon aria-hidden className="shrink-0 text-sand-400" />
              </>
            );
            const row = "focus-ring flex min-h-[56px] w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-sand-50";
            return (
              <li key={item.id}>
                {pin ? (
                  <button type="button" onClick={() => selectRef.current(pin.id, true)} className={row} aria-label={`${labels.showOnMap}: ${item.title}`}>
                    {body}
                  </button>
                ) : item.href ? (
                  <Link href={item.href} className={row}>{body}</Link>
                ) : (
                  <div className={row}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {group.more ? (
        <Link href={group.more.href} className="focus-ring inline-flex min-h-11 items-center gap-1 self-start rounded-lg px-1 text-sm font-medium text-brand-ink">
          {group.more.label} <ChevronRightIcon aria-hidden />
        </Link>
      ) : null}
    </section>
  ) : null;

  const legend = (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-sand-100 pt-2 text-xs text-ink-muted">
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: GREEN }} />{labels.live}</span>
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: GREY }} />{labels.quiet}</span>
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0 w-4 border-t-2 border-dashed" style={{ borderColor: GOLD }} />{labels.planned}</span>
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0 w-4 border-t-2" style={{ borderColor: GREEN }} />{labels.driven}</span>
      <span className="ml-auto">{labels.updated}</span>
    </p>
  );

  return (
    <MapScreen
      map={<div ref={holder} className="h-full w-full" />}
      top={topBar}
      size={sheet}
      onSize={setSheet}
      labels={{ grow: labels.grow, shrink: labels.shrink }}
      sheet={
        <div className="flex flex-col gap-4">
          {card}
          {/* The person's own driving stays on top while nothing is chosen; a chosen card shows instead
              (on a laptop the lists stay under it, there is room). */}
          {lead ? <div className={cn(card && "hidden")}>{lead}</div> : null}
          {lists ? <div className={cn(card && "hidden lg:block")}>{lists}</div> : null}
          <div className={cn(card && "hidden lg:block")}>{legend}</div>
        </div>
      }
    />
  );
}
