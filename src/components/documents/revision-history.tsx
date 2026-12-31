import { t, type Lang } from "@/lib/i18n";
import { Disclosure } from "@/components/ui/disclosure";
import { rands } from "@/lib/money";
import { dateTime, num } from "@/lib/format";
import { qtyText } from "@/lib/num";
import { keepWords } from "@/components/ui/keep-words";

export type Revision = {
  id: string;
  version: number;
  reason: string;
  total_cents_before: number;
  total_cents_after: number | null;
  edited_at: string;
  editor_name: string | null;
  snapshot: { document?: Record<string, unknown>; lines?: Record<string, unknown>[] } | null;
};

/**
 * Every version this document has had, folded away with how many there are.
 *
 * The point of allowing an issued document to be edited is that the edit is never
 * invisible, so this panel is not an extra, it is the other half of the feature, and it
 * shows to the CUSTOMER as well as to the partner. Somebody who was sent an invoice for
 * R4 105 and later sees R3 800 can read here what changed, when, who did it and why.
 *
 * Each row names the money movement rather than making the reader diff two numbers, and
 * the old line items are there underneath for the case where the total is the same but
 * the description was wrong.
 */
export function RevisionHistory({ revisions, locale }: { revisions: Revision[]; locale: Lang }) {
  if (revisions.length === 0) return null;

  return (
    <Disclosure summary={t("revise.historyTitle", locale)} meta={String(revisions.length)} className="print:hidden">
      <ol className="divide-y divide-edge-soft">
        {[...revisions].sort((a, b) => b.version - a.version).map((r) => {
          const before = r.total_cents_before;
          const after = r.total_cents_after;
          const moved = after != null && after !== before;
          const lines = (r.snapshot?.lines ?? []) as Record<string, unknown>[];

          return (
            <li key={r.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-semibold text-ink">{t("revise.versionN", locale).replace("{n}", String(r.version))}</p>
                <p className="shrink-0 text-right font-semibold tabular-nums text-ink">
                  {moved ? <span className="mr-2 font-normal text-ink-muted line-through">{rands(before)}</span> : null}
                  {rands(after ?? before)}
                </p>
              </div>
              <p className="mt-0.5 break-words text-sm text-ink">{r.reason}</p>
              <p className="mt-0.5 text-sm text-ink-muted">{[dateTime(r.edited_at, locale), r.editor_name].filter(Boolean).join(", ")}</p>

              {/* Same disclosure as everywhere else, rather than a bare `<details>`
                  drawing the browser's own triangle. */}
              {lines.length > 0 ? (
                <div className="mt-2.5">
                  <Disclosure variant="inline" summary={t("revise.whatItSaid", locale)}>
                    <ul className="divide-y divide-edge-soft text-sm">
                      {lines.map((l, i) => (
                        <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                          <span className="min-w-0 break-words text-ink">
                            {String(l.description ?? "")}
                            <span className="block text-xs text-ink-muted">
                              {keepWords([l.part_no ? String(l.part_no) : null, `${t("doc.lineQty", locale)} ${qtyText(Number(l.qty ?? 0))}`].filter(Boolean).join(" · "))}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums text-ink">{rands(Number(l.line_total_cents ?? 0))}</span>
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Disclosure>
  );
}
