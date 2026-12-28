"use client";

import { ChevronRightIcon } from "@/components/ui/icons";
import { hubRowClass } from "./hub-ui";
import { isVehicle, toneColour, useMapStage, type HubPin } from "./map-stage";

/**
 * Vehicles now (27 Dec 2026, open request 45: "see current locations"): every vehicle the map holds,
 * the ones reporting now first, then where the rest were last heard from. A tap flies the map to it
 * and shows its card (Open, Directions). Read from the map itself, so the list and the pins can never
 * disagree and the panel asks the server for nothing more.
 */
export function VehicleList({ labels }: { labels: { reporting: string; lastKnown: string; none: string; showOnMap: string } }) {
  const { pins, select } = useMapStage();
  const vehicles = pins.filter(isVehicle);
  if (vehicles.length === 0) return <p className="rounded-2xl bg-surface-sunken p-4 text-sm text-ink-muted">{labels.none}</p>;
  const now = vehicles.filter((p) => p.tone !== "old");
  const before = vehicles.filter((p) => p.tone === "old");
  const rows = (list: HubPin[]) => (
    <ul className="flex flex-col gap-2">
      {list.map((pin) => (
        <li key={pin.id}>
          <button type="button" onClick={() => select(pin.id)} className={hubRowClass} aria-label={`${labels.showOnMap}: ${pin.label}`}>
            <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: toneColour(pin.tone) }} />
            <span className="min-w-0 flex-1">
              <span className="block break-words font-semibold leading-snug text-ink">{pin.label}</span>
              <span className="mt-0.5 line-clamp-2 text-sm text-ink-muted">{pin.detail}</span>
            </span>
            <ChevronRightIcon aria-hidden className="shrink-0 text-sand-400" />
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-2">
      {now.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">{labels.reporting}</h2>
          {rows(now)}
        </section>
      ) : null}
      {before.length > 0 ? (
        <section className="flex flex-col gap-2 pt-2">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">{labels.lastKnown}</h2>
          {rows(before)}
        </section>
      ) : null}
    </div>
  );
}

/** How many vehicles the map shows: the line under the Vehicles now button. */
export function VehicleCount({ labels }: { labels: { live: string; seen: string; none: string } }) {
  const { pins } = useMapStage();
  const vehicles = pins.filter(isVehicle);
  const live = vehicles.filter((p) => p.tone === "live" || p.tone === "seen").length;
  const text = vehicles.length === 0
    ? labels.none
    : live > 0
      ? labels.live.replace("{n}", String(live))
      : labels.seen.replace("{n}", String(vehicles.length));
  return <>{text}</>;
}
