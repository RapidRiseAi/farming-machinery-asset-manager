import type { SVGProps } from "react";

/**
 * Hand-rolled inline SVG icons, no icon pack dependency (Scope §7, keep the
 * bundle lean). All icons share a 24x24 viewBox, use `currentColor`, and are a
 * consistent 1.75-weight line style. They are decorative by default
 * (`aria-hidden`); give an interactive parent an accessible label instead.
 */
export type IconProps = SVGProps<SVGSVGElement> & { title?: string };

function Svg({ title, children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

const DashboardIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="3" width="7" height="9" rx="1.5" />
    <rect x="14" y="3" width="7" height="5" rx="1.5" />
    <rect x="14" y="12" width="7" height="9" rx="1.5" />
    <rect x="3" y="16" width="7" height="5" rx="1.5" />
  </Svg>
);

export const MachinesIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="15.5" r="4.5" />
    <circle cx="7" cy="15.5" r="1" />
    <circle cx="18.5" cy="17.5" r="2.5" />
    <path d="M4.5 11V4.5h7l1.5 6h5.5a1.5 1.5 0 0 1 1.5 1.5v3" />
    <path d="M11.5 17H16M16.5 10.5V7" />
  </Svg>
);

export const JobCardsIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 4h8a2 2 0 0 1 2 2v13a1 1 0 0 1-1.5.87L12 18l-4.5 1.87A1 1 0 0 1 6 19V6a2 2 0 0 1 2-2Z" />
    <path d="M9 9h6M9 12.5h4" />
  </Svg>
);

export const FaultsIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5 2.5 20a1 1 0 0 0 .87 1.5h17.26A1 1 0 0 0 21.5 20L12 3.5Z" />
    <path d="M12 9.5v4.5M12 17.5h.01" />
  </Svg>
);

const ReportsIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 21V4a1 1 0 0 1 1-1h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z" />
    <path d="M14 3v4h4" />
    <path d="M9 13v4M12 11v6M15 15v2" />
  </Svg>
);

export const BellIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" />
    <path d="M10.5 20a1.8 1.8 0 0 0 3 0" />
  </Svg>
);

const TeamIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
    <path d="M16 5.2a3.2 3.2 0 0 1 0 6.1M17 14.2a5.5 5.5 0 0 1 3.5 5.8" />
  </Svg>
);

export const SettingsIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 7 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 2.6 15H2.5a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4 9.4a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 11 2.5a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 17 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 21.4 9v.09a2 2 0 0 1 0 4Z" />
  </Svg>
);

export const AdminIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3 4 6v5c0 4.5 3.2 7.8 8 9 4.8-1.2 8-4.5 8-9V6l-8-3Z" />
    <path d="M9.2 12l2 2 3.6-3.8" />
  </Svg>
);

const MenuIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
);

export const MoreIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </Svg>
);

/** Six dots: "drag me", on a dashboard widget's handle. */
export const GripIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="6" r="1.4" />
    <circle cx="15" cy="6" r="1.4" />
    <circle cx="9" cy="12" r="1.4" />
    <circle cx="15" cy="12" r="1.4" />
    <circle cx="9" cy="18" r="1.4" />
    <circle cx="15" cy="18" r="1.4" />
  </Svg>
);

/** A corner with two strokes: "drag to resize". */
export const ResizeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 10 10 20" />
    <path d="M20 16 16 20" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 6l-6 6 6 6" />
  </Svg>
);

export const ChevronDownIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 9l6 6 6-6" />
  </Svg>
);

export const ChevronUpIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 15l6-6 6 6" />
  </Svg>
);

export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const SearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.2-3.2" />
  </Svg>
);

/**
 * Filters: three sliders. Deliberately not the magnifier, which belongs to search, so a
 * search field and a Filters button side by side no longer carry the same glyph.
 */
export const FilterIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
    <circle cx="15" cy="6" r="2" />
    <circle cx="9" cy="12" r="2" />
    <circle cx="17" cy="18" r="2" />
  </Svg>
);

export const CheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12.5l4.5 4.5L19 7" />
  </Svg>
);

export const WarningIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5V13M12 16.5h.01" />
  </Svg>
);

export const InfoIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 7.75h.01" />
  </Svg>
);

export const SignOutIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 12H4M9 8l-4 4 4 4" />
    <path d="M12 4h6a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-6" />
  </Svg>
);

export const FuelIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 21V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15" />
    <path d="M3 21h12" />
    <path d="M7 9h4" />
    <path d="M14 8l3 2.2a2 2 0 0 1 .8 1.6V17a1.6 1.6 0 0 0 3.2 0v-6l-2.4-2.4" />
  </Svg>
);

/** Parts catalogue / service kit, a nut-and-bolt style cog. */
export const PartsIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" />
  </Svg>
);

/** Tyres: a tyre side-on, the rim inside and tread blocks round the outer edge. */
const TyreIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.64 5.64l1.76 1.76M16.6 16.6l1.76 1.76M18.36 5.64L16.6 7.4M7.4 16.6l-1.76 1.76" />
  </Svg>
);

export const InboxIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 13h4l1.5 3h7L17 13h4" />
    <path d="M5 5h14l2 8v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5L5 5Z" />
  </Svg>
);

/** Partners / contractors, a handshake. */
export const PartnersIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 5.5v9M21 5.5v9M3 6.8h4.2l3.2-1a4 4 0 0 1 3 .3l1.6.7H21" />
    <path d="M12.6 7.6 8.9 10a1.35 1.35 0 0 0 1.5 2.25l2.4-1.45 5 4.2a1.3 1.3 0 0 1-1.7 2" />
    <path d="M3 13.4h2.2l4.4 4a2.2 2.2 0 0 0 2.9.05M13 14.9l1.9 1.6a1.3 1.3 0 0 1-1.7 1.95l-.9-.75" />
  </Svg>
);

/** Work requests, a clipboard with a check (jobs sent to contractors). */
export const WorkIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="4" width="12" height="16" rx="2" />
    <path d="M9 4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1H9V4Z" />
    <path d="m9.5 13 1.7 1.7L14.5 11" />
  </Svg>
);

/** Quotes & invoices, a document with money lines on it. */
export const DocumentsIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
    <path d="M14 3v4h4" />
    <path d="M8 12h8" />
    <path d="M8 15.5h5" />
  </Svg>
);

/** AARTO fines, an infringement notice (a document with an exclamation). */
const FinesIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
    <path d="M14 3v4h4" />
    <path d="M11 10.5v3.5" />
    <path d="M11 17h.01" />
  </Svg>
);

export const PhoneIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 5a1 1 0 0 1 1-1h2.3a1 1 0 0 1 1 .76l.7 2.8a1 1 0 0 1-.3 1L7.3 10a12 12 0 0 0 5.7 5.7l1.4-1.4a1 1 0 0 1 1-.3l2.8.7a1 1 0 0 1 .76 1V18a1 1 0 0 1-1 1A15 15 0 0 1 4 6Z" />
  </Svg>
);

/** WhatsApp / chat bubble. */
export const ChatIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 12a8 8 0 1 1 3.5 6.6L4 20l1.4-3.5A8 8 0 0 1 4 12Z" />
    <path d="M9 10.5c0 2.5 2 4.5 4.5 4.5" />
  </Svg>
);

export const MailIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m4 7 8 5 8-5" />
  </Svg>
);

/** A link / connect chain. */
export const LinkIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 14.5 14.5 9.5" />
    <path d="M8 12.5 6.5 14a3 3 0 0 0 4.2 4.2l1.8-1.7" />
    <path d="M16 11.5 17.5 10a3 3 0 0 0-4.2-4.2l-1.8 1.7" />
  </Svg>
);

export const CopyIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
  </Svg>
);

/** Attach a file: a paperclip. */
export const PaperclipIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6L15 6.6" />
  </Svg>
);

/** Change something already set up: a pencil. */
export const EditIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />
    <path d="m13.5 6.5 4 4" />
  </Svg>
);

/** Vehicle checklist / inspection, a clipboard with a tick. */
export const ChecklistIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 4h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" />
    <path d="M8 5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2" />
    <path d="M8.5 12.5l2 2 3.5-4" />
  </Svg>
);

/** A small spinning loader used by buttons in their pending state. */
export const TrashIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16" />
    <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
    <path d="M6.5 7l.7 11.2A2 2 0 0 0 9.2 20h5.6a2 2 0 0 0 2-1.8L17.5 7" />
    <path d="M10 11v5M14 11v5" />
  </Svg>
);

/**
 * The fault form and the job card used emoji for these, 📷 🎤 ⏹ 📍 🔒 ☑, which render
 * differently on every Android skin, ignore `currentColor`, and read aloud as their
 * unicode name. Same line weight as the rest of the set, so they inherit tone and size.
 */
export const CameraIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.2l1.1-2h8.4l1.1 2h2.2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" />
    <circle cx="12" cy="13" r="3.4" />
  </Svg>
);

/** A photo that is already there, beside the camera that takes a new one. */
export const PictureIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <circle cx="8.6" cy="9.8" r="1.6" />
    <path d="m3.6 17.4 5-4.6a1.2 1.2 0 0 1 1.6 0l2.6 2.4 2.6-2.6a1.2 1.2 0 0 1 1.7 0l3.6 3.6" />
  </Svg>
);

export const MicIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
    <path d="M12 18v3M9 21h6" />
  </Svg>
);

export const StopIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
  </Svg>
);

/** Hands-free voice mode: talk, and hear the answer. */
export const HeadsetIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 16v-4a8 8 0 0 1 16 0v4" />
    <rect x="3" y="14" width="4" height="6" rx="1.5" />
    <rect x="17" y="14" width="4" height="6" rx="1.5" />
  </Svg>
);

export const PinIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 21s6.5-6.1 6.5-10.5a6.5 6.5 0 0 0-13 0C5.5 14.9 12 21 12 21z" />
    <circle cx="12" cy="10.5" r="2.4" />
  </Svg>
);

/** A route from A to B: two places joined by the road between them (the map's Plan a route). */
export const RouteIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="18" r="2.25" />
    <circle cx="18" cy="6" r="2.25" />
    <path d="M8.25 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.75" />
  </Svg>
);

/** Earlier drives: a clock turning back. */
export const HistoryIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3.5 4.5V8H7" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);

/** Directions in a navigation app: the arrow a maps app draws for "you, heading this way". */
export const NavigateIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 11 16-7-7 16-2-7-7-2z" />
  </Svg>
);

/** Fit everything on the map into view. */
export const FrameIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9" />
    <path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9" />
    <path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15" />
    <path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />
    <circle cx="12" cy="12" r="2.5" />
  </Svg>
);

export const LockIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
    <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
  </Svg>
);

export const DownloadIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5v11" />
    <path d="M7.5 10.5 12 15l4.5-4.5" />
    <path d="M4.5 17.5v1A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5v-1" />
  </Svg>
);

export const SquareIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4.5" y="4.5" width="15" height="15" rx="3" />
  </Svg>
);

export const Spinner = ({ className, ...props }: SVGProps<SVGSVGElement>) => (
  <svg
    viewBox="0 0 24 24"
    width="1em"
    height="1em"
    fill="none"
    className={className}
    aria-hidden
    {...props}
  >
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
    <path
      d="M21 12a9 9 0 0 0-9-9"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      className="origin-center animate-spin"
    />
  </svg>
);

/** String-keyed icon lookup, lets server components pass a serializable
 *  `name` across the client boundary (nav config) instead of a component. */
/* == Finance and account glyphs ==============================================
   Added because the nav had five rows sharing the `reports` glyph, four sharing
   `dashboard` and three each sharing `parts`, `documents` and `download`.
   Adjacent rows with one icon read as repeated entries, which is what "duplicate
   options in the side panel" turned out to be. The unused glyphs in this file
   (square, stop, trash, pin) are not semantic stand-ins for VAT or Cash flow, so
   the honest fix is more icons, not a reshuffle. */

const PercentIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 19 19 5" />
    <circle cx="7.5" cy="7.5" r="2.5" />
    <circle cx="16.5" cy="16.5" r="2.5" />
  </Svg>
);

const BankIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 10 12 4.5 21 10" />
    <path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8" />
    <path d="M3 21h18" />
  </Svg>
);

export const CashIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="6.5" width="19" height="11" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6 10.5v3M18 10.5v3" />
  </Svg>
);

export const TrendingIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 17.5 9 11.5l3.5 3.5L21 6.5" />
    <path d="M15.5 6.5H21V12" />
  </Svg>
);

export const ReceiptIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h12v18l-3-1.7-3 1.7-3-1.7L6 21V3Z" />
    <path d="M9.5 8.5h5M9.5 12.5h5" />
  </Svg>
);

export const CalendarIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6.5h16v14H4V6.5Z" />
    <path d="M4 11h16" />
    <path d="M8.5 3.5v4M15.5 3.5v4" />
  </Svg>
);

export const RepeatIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 12a8.5 8.5 0 0 1 14.2-6.3" />
    <path d="M18 2.5V6h-3.5" />
    <path d="M20.5 12a8.5 8.5 0 0 1-14.2 6.3" />
    <path d="M6 21.5V18h3.5" />
  </Svg>
);

const CartIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4h2l2.2 9.5a1.5 1.5 0 0 0 1.5 1.2h8.3a1.5 1.5 0 0 0 1.5-1.2L19.5 7H6" />
    <circle cx="9" cy="19" r="1.5" />
    <circle cx="17" cy="19" r="1.5" />
  </Svg>
);

const CorrectionIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 13v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h7" />
    <path d="M14.5 10.5 21 4l-2-2-6.5 6.5-.5 3 3-.5Z" />
  </Svg>
);

export const CardIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
    <path d="M2.5 10h19" />
    <path d="M6.5 14.5h4" />
  </Svg>
);

export const KeyIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="M10.8 12.2 20 3" />
    <path d="M16.5 6.5 19 9M14.5 8.5 17 11" />
  </Svg>
);

const CalculatorIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4.5" y="2.5" width="15" height="19" rx="2" />
    <rect x="7.5" y="5.5" width="9" height="3.5" rx="1" />
    <path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01" />
  </Svg>
);

export const SendIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 11.5 20.5 4l-7.5 16.5-2.2-6.8L4 11.5Z" />
    <path d="m10.8 13.7 4.4-4.4" />
  </Svg>
);

/** Less than before, beside a figure. */
export const ArrowDownIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" />
  </Svg>
);

/** Send, as chat assistants draw it: an arrow up in a round button (16 Dec 2026). */
export const ArrowUpIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
  </Svg>
);

/** One person: your own account. */
export const UserIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 19.5c1.2-3.3 3.9-5 7-5s5.8 1.7 7 5" />
  </Svg>
);

/** Play a voice note (filled, as a player's button). */
export const PlayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor" stroke="none" />
  </Svg>
);

/** Pause a voice note. */
export const PauseIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none" />
    <rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none" />
  </Svg>
);

/** Read aloud. */
export const SpeakerIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </Svg>
);

/** A side panel of chats, opened from a top bar. */
export const PanelIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
    <path d="M9.5 4.5v15" />
  </Svg>
);

/** Write something new: a new chat. */
export const ComposeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11 4.5H7a2.5 2.5 0 0 0-2.5 2.5v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-4" />
    <path d="m17.5 3.5 3 3L13 14l-3.5.5.5-3.5 7.5-7.5Z" />
  </Svg>
);

/** Talking back and forth: hands-free voice. */
export const WaveIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
  </Svg>
);

/** Done, both read: the double tick of a read message. */
export const DoubleCheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m2 12.5 4 4 8.5-9" />
    <path d="m10.5 15.5 1 1 8.5-9" />
  </Svg>
);

/** Came in: an arrow down into a tray. */
export const InTrayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5v10M7.5 9.5 12 14l4.5-4.5" />
    <path d="M4 14.5v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </Svg>
);

/** Went out: an arrow up out of a tray. */
export const OutTrayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 14V4M7.5 8.5 12 4l4.5 4.5" />
    <path d="M4 14.5v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </Svg>
);

/** Taken back: the step before this one. */
export const UndoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);

/** Look at it, or it was looked at. */
export const EyeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="2.75" />
  </Svg>
);

/** The state something is in. */
export const FlagIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 21V4.5" />
    <path d="M5 5c4.5-2.5 8.5 2 14 0v9.5c-5.5 2-9.5-2.5-14 0" />
  </Svg>
);

/** Not any more: cancelled, switched off, no longer used. */
export const BanIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m6 6 12 12" />
  </Svg>
);

/** A QR sticker. */
export const QrIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="6" height="6" rx="1" />
    <rect x="14.5" y="3.5" width="6" height="6" rx="1" />
    <rect x="3.5" y="14.5" width="6" height="6" rx="1" />
    <path d="M14.5 14.5h2.5v2.5M20.5 14.5v2M14.5 20.5h2M20.5 20.5v-.5" />
  </Svg>
);

/** Moved from one place to another. */
export const SwapIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 8h14M15 4.5 18.5 8 15 11.5" />
    <path d="M19.5 16h-14M9 12.5 5.5 16 9 19.5" />
  </Svg>
);

/** Measured: a dipstick ruler. */
/** A meter's dial: hours or kilometres written down. */
export const GaugeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.2 17.5a9 9 0 1 1 15.6 0" />
    <path d="m12 14 4-5" />
    <circle cx="12" cy="14.5" r="1.25" />
    <path d="M7.5 17.5h9" />
  </Svg>
);

export const RulerIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="8" y="2.5" width="8" height="19" rx="2" />
    <path d="M8 7h3M8 11h4M8 15h3M8 19h4" />
  </Svg>
);

/** A delivery: a box. */
export const BoxIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4v-9Z" />
    <path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9" />
  </Svg>
);

const iconByName = {
  dashboard: DashboardIcon,
  machines: MachinesIcon,
  jobcards: JobCardsIcon,
  faults: FaultsIcon,
  reports: ReportsIcon,
  fuel: FuelIcon,
  parts: PartsIcon,
  tyre: TyreIcon,
  partners: PartnersIcon,
  checklists: ChecklistIcon,
  work: WorkIcon,
  documents: DocumentsIcon,
  fines: FinesIcon,
  bell: BellIcon,
  team: TeamIcon,
  settings: SettingsIcon,
  admin: AdminIcon,
  menu: MenuIcon,
  more: MoreIcon,
  close: CloseIcon,
  plus: PlusIcon,
  camera: CameraIcon,
  mic: MicIcon,
  stop: StopIcon,
  pin: PinIcon,
  route: RouteIcon,
  lock: LockIcon,
  square: SquareIcon,
  download: DownloadIcon,
  search: SearchIcon,
  filter: FilterIcon,
  check: CheckIcon,
  warning: WarningIcon,
  info: InfoIcon,
  inbox: InboxIcon,
  chat: ChatIcon,
  signout: SignOutIcon,
  trash: TrashIcon,
  send: SendIcon,
  calculator: CalculatorIcon,
  percent: PercentIcon,
  bank: BankIcon,
  cash: CashIcon,
  trending: TrendingIcon,
  receipt: ReceiptIcon,
  repeat: RepeatIcon,
  calendar: CalendarIcon,
  cart: CartIcon,
  correction: CorrectionIcon,
  card: CardIcon,
  key: KeyIcon,
  intray: InTrayIcon,
  "chevron-right": ChevronRightIcon,
  "chevron-left": ChevronLeftIcon,
  "chevron-down": ChevronDownIcon,
  "chevron-up": ChevronUpIcon,
} as const;

export type IconName = keyof typeof iconByName;

/** Render an icon by its string name (used by the app-shell nav). */
export function Icon({ name, ...props }: { name: IconName } & IconProps) {
  const Cmp = iconByName[name];
  return <Cmp {...props} />;
}

// == Appearance (ThemeToggle) =================================================
// Same 24x24 box and 1.75 line weight as the rest of the set, so the three
// states of the toggle read as one control rather than three borrowed glyphs.

export const SunIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
);

export const MoonIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" />
  </Svg>
);

/** "Follow the device", a phone, because that is what most of them are on. */
export const DeviceIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
    <path d="M10.5 18.5h3" />
  </Svg>
);

/** Leaves for somewhere else (the website, an email): the website's outbound arrow. */
export const ArrowUpRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 17 17 7" />
    <path d="M8 7h9v9" />
  </Svg>
);

/** Goes on to the next step, as on the website's buttons. */
export const ArrowRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </Svg>
);

// == The menu's settings rows (8 Dec 2026) =====================================
// Every row in the account menu now leads with an icon, so the labels start on one line.
// Language, Appearance and Text size had none and sat a column further left than Account
// settings and Sign out.

/** Language: a globe. */
export const GlobeIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a13.5 13.5 0 0 1 0 18" />
    <path d="M12 3a13.5 13.5 0 0 0 0 18" />
  </Svg>
);

/** Appearance: a circle half light, half dark. */
export const ContrastIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
  </Svg>
);

/** Text size: a large A beside a small one. */
export const TextSizeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m3 19 5.5-14L14 19" />
    <path d="M5 14h7" />
    <path d="m14.5 19 3.25-8L21 19" />
    <path d="M15.6 16.3h4.3" />
  </Svg>
);
