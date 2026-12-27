import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/components/ui/cn";
import { ChevronLeftIcon } from "@/components/ui/icons";

/**
 * The pieces every panel of the map's page is made of (27 Dec 2026, open request 45: "use buttons
 * instead of text links ... pop up pages"), so each panel reads as the next screen of one app: a
 * round Back button and the panel's name at the top, big buttons for what to do, nothing written as
 * an underlined link. No "use client": the panels are Server Components and build these.
 */

/**
 * A panel's top: Back (a round button, where a phone app has it) and its name, with room on the right
 * for its one action or its status. The name is the page's title.
 */
export function SheetHeader({
  title,
  back,
  aside,
  sub,
  srOnlyOnPhone = false,
}: {
  title: ReactNode;
  back?: { href: string; label: string };
  aside?: ReactNode;
  sub?: ReactNode;
  /** The first panel: on a phone its buttons say what the screen is, so the name is only spoken. */
  srOnlyOnPhone?: boolean;
}) {
  return (
    <header className={cn("mb-3 flex items-center gap-2", srOnlyOnPhone && "max-lg:sr-only")}>
      {back ? (
        <Link
          href={back.href}
          aria-label={back.label}
          title={back.label}
          className="focus-ring -ml-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xl text-ink hover:bg-sand-200 active:translate-y-px"
        >
          <ChevronLeftIcon aria-hidden />
        </Link>
      ) : null}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-bold leading-tight tracking-tight text-ink">{title}</h1>
        {sub ? <p className="truncate text-sm text-ink-muted">{sub}</p> : null}
      </div>
      {aside ? <div className="flex shrink-0 items-center gap-2">{aside}</div> : null}
    </header>
  );
}

/**
 * A big button that opens a panel or a page: an icon in a soft square, its name and one short line
 * beside it, so four fit under Start driving in the let-down sheet. The same colours and edges as the
 * fuel and parts action tiles.
 */
export function HubTile({ href, icon, label, hint, className }: {
  href: string;
  icon: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "focus-ring flex min-h-[72px] w-full min-w-0 items-center gap-3 rounded-2xl border border-edge-soft bg-surface p-3 text-left text-ink shadow-xs transition-colors hover:border-brand-300 hover:bg-brand-tint/40 active:translate-y-px",
        className,
      )}
    >
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-tint text-xl text-brand-ink">{icon}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="break-words text-sm font-semibold leading-5">{label}</span>
        {hint ? <span className="break-words text-xs leading-4 text-ink-muted">{hint}</span> : null}
      </span>
    </Link>
  );
}

/** What the lines on the map mean, beside their distances: dashed as planned, solid as driven. */
export function RouteKey({ planned, driven }: { planned?: string | null; driven?: string | null }) {
  if (!planned && !driven) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">
      {planned ? (
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="h-0 w-5 border-t-[3px] border-dashed border-gold-600" />
          {planned}
        </span>
      ) : null}
      {driven ? (
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="h-0 w-5 border-t-[3px] border-brand-700" />
          {driven}
        </span>
      ) : null}
    </p>
  );
}

/** A day's name over the rows under it (History: today, yesterday, 6 Dec). */
export function DayHeading({ children }: { children: ReactNode }) {
  return <h2 className="px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-ink-muted first:pt-0">{children}</h2>;
}

/** A row that opens the next panel: a card-like button, never an underlined link. */
export const hubRowClass =
  "focus-ring flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-sand-200 bg-surface px-4 py-3 text-left shadow-xs transition-colors hover:border-brand-300 hover:bg-brand-tint/30 active:translate-y-px";
