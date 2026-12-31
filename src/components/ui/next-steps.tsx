import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * The buttons that move one thing on (a quote, an order, a job), the main one first. On a phone that one has a row of its
 * own and the others share a row two by two, an odd one taking it; on a laptop they stand in one row at the end.
 */
export function NextSteps({ children, mainFirst = true, className }: { children: ReactNode; mainFirst?: boolean; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap gap-2 empty:hidden sm:items-center sm:justify-end max-sm:[&>*]:grow max-sm:[&>*]:basis-[calc(50%-0.25rem)] max-sm:[&>form>button]:w-full",
        mainFirst && "max-sm:[&>*:first-child]:basis-full",
        className,
      )}
    >
      {children}
    </div>
  );
}
