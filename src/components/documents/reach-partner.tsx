import { ContactButtons } from "@/components/contact-buttons";
import { t, type Lang } from "@/lib/i18n";

/**
 * "Questions?" at the foot of a page a customer opened by a link: the number written out, for somebody reading on a
 * laptop, and a button for every way the business can be reached (31 Dec 2026: it was one underlined number).
 */
export function ReachPartner({ phone, shop, about, locale }: {
  /** The number on their letterhead. */
  phone?: string | null;
  shop: { phone?: string | null; whatsapp?: string | null; email?: string | null } | null;
  /** What it is about, for the subject of an email and the first words of a chat. */
  about?: string;
  locale: Lang;
}) {
  if (!phone && !shop?.phone && !shop?.whatsapp && !shop?.email) return null;
  return (
    <div className="flex flex-col gap-3 sm:items-center">
      <p>{t("pubDoc.questions", locale)}{phone ? <> <span className="font-semibold tabular-nums text-ink">{phone}</span></> : null}</p>
      <ContactButtons phone={shop?.phone} whatsapp={shop?.whatsapp} email={shop?.email} subject={about} prefill={about} locale={locale} />
    </div>
  );
}
