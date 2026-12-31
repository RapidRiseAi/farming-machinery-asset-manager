import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { CheckIcon } from "@/components/ui/icons";
import { PeriodSelect } from "./period-select";
import { chipClass } from "@/components/ui/chip";

/**
 * Which stretch of time a books screen is showing, as one row of chips.
 *
 * `/money`, `/vat`, `/accounting` and `/cashflow` each drew this as a card titled "Which
 * period?" holding a row of buttons, the chosen one a FILLED green button. That put a
 * second primary on every one of those screens, competing with the action the screen
 * exists for, and spent a whole card on a choice that is made once a visit. These are
 * plain links (they work before hydration and with no JavaScript), and the chosen one is
 * marked with a tick and a tint, so it reads as "selected" rather than "press me".
 *
 * Server component. Each chip is 48px tall on a phone and steps down at `sm`.
 */
export type PeriodChip = {
  key: string;
  href: string;
  /** Text, so a long list can be a picker. */
  label: string;
  active: boolean;
};

export function PeriodChips({
  items,
  label,
  className,
}: {
  items: readonly PeriodChip[];
  /** Names the group for a screen reader, e.g. "Which period?". */
  label: string;
  className?: string;
}) {
  if (items.length > 5) {
    return (
      <PeriodSelect
        label={label}
        options={items.map((p) => ({ href: p.href, label: p.label }))}
        value={(items.find((p) => p.active) ?? items[0]).href}
      />
    );
  }
  return (
    <nav aria-label={label} className={cn("flex min-w-0 flex-wrap gap-2", className)}>
      {items.map((p) => (
        <Link
          key={p.key}
          href={p.href}
          scroll={false}
          aria-current={p.active ? "true" : undefined}
          className={chipClass(p.active)}
        >
          {p.active ? <CheckIcon className="shrink-0" /> : null}
          <span className="min-w-0">{p.label}</span>
        </Link>
      ))}
    </nav>
  );
}
