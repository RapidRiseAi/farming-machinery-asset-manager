import { Disclosure } from "@/components/ui/disclosure";
import { t, type Lang } from "@/lib/i18n";

/**
 * Rapid Rise's bank details beside a bill owed to Rapid Rise, with the invoice number to use as the reference. The caller
 * words the reference: what happens once the money is in differs between a new business, a paused one and one that is
 * simply paying. Folded away: nearly everybody pays by card, and the way for the others is one line.
 */
export function EftDetails({ details, reference, locale }: { details: string; reference?: string; locale: Lang }) {
  return (
    <Disclosure variant="inline" summary={t("billing.eftFold", locale)}>
      <p className="whitespace-pre-line text-sm text-ink">{details}</p>
      {reference ? <p className="mt-2 text-sm text-ink-muted">{reference}</p> : null}
    </Disclosure>
  );
}
