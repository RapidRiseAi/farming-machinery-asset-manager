"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Every screen comes up as the next page of a phone app does (28 Dec 2026, open request 46: "the same feel" as the
 * map's page, "pop up pages or page transitions"). Keyed by the address, so a new screen animates in and a filter or
 * a tab (the same address) does not. The map's page keeps ONE key: its layout holds the map across its panels and
 * animates the panels itself (map-stage.tsx), so the map is never rebuilt between them. Nothing moves for a person
 * who asked for less motion (globals.css).
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const key = pathname === "/map" || pathname.startsWith("/map/") ? "/map" : pathname;
  return (
    <div key={key} className="fw-panel-in">
      {children}
    </div>
  );
}
