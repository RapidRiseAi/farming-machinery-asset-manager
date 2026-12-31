import Link from "next/link";
import type { ReactNode } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { SERVICE_LOOK, StatusBadge, look } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DownloadLink } from "@/components/ui/download-link";
import { DownloadIcon } from "@/components/ui/icons";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { menuItemClass } from "@/components/ui/menu-item";
import { NewestRows } from "@/components/ui/newest-rows";
import { INVOICE_LOOK, billingLook, invoiceDocuments, outstandingCents, paymentsFor, type InvoiceRow, type PaymentRow } from "@/lib/billing/view";
import { enumLabel, shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { downloadLabels } from "@/lib/interaction-labels";
import { rands } from "@/lib/money";

/** What a bill is for: its months for the plan, and a name for everything else. */
function billedFor(inv: InvoiceRow, locale: Lang): string {
  if (inv.kind === "ai_usage") return t("billing.aiUseInvoice", locale);
  if (inv.kind === "service") return t("billing.kindService", locale);
  if (inv.kind === "change" || inv.kind === "slots" || inv.kind === "proration") return t("billing.kindChange", locale);
  return t("books.range", locale).replace("{from}", shortDate(inv.period_start, locale)).replace("{to}", shortDate(inv.period_end, locale));
}

/**
 * Every bill, newest first: the day it came, what it was for, the amount and its papers (31 Dec 2026, open request 48).
 *
 * This was a table of seven columns that did not fit the half page it stood in on a laptop, and a second list for a
 * phone. A paid bill needs no badge, only the day it was paid; one that is not paid says so.
 */
export function InvoiceList({ invoices, payments, noAddress, today, action, locale }: {
  invoices: InvoiceRow[];
  payments: PaymentRow[];
  /** Every bill freezes the address it is made out to, so a blank one stays blank on that paper for ever. */
  noAddress: boolean;
  /** South African day: an unpaid bill whose day is past is late, and "Unpaid" in grey did not say so. */
  today: string;
  /** Rapid Rise's own page raises an invoice from here. */
  action?: ReactNode;
  locale: Lang;
}) {
  const labels = downloadLabels(locale);
  const row = (inv: InvoiceRow) => {
    const owed = outstandingCents(inv);
    const paidOn = paymentsFor(payments, inv.id)[0]?.paid_at ?? null;
    const late = inv.status === "open" && owed > 0 && !!inv.due_on && inv.due_on < today;
    const chip = late ? look(SERVICE_LOOK, "overdue") : billingLook(INVOICE_LOOK, inv.status);
    const docs = invoiceDocuments(inv.status);
    const file = (kind: "receipt" | "invoice") => `/api/billing/invoice/${inv.id}/${kind}.pdf`;
    const ai = inv.kind !== "ai_usage" && Number(inv.ai_usage_incl_cents) > 0
      ? t("billing.includesAi", locale).replace("{amount}", rands(Number(inv.ai_usage_incl_cents))) : null;
    const name = t("billing.invoiceActions", locale).replace("{ref}", inv.invoice_ref);
    return (
      <LinkRow
        key={inv.id}
        title={shortDate(inv.issued_on ?? inv.period_start, locale)}
        figure={rands(inv.total_incl_cents)}
        sub={[inv.invoice_ref, billedFor(inv, locale), ai].filter(Boolean).join(" · ")}
        badges={inv.status === "paid" ? undefined : <StatusBadge label={late ? t("ui.statusOverdue", locale) : enumLabel("billingInvoiceStatus", inv.status, locale)} tone={chip.tone} shape={chip.shape} />}
        meta={
          owed > 0 && owed < inv.total_incl_cents ? t("billing.stillOwed", locale).replace("{amount}", rands(owed))
            : inv.status === "paid" && paidOn ? t("billing.receiptOn", locale).replace("{date}", shortDate(paidOn, locale))
              : undefined
        }
        aside={
          docs.receipt ? (
            <ActionMenu title={inv.invoice_ref} label={name} closeLabel={t("ui.close", locale)}>
              <DownloadLink href={file("receipt")} labels={labels} className={menuItemClass()}><DownloadIcon aria-hidden />{t("billing.downloadReceiptFull", locale)}</DownloadLink>
              <DownloadLink href={file("invoice")} labels={labels} className={menuItemClass()}><DownloadIcon aria-hidden />{t("billing.downloadInvoice", locale)}</DownloadLink>
            </ActionMenu>
          ) : docs.invoice ? (
            <DownloadLink href={file("invoice")} labels={labels} className={buttonVariants({ variant: "icon", className: "text-brand-ink" })}>
              <DownloadIcon aria-hidden /><span className="sr-only">{name}</span>
            </DownloadLink>
          ) : null
        }
      />
    );
  };

  return (
    <Card id="invoices" className="scroll-mt-20">
      <CardHeader action={action}><CardTitle>{t("billing.historyTitle", locale)}</CardTitle></CardHeader>
      {noAddress ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-callout-warn-bg px-3.5 py-3">
          <p className="min-w-0 flex-1 basis-52 text-sm text-sand-900">{t("billing.detailsMissing", locale)}</p>
          <Link href="/settings?tab=business#set-billing" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("billing.detailsCta", locale)}</Link>
        </div>
      ) : null}
      {invoices.length === 0 ? <p className="text-sm text-ink-muted">{t("billing.historyEmptyBody", locale)}</p> : (
        <NewestRows rows={invoices} first={5} locale={locale} list={(some, lie) => <RowList {...lie}>{some.map(row)}</RowList>} />
      )}
    </Card>
  );
}
