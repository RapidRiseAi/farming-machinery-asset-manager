"use client";

import { useEffect, useRef } from "react";
import "maplibre-gl/dist/maplibre-gl.css";

import { boundsOf } from "@/lib/map-data";
import { HOME, lineColours, loadMapLibre, mapStyle, themeColour, useDark } from "./map-style";

/**
 * The map itself. MapLibre is large, so it loads only here, and only for people who open this
 * page. Everything put on the map came from a person's typing at some point, so popups are
 * built from text nodes, never from HTML.
 *
 * Two kinds of line: the route a trip was planned to take (dashed, gold) and the route it was
 * driven (solid, brand green). `route` is the driven one, kept for the pages that predate plans.
 */
export type MapMarker = {
  id: string;
  lat: number;
  lng: number;
  title: string;
  detail: string;
  kind: "vehicle" | "fault" | "stop";
  /** What a stop is called beside the map: A, B, C. Without it two ends of a route looked the same. */
  letter?: string;
};

export type MapLine = { id: string; kind: "planned" | "driven"; coords: [number, number][] };

function popupNode(marker: MapMarker): HTMLElement {
  const box = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = marker.title;
  const detail = document.createElement("div");
  detail.textContent = marker.detail;
  box.append(title, detail);
  return box;
}

function letterNode(letter: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow";
  el.style.background = colourOf("stop");
  el.textContent = letter;
  return el;
}

function colourOf(kind: MapMarker["kind"]): string {
  if (kind === "fault") return themeColour("status-overdue", "#b3201f");
  if (kind === "stop") return "#936505";
  // The brand's literal green: a pin's mark is white in both themes.
  return "#00572C";
}

// One empty list for every render, so a page that passes no lines does not redraw the map.
const NO_ROUTE: [number, number][] = [];
const NO_LINES: MapLine[] = [];

export function FleetMap({
  markers,
  route = NO_ROUTE,
  lines = NO_LINES,
  size = "page",
  twoFingers,
  ctrlScroll,
}: {
  markers: MapMarker[];
  route?: [number, number][];
  lines?: MapLine[];
  /** "card" for a map inside a card on another page. */
  size?: "page" | "card";
  /**
   * In a card, one finger (or the wheel) scrolls the page and two fingers (Ctrl and the wheel) move the map: a map
   * across a phone's whole width caught the finger of everybody scrolling past it (28 Dec 2026, open request 48).
   * These are the words that say so when somebody tries.
   */
  twoFingers?: string;
  ctrlScroll?: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const dark = useDark();

  useEffect(() => {
    let cleanup = () => {};
    let cancelled = false;
    const all: MapLine[] = [...lines, ...(route.length > 1 ? [{ id: "route", kind: "driven" as const, coords: route }] : [])];

    const ink = lineColours(dark);

    void Promise.all([loadMapLibre(), mapStyle(dark)]).then(([maplibre, style]) => {
      if (cancelled || !holder.current) return;
      const map = new maplibre.Map({
        container: holder.current, style, center: HOME, zoom: 4.5, attributionControl: { compact: true },
        cooperativeGestures: size === "card",
        locale: {
          ...(twoFingers ? { "CooperativeGesturesHandler.MobileHelpText": twoFingers } : {}),
          ...(ctrlScroll ? { "CooperativeGesturesHandler.WindowsHelpText": ctrlScroll } : {}),
        },
      });
      map.addControl(new maplibre.NavigationControl({ showCompass: false }));
      cleanup = () => map.remove();

      for (const m of markers) {
        new maplibre.Marker(m.letter ? { element: letterNode(m.letter) } : { color: colourOf(m.kind) })
          .setLngLat([m.lng, m.lat])
          .setPopup(new maplibre.Popup({ offset: 24 }).setDOMContent(popupNode(m)))
          .addTo(map);
      }

      map.on("load", () => {
        for (const line of all.filter((l) => l.coords.length > 1)) {
          map.addSource(`line-${line.id}`, {
            type: "geojson",
            data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.coords } },
          });
          map.addLayer({
            id: `line-${line.id}`,
            type: "line",
            source: `line-${line.id}`,
            layout: { "line-cap": "round", "line-join": "round" },
            paint:
              line.kind === "planned"
                ? { "line-color": ink.planned, "line-width": 4, "line-dasharray": [2, 1.5] }
                : { "line-color": ink.driven, "line-width": 4 },
          });
        }
        const box = boundsOf([...markers, ...all.flatMap((l) => l.coords.map(([lng, lat]) => ({ lat, lng })))]);
        if (box) map.fitBounds(box, { padding: 60, maxZoom: 14, duration: 0 });
      });
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [markers, route, lines, size, twoFingers, ctrlScroll, dark]);

  return (
    <div
      ref={holder}
      className={`${size === "card" ? "h-[40vh] min-h-[260px]" : "h-[60vh] min-h-[320px]"} w-full overflow-hidden rounded-xl border border-sand-200`}
    />
  );
}
