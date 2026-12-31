/**
 * Empty states, server-compatible. Empty means different things on different screens,
 * so pick by the reason:
 *
 *   <AllClear title=... />                      nothing outstanding: the good outcome
 *   <GetStarted title=... action=... />         the farm has not set this up yet
 *   <NoMatches title=... clearHref=... clearLabel=... />   a filter hid everything
 *   <FilteredEmpty filtered={f.active} ...>{first-run or all-clear}</FilteredEmpty>
 *   <EmptyState title=... />                    generic fallback
 *
 * `NoMatches` props: `title`, `hint?`, `action?`, `clearHref?` + `clearLabel?` (a
 * secondary "Clear filters" link, from `filterState()` in `./filter-state`).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "./button";
import { cn } from "./cn";
import { CheckIcon, SearchIcon } from "./icons";

/**
 * Inside a Card the card is already the box (7 Dec 2026): a second bordered box inside it
 * read as a mistake on a phone (the inbox showed two nested frames around "All clear").
 */
const IN_CARD_FRAME = "[[data-card]_&]:border-0 [[data-card]_&]:bg-transparent [[data-card]_&]:shadow-none";
const IN_CARD = `${IN_CARD_FRAME} [[data-card]_&]:px-2 [[data-card]_&]:py-6`;

export type EmptyStateProps = {
  icon?: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  /** Primary action (e.g. a Button or a link styled with `buttonVariants`). */
  action?: ReactNode;
  className?: string;
};

/**
 * Generic placeholder. Prefer one of the three below, empty means different things
 * on different screens and they need opposite treatments (audit, Phase 1 item 4).
 */
export function EmptyState({ icon, title, hint, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        // A calm card, not a dashed outline (5 Dec 2026): dashes read as unfinished.
        "flex flex-col items-center justify-center rounded-2xl border border-sand-200 bg-surface px-6 py-10 text-center",
        IN_CARD,
        className,
      )}
    >
      {icon ? (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-tint text-2xl text-brand-ink">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-semibold text-sand-900">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-sm text-sand-500">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/**
 * Empty is the GOOD outcome: no faults, nothing in the inbox, the bench is clear.
 * This should feel like a result, not a gap, green, calm, and it does not nag you to
 * create something.
 */
export function AllClear({
  title,
  hint,
  icon,
  action,
  className,
}: {
  title: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // "All clear" as a white card with one green tick (5 Dec 2026), not a green block.
        "flex flex-col items-center justify-center rounded-2xl border border-sand-200 bg-surface px-6 py-9 text-center",
        IN_CARD,
        className,
      )}
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-sand-100 text-2xl text-ink-muted">
        {icon ?? <CheckIcon />}
      </div>
      <p className="text-base font-semibold text-ink">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-sm text-ink-muted">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/**
 * Empty because the farm hasn't set this up yet. Encouraging, with a single obvious
 * next step and, where it helps, a ghost preview of what the filled screen looks
 * like, so the value is visible before any work is done.
 */
export function GetStarted({
  title,
  hint,
  icon,
  action,
  secondaryAction,
  preview,
  previewTitle,
  className,
}: {
  title: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  /** Faded, non-interactive sample of the populated state. */
  preview?: ReactNode;
  /** What the sample is. Said above it, in ink that can be read: only the sample itself is faded. */
  previewTitle?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border border-sand-200 bg-surface shadow-card",
        IN_CARD_FRAME,
        className,
      )}
    >
      <div className="flex flex-col items-center px-6 py-8 text-center">
        {icon ? (
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-tint text-2xl text-brand-ink">
            {icon}
          </div>
        ) : null}
        <p className="text-lg font-semibold tracking-tight text-ink">{title}</p>
        {hint ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-sand-600">{hint}</p> : null}
        {action || secondaryAction ? (
          <div className="mt-5 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-center">
            {action}
            {secondaryAction}
          </div>
        ) : null}
      </div>
      {preview ? (
        <div className="border-t border-sand-100 bg-sand-50/70 px-4 py-4">
          {previewTitle ? <p className="mb-2 text-sm font-medium text-sand-700">{previewTitle}</p> : null}
          <div className="pointer-events-none select-none opacity-45 [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden>
            {preview}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Empty because a filter or a search hid everything. The fix is to clear the filter,
 * NOT to add a machine, the old shared empty state offered "Add machine" here, which
 * sent people to create a duplicate of something they already had.
 */
export type NoMatchesProps = {
  title: ReactNode;
  hint?: ReactNode;
  /** Should clear the filter, that is the actual fix. Wins over `clearHref`. */
  action?: ReactNode;
  /** Where "Clear filters" goes (`filterState().clearHref`). Renders a secondary link. */
  clearHref?: string;
  /** Label for that link, e.g. `t("empty.clearFilters", locale)`. */
  clearLabel?: ReactNode;
  className?: string;
};

export function NoMatches({ title, hint, action, clearHref, clearLabel, className }: NoMatchesProps) {
  const act =
    action ??
    (clearHref && clearLabel ? (
      <Link href={clearHref} className={buttonVariants({ variant: "secondary" })}>
        {clearLabel}
      </Link>
    ) : null);
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-sand-300 bg-sand-50/60 px-6 py-9 text-center",
        className,
      )}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-sand-100 text-xl text-sand-500">
        <SearchIcon />
      </div>
      <p className="text-base font-semibold text-sand-900">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-sm text-sand-500">{hint}</p> : null}
      {act ? <div className="mt-4">{act}</div> : null}
    </div>
  );
}

/**
 * The empty list, told apart by WHY it is empty. When `filtered` is true (a filter or a
 * search is hiding every row) it renders `NoMatches` with a way back; otherwise it
 * renders `children`, the page's own first-run `GetStarted` or `AllClear`.
 *
 * Before this, three of the four filtered lists showed "nothing here yet" or "All
 * clear" under an active filter, which tells an owner nothing is outstanding when the
 * filter is what hid it.
 *
 *   const f = filterState("/documents", qs, groups);
 *   <FilteredEmpty filtered={f.active} clearHref={f.clearHref}
 *     title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)}
 *     clearLabel={t("empty.clearFilters", locale)}>
 *     <AllClear title={t(ALL_CLEAR_KEY, locale)} />
 *   </FilteredEmpty>
 */
export function FilteredEmpty({
  filtered,
  children,
  ...noMatches
}: NoMatchesProps & { filtered: boolean; children: ReactNode }) {
  return filtered ? <NoMatches {...noMatches} /> : <>{children}</>;
}
