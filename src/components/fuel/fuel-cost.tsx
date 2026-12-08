import { rands } from "@/lib/money";
import { t, type Lang } from "@/lib/i18n";

/**
 * A fuel draw's cost. When nobody typed one, the database priced it from the tank's
 * deliveries (20261208120000) and marks it `cost_estimated`: the amount is shown the same,
 * with "est." beside it and the reason on hover and for screen readers, so an owner can
 * tell a bowser estimate from a receipt.
 */
export function FuelCost({
  cents,
  estimated,
  locale,
}: {
  cents: number;
  estimated?: boolean | null;
  locale: Lang;
}) {
  if (!estimated) return <span className="tabular-nums">{rands(cents)}</span>;
  const hint = t("fuel.estimatedHint", locale);
  return (
    <span className="tabular-nums" title={hint}>
      {rands(cents)} <span className="text-ink-muted">{t("fuel.estimated", locale)}</span>
      <span className="sr-only">: {hint}</span>
    </span>
  );
}
