"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { ChevronDownIcon, ChevronRightIcon, Icon, MoreIcon, type IconName } from "./icons";
import { Sheet } from "./dialog";
import { INSTALL_HREF, useStandalone } from "./use-standalone";

export type NavItemData = {
  href: string;
  label: string;
  /** What the phone's bottom bar calls it, when the full name does not fit a fifth of the screen. */
  short?: string;
  icon: IconName;
  /** Optional "needs you" count → a small pill on the item (e.g. the inbox). */
  badge?: number;
  /**
   * Other nav hrefs that live UNDER this one (computed on the server from the role's own
   * catalogue). On one of those, this item is not active: /documents must not light up
   * beside "Corrections" on /documents/corrections, nor /contractor beside "My clients".
   * Real detail pages (/machines/[id]) are not nav items, so they keep prefix matching.
   */
  excludes?: string[];
};

const under = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(href + "/");

/** The most specific nav item wins: active on its own subtree, minus its nav children. */
function isNavItemActive(pathname: string, item: Pick<NavItemData, "href" | "excludes">): boolean {
  if (!under(pathname, item.href)) return false;
  return !(item.excludes ?? []).some((x) => under(pathname, x));
}

/**
 * Small count pill shown on a nav item. Caps at 99+ in the sidebar and at 9+ on the
 * phone tab bar, where a three-digit number would not fit over a 20px icon.
 */
function Badge({
  count,
  className,
  cap = 99,
  tone = "green",
}: {
  count: number;
  className?: string;
  cap?: number;
  /** `quiet`: a neutral count in the light sidebar, where a row of green pills would shout. */
  tone?: "green" | "quiet";
}) {
  if (!count || count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-[1.05rem] items-center justify-center rounded-full text-2xs leading-none",
        tone === "quiet"
          ? "bg-ink/[0.07] px-1.5 py-0.5 font-semibold text-ink-muted"
          : "bg-brand-600 px-1 font-bold text-white",
        className,
      )}
    >
      {count > cap ? `${cap}+` : count}
    </span>
  );
}

/**
 * The active phone tab (5 Dec 2026): its icon sits in a soft green pill and its label turns to
 * full ink. A shape plus weight plus aria-current, never colour alone. It was a thin gold bar
 * on the bar's top edge, which was easy to miss and added a third colour to the bar.
 */
const TAB_PILL = "flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150";
const TAB_PILL_ON = "bg-brand-tint text-brand-ink";

function useIsActive(item: NavItemData) {
  const pathname = usePathname();
  return isNavItemActive(pathname, item);
}

/**
 * Active-aware nav link (reads `usePathname`). `variant` switches between the
 * desktop sidebar row and the mobile bottom-tab layout.
 */
/*
 * The menu does not fetch its screens ahead (18 Dec 2026). Next.js fetches every link it can see, and each is a
 * server render: opening "More" fetched all ~30 menu screens at once (the founder's phone, 09:00:21 to 09:00:26),
 * the desktop sidebar the same on every page, over the connection the person's own tap needs. A menu screen is
 * fetched when it is tapped. The bottom tabs (the five most-used screens) still fetch ahead.
 */
const MENU_PREFETCH = false;

export function NavLink({
  item,
  variant,
}: {
  item: NavItemData;
  variant: "sidebar" | "tab";
}) {
  const active = useIsActive(item);
  // Nobody needs "Install app" inside the installed app.
  const standalone = useStandalone();
  if (standalone && item.href === INSTALL_HREF) return null;

  if (variant === "tab") {
    return (
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          // `min-w-0`: a flex item's automatic minimum is its content, so without it a
          // long label refuses to truncate and widens the whole bar past the viewport.
          "focus-ring relative flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-2xs",
          active ? "font-semibold text-ink" : "font-medium text-ink-muted",
        )}
      >
        <span className={cn("relative", TAB_PILL, active && TAB_PILL_ON)}>
          <Icon name={item.icon} className="text-xl" />
          {item.badge ? <Badge count={item.badge} cap={9} className="absolute right-1.5 -top-1 ring-2 ring-surface" /> : null}
        </span>
        <span className="w-full truncate text-center tracking-tight">{item.short ?? item.label}</span>
      </Link>
    );
  }

  return (
    <Link
      href={item.href}
      // The whole menu at once is ~30 screens fetched ahead on every page (see MENU_PREFETCH).
      prefetch={MENU_PREFETCH}
      aria-current={active ? "page" : undefined}
      className={cn(
        "focus-ring relative flex min-h-[48px] items-center gap-3 rounded-lg px-2.5 sm:min-h-[38px] text-sm transition-colors",
        // The selected row (5 Dec 2026): a white key lifted off the light sidebar, full ink,
        // semibold, and its icon in the brand green, with aria-current. The rest stay quiet.
        active
          ? "bg-surface font-semibold text-nav-ink shadow-xs ring-1 ring-sand-200"
          : "font-medium text-nav-muted hover:bg-ink/[0.045] hover:text-nav-ink",
      )}
    >
      <Icon name={item.icon} className={cn("text-lg", active ? "text-nav-accent" : "text-nav-heading")} />
      <span className="truncate">{item.label}</span>
      {item.badge ? <Badge count={item.badge} tone="quiet" className="ml-auto" /> : null}
    </Link>
  );
}

/**
 * The 5th mobile bottom-tab: a "More" button that opens a bottom Sheet listing
 * the overflow nav items plus a sign-out slot. Highlights when the current
 * route is one of its items. The sign-out form is passed in from the server
 * layout so the server action stays server-side.
 */
export type NavGroup = { key: string; label: string; items: NavItemData[] };

export function MoreMenu({
  label,
  title,
  closeLabel,
  groups,
  signOutSlot,
  newLabel,
}: {
  label: string;
  title: string;
  closeLabel: string;
  /**
   * The same grouped shape the desktop sidebar renders. It used to take a flat
   * `items` array, which is how a books-tier partner ended up with 21
   * undifferentiated rows on a phone while their sidebar had three named
   * sections, the two shells describing the product differently.
   */
  groups: NavGroup[];
  signOutSlot: ReactNode;
  /** Screen-reader text for the dot on the collapsed button ("Something new inside"). */
  newLabel?: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const standalone = useStandalone();
  const shown = standalone
    ? groups
        .map((g) => ({ ...g, items: g.items.filter((i) => i.href !== INSTALL_HREF) }))
        .filter((g) => g.items.length > 0)
    : groups;
  const items = shown.flatMap((g) => g.items);
  const active = items.some((i) => isNavItemActive(pathname, i));
  // A dot, not a sum. Adding every overflow count together produced a permanent "77" on
  // every screen, a number that never goes down and so teaches people to ignore badges.
  // The counts themselves are inside, on the rows they belong to.
  const hasNew = items.some((i) => (i.badge ?? 0) > 0);

  // Close the sheet after a navigation.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "focus-ring relative flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-2xs",
          active || open ? "font-semibold text-ink" : "font-medium text-ink-muted",
        )}
      >
        <span className={cn("relative", TAB_PILL, (active || open) && TAB_PILL_ON)}>
          <MoreIcon className="text-xl" />
          {hasNew ? (
            <span className="absolute right-3 top-0.5 h-2.5 w-2.5 rounded-full bg-brand-600 ring-2 ring-surface">
              {newLabel ? <span className="sr-only">{newLabel}</span> : null}
            </span>
          ) : null}
        </span>
        <span className="w-full truncate text-center tracking-tight">{label}</span>
      </button>

      {/*
        `rememberKey`: the sheet mounts fresh on every open, so a person who scrolled
        past nine books screens to reach "Settings" was put back at the top the next
        time they opened it. Measured before the fix: scrollTop 943 -> 0, every open.
      */}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        closeLabel={closeLabel}
        rememberKey="nav-more"
      >
        {/* The list again, laid out better (28 Dec 2026, open request 47: the founder preferred the list to 46's tiles,
            "but i would like it upgraded"): each group a card of rows, an icon in a soft square, the name in full, the
            count where it belongs and an arrow; the screen you are on tinted and bolder, with aria-current. */}
        <nav className="flex flex-col gap-4">
          {shown.map((group) => (
            <div key={group.key} className="flex flex-col">
              <p className="sticky top-0 z-10 -mx-4 bg-surface px-5 pb-1.5 pt-2.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                {group.label}
              </p>
              <div className="overflow-hidden rounded-2xl border border-edge-soft bg-surface shadow-xs">
                {group.items.map((item, i) => {
                  const isActive = isNavItemActive(pathname, item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      prefetch={MENU_PREFETCH}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        // `focus-visible:ring-inset`: an outside ring is cut off by the card's rounded clip and by the
                        // sticky heading above it (founder, 28 Nov 2026).
                        "focus-ring flex min-h-[56px] items-center gap-3 px-3 text-base transition-colors focus-visible:ring-inset active:bg-sand-100",
                        i > 0 && "border-t border-edge-soft",
                        isActive ? "bg-brand-tint/50 font-semibold text-ink" : "font-medium text-ink hover:bg-surface-sunken",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-xl text-lg",
                          isActive ? "bg-brand-600 text-white" : "bg-brand-tint text-brand-ink",
                        )}
                      >
                        <Icon name={item.icon} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.badge ? <Badge count={item.badge} /> : null}
                      <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" />
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="h-px bg-edge-soft" />
          {signOutSlot}
        </nav>
      </Sheet>
    </>
  );
}

/** Which groups this device has opened or closed, by group key. */
const GROUPS_KEY = "fleetwise:nav-groups";

function readOpenGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(GROUPS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/**
 * The sidebar's groups, each a heading that opens and closes its rows.
 *
 * An owner's menu is 28 destinations. Listed flat it is a wall, and the first thing a new
 * owner sees. Each group now folds: the first two stand open on a new device, the rest show
 * their name and a chevron, one tap opens one, and the choice is remembered on this device.
 * The group holding the page you are on opens by itself, so the active row is never out of
 * sight when you arrive. A folded group with a count inside shows the count on its heading.
 * Nothing leaves the menu, and the command palette still reaches everything.
 */
export function NavGroups({
  groups,
  defaultOpen,
  labels,
}: {
  groups: NavGroup[];
  /** The groups open on a device that has not chosen yet. */
  defaultOpen: string[];
  /** "Show {group}" and "Hide {group}": the heading's name for assistive technology. */
  labels: { show: string; hide: string };
}) {
  const pathname = usePathname();
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const activeKey = groups.find((g) => g.items.some((i) => isNavItemActive(pathname, i)))?.key ?? null;

  // Read the device's choices after mounting: the server rendered the defaults, and a
  // mismatch between the two would be reported as a broken page.
  useEffect(() => {
    setChosen(readOpenGroups());
  }, []);

  // Arriving in a group that was folded opens it, and the choice is forgotten, so the
  // selected row is in view when the page loads.
  useEffect(() => {
    if (!activeKey) return;
    setChosen((c) => {
      if (c[activeKey] !== false) return c;
      const next = { ...c };
      delete next[activeKey];
      try {
        localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [activeKey]);

  const isOpen = (g: NavGroup) => chosen[g.key] ?? (g.key === activeKey || defaultOpen.includes(g.key));
  const toggle = (g: NavGroup) => {
    const next = { ...chosen, [g.key]: !isOpen(g) };
    setChosen(next);
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
    } catch {}
  };

  return (
    <>
      {groups.map((g) => {
        const open = isOpen(g);
        const inside = g.items.reduce((n, i) => n + (i.badge ?? 0), 0);
        return (
          <div key={g.key} className="space-y-1">
            {/*
              Sticky, and above the ScrollArea's top fade (`z-10` beats the fade's
              `z-auto` in the aside's stacking context). `-mx-3 px-6` bleeds it to the
              panel edges so rows pass BEHIND it rather than beside it.
            */}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`nav-group-${g.key}`}
              aria-label={(open ? labels.hide : labels.show).replace("{group}", g.label)}
              onClick={() => toggle(g)}
              className="focus-ring sticky top-0 z-10 -mx-3 flex min-h-[36px] w-[calc(100%+1.5rem)] items-center gap-2 bg-nav px-6 pb-1.5 pt-2.5 text-left text-xs font-semibold uppercase tracking-wider text-nav-heading transition-colors hover:text-nav-ink"
            >
              <span className="min-w-0 flex-1 truncate">{g.label}</span>
              {!open && inside > 0 ? <Badge count={inside} tone="quiet" /> : null}
              <ChevronDownIcon
                aria-hidden
                className={cn("shrink-0 text-base transition-transform duration-150", open ? "" : "-rotate-90")}
              />
            </button>
            <div id={`nav-group-${g.key}`} hidden={!open} className="space-y-1">
              {g.items.map((item) => (
                <NavLink key={item.href} item={item} variant="sidebar" />
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}
