import { t, type Lang } from "@/lib/i18n";

/** A test account pays with Paystack's test cards: said wherever it can pay, so that nobody types a real one. */
export function TestBanner({ locale }: { locale: Lang }) {
  return (
    <p role="status" className="rounded-xl bg-callout-warn-bg px-3.5 py-3 text-sm font-medium text-callout-warn-ink">
      {t("adminBilling.testBanner", locale)}{" "}
      <a className="underline" href="https://paystack.com/docs/payments/test-payments/" target="_blank" rel="noopener noreferrer">
        {t("adminBilling.testCards", locale)}
      </a>
    </p>
  );
}
