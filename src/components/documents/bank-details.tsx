import { t, type Lang } from "@/lib/i18n";
import type { Branding } from "@/lib/branding";

/**
 * Where to pay an invoice, one thing to a line: each of these is typed into a bank's app on its own, and "Agri Trek ·
 * FNB · 62000000000 · 250655" left the customer to guess which number was the branch (29 Dec 2026). The same on the
 * customer's own page and inside FLEETWISE.
 */
export function BankDetails({ brand, reference, locale, className = "" }: {
  brand: Pick<Branding, "name" | "bank_name" | "bank_account_name" | "bank_account_number" | "bank_branch_code" | "bank_account_type">;
  /** The invoice's number, which finds the payment on their bank statement. */
  reference: string;
  locale: Lang;
  className?: string;
}) {
  const rows: [string, string | null | undefined][] = [
    ["pubDoc.accountName", brand.bank_account_name ?? brand.name],
    ["pubDoc.bank", brand.bank_name],
    ["pubDoc.accountNo", brand.bank_account_number],
    ["pubDoc.branchCode", brand.bank_branch_code],
    ["pubDoc.accountType", brand.bank_account_type],
    ["pubDoc.reference", reference],
  ];
  return (
    <dl className={`grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm ${className}`}>
      {rows.map(([key, value]) => value ? (
        <div key={key} className="contents">
          <dt className="text-ink-muted">{t(key, locale)}</dt>
          <dd className="break-words font-medium tabular-nums text-ink">{value}</dd>
        </div>
      ) : null)}
    </dl>
  );
}
