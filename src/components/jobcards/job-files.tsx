import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { shortDate } from "@/lib/format";
import { rands } from "@/lib/money";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DocumentsIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/photo";

const TILE = "focus-ring block overflow-hidden rounded-xl ring-1 ring-sand-200";

/** The photos, quotes and invoices of a job, in sight: they stood in a fold nobody opened (30 Dec 2026). */
export function JobFiles({ files, invoices, add, locale }: {
  files: { id: string; kind: string; url: string | null }[];
  /** What a supplier billed for it, without VAT. */
  invoices: { id: string; amount_cents: number; note: string | null; occurred_on: string }[];
  add?: ReactNode;
  locale: Lang;
}) {
  const shown = files.filter((file) => file.url);
  if (shown.length + invoices.length === 0 && !add) return null;
  return (
    <Card>
      <CardHeader action={add}><CardTitle>{t("jobview.section.photos", locale)}</CardTitle></CardHeader>
      {invoices.length > 0 ? (
        <ul className="mb-3 divide-y divide-edge-soft">
          {invoices.map((invoice) => (
            <li key={invoice.id} className="flex items-baseline justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="break-words font-medium text-ink">{invoice.note || t("jobcards.invoiceRecorded", locale)}</p>
                <p className="mt-0.5 text-sm text-ink-muted">{shortDate(invoice.occurred_on, locale)}</p>
              </div>
              <span className="shrink-0 font-semibold tabular-nums text-ink">{rands(invoice.amount_cents)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {shown.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {shown.map((file) => (
            <li key={file.id}>
              <a href={file.url!} target="_blank" rel="noreferrer" className={TILE}>
                {file.kind === "photo" ? (
                  <Photo src={file.url!} alt={t("jobcards.attachment", locale)} size="card" className="aspect-square w-full" />
                ) : (
                  <span className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 bg-sand-50 text-sm font-medium text-ink">
                    <DocumentsIcon className="text-2xl text-ink-muted" aria-hidden />
                    {t(`jobcards.kind_${file.kind === "invoice" ? "invoice" : "quote"}`, locale)}
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      ) : invoices.length === 0 ? <p className="text-sm text-ink-muted">{t("jobcards.noMedia", locale)}</p> : null}
    </Card>
  );
}
