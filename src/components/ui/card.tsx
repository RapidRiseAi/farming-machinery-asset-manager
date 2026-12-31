import { Children, isValidElement, type ElementType, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";

/** A colour given as a class lost to the card's own white, so a warning looked like any other card (31 Dec 2026). */
const TONE = {
  plain: "border-sand-200 bg-surface",
  /** Something to take up: a price to agree to, a link to send. */
  brand: "border-brand-200 bg-brand-tint/40",
  info: "border-callout-info-edge bg-callout-info-bg",
  warn: "border-callout-warn-edge bg-callout-warn-bg",
  danger: "border-callout-danger-edge bg-callout-danger-bg",
} as const;

export type CardTone = keyof typeof TONE;

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Remove the default inner padding (e.g. for a Card that wraps a Table). */
  flush?: boolean;
  /** What the whole card is: a notice stands out by its ground and its edge. */
  tone?: CardTone;
};

/**
 * A surface panel: white, a hairline edge and a 16px radius. Premium overhaul (5 Dec 2026):
 * the edge does the separating and the shadow only whispers (--shadow-card), so a screen of
 * cards reads as one calm page rather than a stack of raised boxes.
 */
export function Card({ flush = false, tone = "plain", className, children, ...props }: CardProps) {
  return (
    <div
      data-card
      data-flush={flush ? "" : undefined}
      className={cn(
        "rounded-2xl border shadow-card",
        TONE[tone],
        !flush && "p-4 sm:p-5",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export type CardHeaderProps = HTMLAttributes<HTMLDivElement> & {
  /** Right-aligned actions (buttons, links). */
  action?: ReactNode;
};

/**
 * Header row for a Card: title area on the left, optional `action` on the right. When the
 * title would get less than 10rem the action wraps onto its own line under it (7 Dec 2026):
 * on a phone "Recent activity" was squeezed to one word a line beside two actions.
 */
export function CardHeader({ action, className, children, ...props }: CardHeaderProps) {
  // A title by itself stands level with its button; with a line of text under it, both start at the top.
  const lone = Children.toArray(children).length === 1;
  return (
    <div className={cn("mb-3 flex flex-wrap justify-between gap-x-3 gap-y-2", lone ? "items-center" : "items-start", className)} {...props}>
      <div className="flex-1" style={{ minWidth: `min(100%, ${titleRoom(children)}rem)` }}>{children}</div>
      {action ? <div className="max-w-full shrink-0">{action}</div> : null}
    </div>
  );
}

/**
 * How much room a title asks for before its action has to move under it. A short one ("Route", "Loads") needs less than
 * the 10rem: with a fixed 10rem two buttons dropped onto a line of their own beside a five-letter title (29 Dec 2026).
 */
function titleRoom(children: ReactNode): number {
  const only = Children.toArray(children);
  const words = only.length === 1 && isValidElement<{ children?: ReactNode }>(only[0]) ? only[0].props.children : null;
  return typeof words === "string" ? Math.min(10, 1 + words.length * 0.62) : 10;
}

export type CardTitleProps = HTMLAttributes<HTMLHeadingElement> & {
  as?: ElementType;
};

/**
 * Card title. Defaults to an `<h2>`; override level with `as`. Bold, a step larger once there
 * is room, with the green section marker in front (7 Dec 2026), so a card's title reads as its
 * heading and not as the first line of what is in it.
 */
export function CardTitle({ as: Tag = "h2", className, children, ...props }: CardTitleProps) {
  return (
    <Tag className={cn("section-mark text-base font-bold tracking-tight text-ink sm:text-lg", className)} {...props}>
      {children}
    </Tag>
  );
}
