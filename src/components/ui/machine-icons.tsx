import type { ReactNode } from "react";
import type { IconProps } from "./icons";

/**
 * A small drawing of each kind of machine, for one that has no photo yet (29 Dec 2026, open request 48). Every one
 * showed the same tractor, so a pump, a truck and a quad were told apart by reading alone. All face right, share the
 * 24x24 box and the 1.75 line of icons.tsx, and are decoration: the machine's name stands beside them.
 */
const wheel = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} />;

const DRAWINGS: Record<string, ReactNode> = {
  tractor: (
    <>
      {wheel(7, 15.5, 4.5)}
      <circle cx="7" cy="15.5" r="1" />
      {wheel(18.5, 17.5, 2.5)}
      <path d="M4.5 11V4.5h7l1.5 6h5.5a1.5 1.5 0 0 1 1.5 1.5v3" />
      <path d="M11.5 17H16M16.5 10.5V7" />
    </>
  ),
  harvester: (
    <>
      {wheel(14, 16.5, 3.5)}
      {wheel(5, 17.5, 2.5)}
      <path d="M7.5 17.5h3M4 15V8h9v5M13 8.5V5h4.5l1 8.5h-1.5" />
      <path d="M8 8V4.5H3M20.5 12v8M20.5 16h-2.5M22.5 13.5v5" />
    </>
  ),
  bakkie: (
    <>
      {wheel(6.5, 16.5, 2)}
      {wheel(17.5, 16.5, 2)}
      <path d="M4.5 16.5h-2v-6h8V7h4l3 3.5h2.5a1.5 1.5 0 0 1 1.5 1.5v4.5h-2M8.5 16.5h7M10.5 10.5v3" />
    </>
  ),
  truck: (
    <>
      {wheel(6.5, 17, 2)}
      {wheel(17, 17, 2)}
      <path d="M4.5 17h-2V6h11v11M8.5 17H15M13.5 9.5H18l3.5 3.5v4H19" />
    </>
  ),
  truck_tractor: (
    <>
      {wheel(5.5, 17, 2)}
      {wheel(18, 17, 2)}
      <path d="M7.5 17H16M20 17h1.5v-4.5l-1.5-0.5-2-6h-7V17M2.5 13.5H11M11 11.5h8.5" />
    </>
  ),
  trailer: (
    <>
      {wheel(7, 17, 2)}
      {wheel(12.5, 17, 2)}
      <path d="M5 16.5H2.5v-8h15v8h-3M9 17h1.5M17.5 14.5H22M21 14.5v3" />
    </>
  ),
  implement: (
    <>
      <path d="M2.5 8h19M4 8V4.5M20 8V4.5M12 8V4" />
      <path d="M5 8v5.5a3.5 3.5 0 0 0 3.5 3.5M11 8v5.5a3.5 3.5 0 0 0 3.5 3.5M17 8v5.5a3.5 3.5 0 0 0 3.5 3.5" />
    </>
  ),
  pump_generator: (
    <>
      <rect x="3" y="8" width="18" height="9.5" rx="1.5" />
      <path d="M7 8V5.5h10V8M6 17.5v2M18 17.5v2M12.6 9.8l-2.3 3.2h3.4l-2.3 3.2" />
    </>
  ),
  compressor: (
    <>
      <rect x="3" y="11" width="18" height="6" rx="3" />
      <path d="M6.5 11V6.5h5V11M16.5 11V9.5M6.5 17v2.5M17.5 17v2.5M8 8.75h2" />
      <circle cx="16.5" cy="7.5" r="2" />
    </>
  ),
  atv_other: (
    <>
      {wheel(5.5, 16, 3)}
      {wheel(18.5, 16, 3)}
      <path d="M8.5 16h7M4 11.5c1.5-1 3.5-1 4.5 0h6l2.5-1c1.5 0 3 0.5 4 1.5M14.5 11.5 13 7h3" />
    </>
  ),
  motorcycle: (
    <>
      {wheel(5.5, 16, 3)}
      {wheel(18.5, 16, 3)}
      <path d="M5.5 16 9 11h5.5l1 5h-5L9 11M18.5 16 15.5 7.5H13M7 10h3.5" />
    </>
  ),
  car: (
    <>
      {wheel(7, 16.5, 2)}
      {wheel(17, 16.5, 2)}
      <path d="M5 16.5H2.5V13l2-1.5L7 7.5h7l3.5 4 3 0.7a1.3 1.3 0 0 1 1 1.3v3H19M9 16.5h6M4.5 11.5h13M11 7.5v4" />
    </>
  ),
  van: (
    <>
      {wheel(7, 16.5, 2)}
      {wheel(17, 16.5, 2)}
      <path d="M5 16.5H2.5V8A1.5 1.5 0 0 1 4 6.5h10.5l4.5 5 2.5.8v4.2H19M9 16.5h6M13 6.5v5h6M7.5 6.5v5H13" />
    </>
  ),
  bus: (
    <>
      {wheel(7, 17, 2)}
      {wheel(17, 17, 2)}
      <path d="M5 17H2.5V7A1.5 1.5 0 0 1 4 5.5h16A1.5 1.5 0 0 1 21.5 7v10H19M9 17h6M2.5 11.5h19M8 5.5v6M14 5.5v6" />
    </>
  ),
  game_viewer: (
    <>
      {wheel(6.5, 17, 2)}
      {wheel(17.5, 17, 2)}
      <path d="M4.5 17h-2v-5H15l2 1.5h3a1.5 1.5 0 0 1 1.5 1.5v2h-2M8.5 17h7M3.5 5h12M4.5 5v7M14 5v7M9.25 5v7" />
    </>
  ),
  forklift: (
    <>
      {wheel(5.5, 17.5, 2)}
      {wheel(12, 17.5, 2)}
      <path d="M3.5 16v-5.5H8l2.5 3.5h3v2M4.5 10.5V5H11l1.5 9M7.5 17.5H10M17 4v14h4.5" />
    </>
  ),
  earthmoving: (
    <>
      <rect x="2.5" y="16" width="11.5" height="4" rx="2" />
      <path d="M4 16v-3h2V8.5h4.5l1 4.5V16M10.5 11.5 15 5l5.5 4.5v4l-3.5 1.5-1-3 4.5-2.5" />
    </>
  ),
  boat: <path d="M2.5 14.5h19l-2.3 4a2 2 0 0 1-1.7 1H6.5a2 2 0 0 1-1.7-1zM7 14.5V9.5h6.5l3 5M10 9.5V6h4M9.5 12h3" />,
  workshop_tool: (
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z" />
  ),
  other_equipment: <path d="M12 3.5 20 8v8l-8 4.5L4 16V8zM4 8l8 4.5L20 8M12 12.5v8" />,
};
DRAWINGS.minibus = DRAWINGS.van;

/** The drawing for a machine's type; one we have no drawing for is a tractor. */
export function MachineTypeIcon({ type, title, ...props }: Omit<IconProps, "type"> & { type: string | null | undefined }) {
  return (
    <svg
      viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden={title ? undefined : true} role={title ? "img" : undefined} {...props}
    >
      {title ? <title>{title}</title> : null}
      {DRAWINGS[type ?? ""] ?? DRAWINGS.tractor}
    </svg>
  );
}

/** For the test: every machine type has a drawing of its own. */
export const DRAWN_MACHINE_TYPES = Object.keys(DRAWINGS);
