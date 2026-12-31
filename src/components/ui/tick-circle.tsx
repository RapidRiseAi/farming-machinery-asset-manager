import { cn } from "./cn";
import { CheckIcon } from "./icons";

/** The round tick of a task: empty, or filled once it is done. Inside a `group/tick` button it answers the mouse. */
export function TickCircle({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn("grid size-6 place-items-center rounded-full border-2 transition-colors", on ? "border-brand-600 bg-brand-600 text-white" : "border-sand-300 bg-surface text-transparent group-hover/tick:border-brand-600")}>
      <CheckIcon className="text-sm" />
    </span>
  );
}
