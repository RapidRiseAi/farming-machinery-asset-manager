import { t } from "@/lib/i18n";

export function TestBanner({ locale }: { locale: Parameters<typeof t>[1] }) {
  return (
    <div role="status" className="mb-4 rounded-md border border-gold-500 bg-gold-100 p-4 text-sm font-semibold text-sand-900">
      {t("adminBilling.testBanner", locale)}{" "}
      <a className="underline" href="https://paystack.com/docs/payments/test-payments/" target="_blank" rel="noopener noreferrer">
        {t("adminBilling.testCards", locale)}
      </a>
    </div>
  );
}
