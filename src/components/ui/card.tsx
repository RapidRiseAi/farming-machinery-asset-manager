import type { ElementType, HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Remove the default inner padding (e.g. for a Card that wraps a Table). */
  flush?: boolean;
};

/**
 * A surface panel: white, a hairline edge and a 16px radius. Premium overhaul (5 Dec 2026):
 * the edge does the separating and the shadow only whispers (--shadow-card), so a screen of
 * cards reads as one calm page rather than a stack of raised boxes.
 */
export function Card({ flush = false, className, children, ...props }: CardProps) {
  return (
    <div
      data-card
      className={cn(
        "rounded-2xl border border-sand-200 bg-surface shadow-card",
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

/** Header row for a Card: title area on the left, optional `action` on the right. */
export function CardHeader({ action, className, children, ...props }: CardHeaderProps) {
  return (
    <div className={cn("mb-3 flex items-start justify-between gap-3", className)} {...props}>
      <div className="min-w-0">{children}</div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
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
