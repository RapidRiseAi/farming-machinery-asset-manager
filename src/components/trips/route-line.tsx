import { cn } from "@/components/ui/cn";

/**
 * Where a trip goes, read the way the route planner and every navigation app show it: A, a dotted
 * line, B (27 Dec 2026, one look for every place a trip's route is named: Trips, a trip, the
 * driver's card). Either end may be missing; with neither there is nothing to show.
 */
export function RouteLine({
  from,
  to,
  size = "md",
  labels,
  className,
}: {
  from: string | null;
  to: string | null;
  /** Said to a screen reader before each end ("From", "To"). */
  labels: { from: string; to: string };
  size?: "md" | "lg";
  className?: string;
}) {
  const ends = [from?.trim() || null, to?.trim() || null];
  if (!ends[0] && !ends[1]) return null;
  const dot = cn(
    "relative z-[1] flex shrink-0 items-center justify-center rounded-full bg-brand-600 font-bold text-white",
    size === "lg" ? "size-7 text-xs" : "size-5 text-[0.625rem]",
  );
  return (
    <ol className={cn("flex flex-col", size === "lg" ? "gap-2" : "gap-1", className)}>
      {ends.map((place, i) =>
        place ? (
          <li key={i} className="relative flex min-w-0 items-center gap-2.5">
            {i === 0 && ends[1] ? (
              <span
                aria-hidden
                className={cn(
                  "absolute border-l-2 border-dotted border-sand-300",
                  size === "lg" ? "left-[13px] top-7 h-[calc(100%-0.75rem)]" : "left-[9px] top-5 h-[calc(100%-0.75rem)]",
                )}
              />
            ) : null}
            <span aria-hidden className={dot}>{i === 0 ? "A" : "B"}</span>
            <span className={cn("min-w-0 break-words text-ink", size === "lg" ? "text-base font-semibold" : "text-sm")}>
              <span className="sr-only">{i === 0 ? labels.from : labels.to}: </span>
              {place}
            </span>
          </li>
        ) : null,
      )}
    </ol>
  );
}
