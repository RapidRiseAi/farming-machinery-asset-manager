"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MapLibreMap, Marker, Popup } from "maplibre-gl";

import { boundsOf } from "@/lib/map-data";
import { cn } from "@/components/ui/cn";
import { ChevronRightIcon } from "@/components/ui/icons";
import { HOME, MAP_STYLE, loadMapLibre } from "./map-style";

/**
 * The map, the way a fleet app's live map reads (rebuilt 26 Dec 2026, the founder: "anything map
 * related they'll try and go to the map"): every vehicle where it was last heard from, named on the
 * map (green while it is reporting, grey once it has gone quiet), today's trips as their planned
 * routes (dashed) and what was driven (solid), problems with a place (red, switchable). Under the
 * map, the same things as lists: a tap on one flies the map to it and opens its card.
 *
 * The page asks the server again every minute while it is in front, so positions move without a
 * reload. Map text is built from text nodes: names came from people's typing.
 */
export type HubPin = {
  id: string;
  lat: number;
  lng: number;
  label: string;
  detail: string;
  tone: "live" | "seen" | "old" | "fault" | "stop";
  href?: string;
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
export type HubGroup = { key: string; title: string; empty: string; items: HubItem[] };
export type HubLabels = {
  problems: string;
  live: string;
  quiet: string;
  planned: string;
  driven: string;
  open: string;
  showOnMap: string;
  updated: string;
};

const GREEN = "#00572C";
const GOLD = "#936505";
const RED = "#b3201f";
const GREY = "#716e64";
const REFRESH_MS = 60_000;

function pinElement(pin: HubPin): HTMLElement {
  const el = document.createElement("div");
  if (pin.tone === "fault") {
    el.className = "size-4 rounded-full border-2 border-white shadow";
    el.style.background = RED;
    return el;
  }
  if (pin.tone === "stop") {
    el.className = "flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow";
    el.style.background = GOLD;
    el.textContent = pin.label.slice(0, 1);
    return el;
  }
  // A vehicle: a dot and its name, like a friend on a phone's map.
  el.className = "flex max-w-[11rem] items-center gap-1.5 rounded-full border-2 border-white py-0.5 pl-1 pr-2.5 text-xs font-semibold text-white shadow-md";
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

function popupNode(pin: HubPin, openLabel: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "text-sm";
  const title = document.createElement("strong");
  title.textContent = pin.label;
  const detail = document.createElement("div");
  detail.textContent = pin.detail;
  box.append(title, detail);
  if (pin.href) {
    const a = document.createElement("a");
    a.href = pin.href;
    a.textContent = openLabel;
    a.className = "mt-1 inline-block font-medium underline";
    box.append(a);
  }
  return box;
}

export function MapHub({
  pins, lines, groups, labels, focus = null,
}: {
  pins: HubPin[];
  lines: HubLine[];
  groups: HubGroup[];
  labels: HubLabels;
  /** A pin to open on arrival (a trip or a drive opened from its own page). */
  focus?: string | null;
}) {
  const router = useRouter();
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; popup: Popup }>());
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [problems, setProblems] = useState(true);
  const [selected, setSelected] = useState<string | null>(focus);

  // == The map, once ===============================================================================
  useEffect(() => {
    let cancelled = false;
    const placed = markers.current;
    void loadMapLibre().then((lib) => {
      if (cancelled || !holder.current) return;
      libRef.current = lib;
      const map = new lib.Map({ container: holder.current, style: MAP_STYLE, center: HOME, zoom: 4.5 });
      map.addControl(new lib.NavigationControl({ showCompass: false }));
      map.addControl(new lib.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }));
      mapRef.current = map;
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
      placed.forEach(({ marker }) => marker.remove());
      placed.clear();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // == Pins and lines follow the data (the page refreshes every minute) =============================
  useEffect(() => {
    const lib = libRef.current;
    const map = mapRef.current;
    if (!lib || !map || !ready) return;
    const shown = pins.filter((p) => problems || p.tone !== "fault");
    const keep = new Set(shown.map((p) => p.id));
    for (const [id, entry] of markers.current) {
      if (!keep.has(id)) {
        entry.marker.remove();
        markers.current.delete(id);
      }
    }
    for (const pin of shown) {
      const existing = markers.current.get(pin.id);
      if (existing) {
        // Moved in place: an open card stays open across the minute's refresh.
        existing.marker.setLngLat([pin.lng, pin.lat]);
        existing.marker.getElement().replaceChildren(pinElement(pin));
        existing.popup.setDOMContent(popupNode(pin, labels.open));
        continue;
      }
      // MapLibre positions the outer element; the chip inside is ours to redraw.
      const outer = document.createElement("div");
      outer.append(pinElement(pin));
      const popup = new lib.Popup({ offset: 18 }).setDOMContent(popupNode(pin, labels.open));
      const marker = new lib.Marker({ element: outer }).setLngLat([pin.lng, pin.lat]).setPopup(popup).addTo(map);
      markers.current.set(pin.id, { marker, popup });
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
      if (target) {
        map.easeTo({ center: [target.lng, target.lat], zoom: 13, duration: 0 });
        markers.current.get(target.id)?.marker.togglePopup();
      } else {
        const box = boundsOf([...shown, ...lines.flatMap((l) => l.coords.map(([lng, lat]) => ({ lat, lng })))]);
        if (box) map.fitBounds(box, { padding: 60, maxZoom: 13, duration: 0 });
      }
    }
  }, [pins, lines, problems, ready, focus, labels.open]);

  // == Fresh positions while the page is in front ===================================================
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const show = (pinId: string) => {
    const map = mapRef.current;
    const entry = markers.current.get(pinId);
    if (!map || !entry) return;
    setSelected(pinId);
    const at = entry.marker.getLngLat();
    map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 13), duration: 600 });
    if (!entry.popup.isOpen()) entry.marker.togglePopup();
    holder.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const hasProblems = pins.some((p) => p.tone === "fault");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div ref={holder} className="h-[55vh] min-h-[320px] w-full overflow-hidden rounded-2xl border border-sand-200 lg:h-[65vh]" />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-sand-600">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ background: GREEN }} />{labels.live}</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ background: GREY }} />{labels.quiet}</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0 w-5 border-t-2 border-dashed" style={{ borderColor: GOLD }} />{labels.planned}</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0 w-5 border-t-2" style={{ borderColor: GREEN }} />{labels.driven}</span>
          {hasProblems ? (
            <button
              type="button"
              aria-pressed={problems}
              onClick={() => setProblems((v) => !v)}
              className={cn("focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 font-medium",
                problems ? "border-status-overdue/40 bg-status-overdue/10 text-status-overdue" : "border-sand-200 text-sand-600")}
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: RED }} />{labels.problems}
            </button>
          ) : null}
          <span className="ml-auto">{labels.updated}</span>
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`hub-${g.key}`} className="flex flex-col gap-2">
          <h2 id={`hub-${g.key}`} className="section-mark text-lg font-bold tracking-tight text-ink">{g.title}</h2>
          {g.items.length === 0 ? (
            <p className="text-sm text-ink-muted">{g.empty}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-sand-100 overflow-hidden rounded-2xl border border-sand-200 bg-surface">
              {g.items.map((item) => (
                <li key={item.id} className={cn("flex items-center gap-2 px-3 py-2", selected && item.pinId === selected && "bg-brand-tint")}>
                  <button
                    type="button"
                    disabled={!item.pinId || !pins.some((p) => p.id === item.pinId && (problems || p.tone !== "fault"))}
                    onClick={() => item.pinId && show(item.pinId)}
                    className="focus-ring flex min-h-[48px] min-w-0 flex-1 flex-col items-start justify-center rounded-lg text-left disabled:cursor-default"
                    aria-label={item.pinId ? `${labels.showOnMap}: ${item.title}` : undefined}
                  >
                    <span className="flex w-full min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">{item.title}</span>
                      {item.badge ? (
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                          item.badge.tone === "ok" ? "bg-callout-ok-bg text-callout-ok-ink" : item.badge.tone === "warn" ? "bg-callout-warn-bg text-status-due" : "bg-surface-sunken text-ink-muted")}>
                          {item.badge.text}
                        </span>
                      ) : null}
                    </span>
                    <span className="block w-full truncate text-sm text-ink-muted">{item.detail}</span>
                  </button>
                  {item.href ? (
                    <Link href={item.href} className="focus-ring inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-brand-ink" aria-label={`${labels.open}: ${item.title}`}>
                      {labels.open} <ChevronRightIcon aria-hidden />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
