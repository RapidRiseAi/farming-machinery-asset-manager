import { Children, Fragment, isValidElement, type ReactNode } from "react";
import Link from "next/link";
import type { Lang } from "@/lib/i18n";
import { cn } from "./cn";
import { ChevronLeftIcon } from "./icons";
import { PageInfoButton } from "./page-info-button";
import { InfoTip } from "./info-tip";
import { Card } from "./card";
import { Disclosure } from "./disclosure";
import { Table } from "./table";

/* ==========================================================================
 * PageContainer: one width convention instead of seven
 * ==========================================================================
 *
 * Pages used to pick their own wrapper: full-bleed, max-w-2xl, 3xl, 4xl, 5xl, 6xl, md,
 * all centred with mx-auto. So the title jumped sideways as people moved through the
 * sidebar (/settings started its h1 at x=475 on a laptop, /machines at x=288), and
 * related screens disagreed (/suppliers 3xl, /documents full width).
 *
 * Three sizes, all LEFT-aligned. Left, not centred, because the title's position should
 * be the one thing that does not move between screens; a centred narrow column is what
 * made it wander. On a phone all three are simply full width.
 *
 *   narrow   max-w-2xl  settings, account, a form-like screen, a single short record
 *   default  max-w-4xl  a detail page, the books (money, VAT, expenses, banking), reading
 *   wide     no cap     lists, tables, boards, calendars, dashboards
 *
 * It also owns the vertical rhythm: every direct child is 24px (gap-6) from the next,
 * so `PageHeader` is the same distance from the content on every screen. Do not add a
 * margin under the header or wrap the page in another `space-y-*`.
 *
 * == On a PC (1280px and up) =================================================
 * A narrow or default page used to stay one 672 or 896px column, the rest of a PC
 * screen empty, which read as "this was made for a phone" (founder, 5 November). From
 * `xl` such a page fills the width and each run of CARDS (Card, Disclosure) flows down two
 * balanced columns, so cards of different heights leave no holes. Everything else is the
 * page's own structure (a header, a row of stats, a heading, a grid, a form, a table) and
 * spans the whole width: splitting those made odd gaps (/sites, 5 November). A card
 * holding a table, a lone card, and anything marked `data-span="full"` span too;
 * `data-span="half"` joins the column flow. A page with its own layout opts out with
 * `flow="single"` (settings, which lays out its sections).
 */
type PageWidth = "narrow" | "default" | "wide";

const WIDTH: Record<PageWidth, string> = {
  narrow: "max-w-2xl",
  default: "max-w-4xl",
  wide: "",
};

/**
 * A run of cards on a PC: two balanced columns that the cards flow down (CSS columns), so
 * a short card sits under the one above it instead of beside a tall one with a hole under
 * it (the "weird spacing", 5 November). Below xl the wrapper is `display: contents` and
 * the cards stack exactly as they always did.
 */
const CARD_COLUMNS =
  "contents xl:-mb-6 xl:block xl:columns-2 xl:gap-6 xl:[&>*]:mb-6 xl:[&>*]:break-inside-avoid";

const HALF_TYPES: unknown[] = [Card, Disclosure];

/** Whether a child reads across the whole page rather than taking one column. */
function spansFull(child: ReactNode): boolean {
  if (!isValidElement(child)) return true;
  const props = child.props as Record<string, unknown>;
  if (props["data-span"] === "half") return false;
  if (props["data-span"] === "full" || !HALF_TYPES.includes(child.type)) return true;
  // A card that holds a table needs the width for its columns (/team was squeezed).
  return Children.toArray(props.children as ReactNode).some((c) => isValidElement(c) && c.type === Table);
}

/**
 * Group children into what reads across the page and runs of cards: a lone card stands as
 * it is (full width), two or more consecutive cards share the column flow. `half` marks
 * the cards. Returns indexes: a number for a child on its own, an array for a run.
 */
export function groupCards(half: boolean[]): (number | number[])[] {
  const out: (number | number[])[] = [];
  for (let i = 0; i < half.length; ) {
    if (!half[i]) { out.push(i++); continue; }
    let j = i;
    while (j < half.length && half[j]) j++;
    out.push(j - i === 1 ? i : Array.from({ length: j - i }, (_, k) => i + k));
    i = j;
  }
  return out;
}

export type PageContainerProps = {
  size?: PageWidth;
  /** "single" keeps one column on every screen, for a page that lays itself out. */
  flow?: "auto" | "single";
  className?: string;
  children: ReactNode;
};

export function PageContainer({ size = "default", flow = "auto", className, children }: PageContainerProps) {
  // min-w-0 so a wide child (a table in its own overflow-x wrapper, a money figure joined
  // with U+00A0) can never widen the page past a 360px phone.
  const base = "flex w-full min-w-0 flex-col gap-6";
  if (size === "wide" || flow === "single") return <div className={cn(base, WIDTH[size], className)}>{children}</div>;

  // Fragments are flattened so their children take columns of their own.
  const flat = Children.toArray(children).flatMap((c) =>
    isValidElement(c) && c.type === Fragment ? Children.toArray((c.props as { children?: ReactNode }).children) : [c],
  );
  const groups = groupCards(flat.map((ch) => !spansFull(ch)));
  return (
    <div className={cn(base, WIDTH[size], "xl:max-w-none", className)}>
      {groups.map((g) =>
        Array.isArray(g) ? (
          <div key={`cards-${g[0]}`} className={CARD_COLUMNS}>{g.map((i) => flat[i])}</div>
        ) : (
          flat[g]
        ),
      )}
    </div>
  );
}

/* ==========================================================================
 * BackLink
 * ========================================================================== */

export type BackTarget = {
  /** Usually the list root, or `backHref(sp.from, "/list")` to keep the list's filters. */
  href: string;
  /** Translated, e.g. the list it returns to. Name the place, not "Back". */
  label: string;
};

/**
 * Chevron plus the name of the place it returns to, at the 48px floor on phones. Detail
 * pages hand-rolled this three ways (a chevron in sand-500, plain underlined brand text,
 * no chevron), none of them tall enough for a thumb. 28 Dec 2026 (open request 46, "actual
 * buttons, not text buttons"): a button with an edge, not words on the page.
 */
export function BackLink({ href, label, className }: BackTarget & { className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "focus-ring inline-flex min-h-[48px] max-w-full items-center gap-1 self-start rounded-full border border-edge-mid bg-surface pl-2 pr-4 text-sm font-semibold text-ink shadow-xs hover:bg-surface-hover active:translate-y-px sm:min-h-[40px]",
        className,
      )}
    >
      <ChevronLeftIcon className="shrink-0 text-lg" />
      <span className="min-w-0 truncate">{label}</span>
    </Link>
  );
}

/**
 * The round Back beside a page's title (28 Dec 2026, open request 46): the same button the map's panels have, where a
 * phone app has it. Where it goes is its spoken name and its tooltip.
 */
export function BackButton({ href, label, className }: BackTarget & { className?: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={cn(
        "focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xl text-ink hover:bg-sand-200 active:translate-y-px",
        className,
      )}
    >
      <ChevronLeftIcon aria-hidden />
    </Link>
  );
}

/* ==========================================================================
 * PageHeader
 * ========================================================================== */

/** A short word with a hyphen in it stays in one piece: "Engine oil 15W-40" broke after "15W-" (28 Dec 2026). */
function keepHyphens(title: string): ReactNode {
  if (!title.includes("-")) return title;
  return title.split(/(\s+)/).map((word, i) =>
    word.includes("-") && word.length <= 14 ? <span key={i} className="whitespace-nowrap">{word}</span> : word,
  );
}

type InfoProps =
  | {
      /** Stem of the page's `pageInfo.<key>Title/What/Does/Note` strings. */
      infoKey: string;
      locale: Lang;
    }
  | { infoKey?: undefined; locale?: Lang };

export type PageHeaderProps = InfoProps & {
  /** The page's name. Always the page's one h1. */
  title: ReactNode;
  /** A small line above the title: a date, a kind, a parent (5 Dec 2026). Quiet, uppercase-free. */
  eyebrow?: ReactNode;
  /**
   * One sentence about the screen. Behind an ⓘ beside the title by default (3 Dec 2026: a phone
   * screen opens on what the person came to do, the explanation is one tap away). Pages with an
   * `infoKey` already have their own fuller explanation there, so their lead is not repeated.
   */
  lead?: ReactNode;
  /**
   * "text" keeps the lead visible under the title. Only for a lead that carries live facts the
   * person acts on: a count of decisions and their value, a shortage, whose books, a contact.
   */
  leadAs?: "info" | "text";
  /** A short fact on the line under the title: a date, a count, a farm name. */
  meta?: ReactNode;
  /** A status badge for the thing this page is about (a StatusBadge, a Badge). */
  badge?: ReactNode;
  /**
   * The page's own actions. At most ONE filled primary (the thing this screen exists to
   * start), plus secondaries or an ActionMenu for the rest. Right-aligned from `sm`; on a
   * phone two share a row; with more, the first takes a row and the rest pair up beneath it.
   */
  actions?: ReactNode;
  /**
   * The overflow menu for the thing this page is about (an ActionMenu, "More"). It sits
   * on the title row at its natural size, on a phone too, instead of stretching into a
   * full-width button the way a primary action does: a detail page whose real actions
   * live in its own status panel needs the menu within reach, not a slab under the title.
   */
  menu?: ReactNode;
  /** A back link above the title, for a detail page. */
  back?: BackTarget;
  /** Set when something else needs to point at the h1 (aria-labelledby). */
  titleId?: string;
  className?: string;
};

/**
 * The top of every screen, built once so it looks and behaves the same everywhere.
 *
 * About 80 pages hand-built this with 25 wrapper variants and 12 lead styles. On a 360px
 * phone the "What is this?" button shared a row with the h1 and either wrapped the title
 * one word per line ("Accidents & claims"), crushed the lead into half the width, or
 * dropped onto a row of its own between the title and the date.
 *
 * The layout that fixes it:
 *   1. optional back link;
 *   2. the h1, alone on its row at full width, wrapping within itself;
 *   3. one quiet line under it: badge, meta, then "What is this?" (icon and word). It
 *      never takes width from the title, and it never lands between the title and the
 *      date, because the date is on the same line;
 *   4. the lead, one style;
 *   5. actions: on the right from `sm`; on a phone the first full width, the rest in pairs.
 *
 * Server component. Put it first inside `PageContainer`, which sets the space below it.
 *
 *   <PageContainer size="wide">
 *     <PageHeader
 *       title={t("machines.title", locale)}
 *       lead={t(LEAD_KEY, locale)}
 *       infoKey="machines"
 *       locale={locale}
 *       actions={<NewMachine ... />}
 *     />
 *     ...
 *   </PageContainer>
 */
export function PageHeader({
  title,
  eyebrow,
  lead,
  leadAs = "info",
  meta,
  badge,
  actions,
  menu,
  back,
  titleId,
  className,
  infoKey,
  locale,
}: PageHeaderProps) {
  // One ⓘ beside the title (3 Dec 2026): the page's own explanation when it has one, else its
  // lead. Icon-only with a spoken label and the full tap area; it used to be an "ⓘ What is this?"
  // line plus a paragraph under every title, the first thing on every phone screen.
  const info =
    infoKey && locale ? (
      <PageInfoButton infoKey={infoKey} locale={locale} iconOnly />
    ) : lead && leadAs === "info" ? (
      <InfoTip>{lead}</InfoTip>
    ) : null;
  const metaRow = badge || meta;

  return (
    <header className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {eyebrow ? <p className="text-sm font-medium text-ink-subtle">{eyebrow}</p> : null}
          <div className="flex min-w-0 items-start gap-2">
            {back ? <BackButton href={back.href} label={back.label} className="-ml-1" /> : null}
            {/* The title's first line sits level with the round Back or the menu beside it, both
                taller than a line of text, hence the small step down. */}
            <div className={cn("min-w-0 flex-1", back ? "pt-1.5 sm:pt-1" : menu ? "pt-2 sm:pt-0" : undefined)}>
              {/* FleetWise Green, bold, a step larger from `sm`, with a short gold bar under it
                  (7 Dec 2026). The 3 December neutral-ink title lost itself among the cards
                  under it; the founder asked for titles that stand apart. The bar is the
                  website's gold accent, one per screen, and decoration only (aria-hidden).

                  The title runs on into its ⓘ like a word (28 Dec 2026, open request 48): the h1 is
                  inline, so when a long title wraps the ⓘ follows its last word instead of standing
                  at the far edge of the screen, and the bar belongs to the title alone, so a tall
                  menu beside it no longer pushes the bar down. The word joiner keeps the ⓘ from
                  landing on a line of its own. */}
              <div className="text-balance text-2xl font-bold tracking-tight sm:text-3xl">
                <h1 id={titleId} className="inline break-words text-heading">{typeof title === "string" ? keepHyphens(title) : title}</h1>
                {info ? <span className="ml-1.5 whitespace-nowrap">{"\u2060"}{info}</span> : null}
              </div>
              <span aria-hidden className="mt-2 block h-1 w-10 rounded-full bg-gold-500" />
            </div>
            {menu ? <div className="shrink-0">{menu}</div> : null}
          </div>

          {metaRow ? (
            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
              {badge}
              {meta ? <span className="min-w-0 break-words">{meta}</span> : null}
            </div>
          ) : null}

          {lead && leadAs === "text" ? <p className="mt-1 max-w-prose text-sm text-ink-muted">{lead}</p> : null}
        </div>

        {actions ? (
          // Phone: one action takes the width, two share a row, and with more the first (the page's
          // primary) takes a row of its own and the others pair up under it (7 and 28 Dec 2026). A
          // column of full-width slabs pushed the page's content below the fold on /fuel. A label
          // too long for half the row wraps the button onto a row of its own, never overflows.
          <div className="flex flex-wrap gap-2 sm:items-center sm:justify-end max-sm:[&>*:first-child:nth-last-child(n+3)]:basis-full max-sm:[&>*]:grow max-sm:[&>*]:basis-[calc(50%-0.25rem)] max-sm:[&>form>button]:w-full">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}
