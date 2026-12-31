import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { qtyText } from "@/lib/num";
import { ActionMenu } from "@/components/ui/action-menu";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogForm } from "@/components/ui/dialog-form";
import { EditIcon, SwapIcon, TrashIcon } from "@/components/ui/icons";
import { keepWords } from "@/components/ui/keep-words";
import { SubmitButton } from "@/components/ui/submit-button";
import { Sum, SumRow } from "@/components/ui/sum";
import { lineFromStore, removeLine } from "@/app/(app)/jobcards/actions";

export type JobLine = {
  id: string; updated_at: string; kind: string; description: string | null; part_no: string | null;
  qty: number | null; unit_cost_cents: number | null; hours: number | null; rate_cents: number | null; total_cents: number;
  /** The store item it came off the shelf from (20261228110000), or null. */
  stock_item_id: string | null;
};
type Totals = { parts: number; labour: number; other: number; all: number };

/**
 * What a job took: its parts, hours and other costs, and what they come to.
 *
 * `shelf(line)` says "3 left" for a part the store keeps, or null. `edit(line)` is the form for one line, `add` the
 * button for a new one; both only while the work is open.
 */
export function JobLines({ jobId, lines, totals, costsVisible, sumLabel, invoiced, shelf, edit, add, kit, locale }: {
  jobId: string;
  lines: JobLine[];
  totals: Totals;
  costsVisible: boolean;
  /** "Cost of this job", or "Estimate so far" while another company does the work. */
  sumLabel: string;
  /** What that company billed: it takes the place of the estimate. */
  invoiced: number | null;
  shelf: (line: JobLine) => string | null;
  edit?: (line: JobLine) => ReactNode;
  add?: ReactNode;
  kit?: ReactNode;
  locale: Lang;
}) {
  const closeLabel = t("ui.close", locale);
  const detail = (line: JobLine) => {
    const amount = (n: string, cents: number | null) => (costsVisible && cents ? `${n} × ${rands(cents)}` : n);
    if (line.kind === "part") return amount(qtyText(line.qty ?? 0), line.unit_cost_cents);
    return line.kind === "labour" ? amount(`${qtyText(line.hours ?? 0)}\u00a0h`, line.rate_cents) : t("jobcards.otherKind", locale);
  };
  const kinds = ([["jobcards.parts", totals.parts], ["jobcards.labourKind", totals.labour], ["jobcards.otherKind", totals.other]] as const).filter(([, cents]) => cents > 0);

  return (
    <Card>
      <CardHeader action={add}><CardTitle>{t("jobview.section.parts", locale)}</CardTitle></CardHeader>
      {lines.length === 0 ? <p className="text-sm text-ink-muted">{t("jobcards.noLines", locale)}</p> : (
        <ul className="divide-y divide-edge-soft">
          {lines.map((line) => {
            const name = line.description || line.part_no || t(`jobcards.${line.kind}Kind`, locale);
            const left = line.kind === "part" ? shelf(line) : null;
            return (
              <li key={line.id} className="flex items-start justify-between gap-3 py-3 first:pt-0">
                <div className="min-w-0">
                  <p className="break-words font-medium text-ink">{keepWords(name)}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">{keepWords([detail(line), line.description && line.part_no ? line.part_no : null].filter(Boolean).join(" · "))}</p>
                  {line.stock_item_id ? <p className="mt-0.5 text-sm text-brand-ink">{keepWords([t("jobview.fromStore", locale), left].filter(Boolean).join(" · "))}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {costsVisible ? <span className="font-semibold tabular-nums text-ink">{rands(line.total_cents)}</span> : null}
                  {edit ? (
                    <span className="-my-2.5 -mr-2.5 inline-flex">
                      <ActionMenu title={name} label={`${t("common.actions", locale)}: ${name}`} closeLabel={closeLabel}>
                        <DialogForm trigger={t("common.edit", locale)} triggerLook="menuItem" triggerIcon={<EditIcon />} title={t("jobcards.workflow.editLine", locale)} description={name} closeLabel={closeLabel} size="md">
                          {edit(line)}
                        </DialogForm>
                        {line.stock_item_id || left ? (
                          <form action={lineFromStore}>
                            <input type="hidden" name="job_card_id" value={jobId} />
                            <input type="hidden" name="line_id" value={line.id} />
                            <input type="hidden" name="on" value={line.stock_item_id ? "0" : "1"} />
                            <SubmitButton look="menuItem" leftIcon={<SwapIcon />}>
                              {line.stock_item_id ? t("jobview.boughtForJob", locale) : `${t("jobview.takeFromStore", locale)} (${left})`}
                            </SubmitButton>
                          </form>
                        ) : null}
                        <ConfirmDialog
                          action={removeLine} triggerLook="menuItem" triggerIcon={<TrashIcon />} triggerLabel={t("jobcards.remove", locale)}
                          title={t("confirm.removeLineTitle", locale).replace("{line}", () => name)} confirmLabel={t("confirm.removeLineYes", locale)}
                          cancelLabel={t("confirm.keepIt", locale)} closeLabel={closeLabel}
                        >
                          <input type="hidden" name="line_id" value={line.id} />
                          <input type="hidden" name="line_updated_at" value={line.updated_at} />
                          <input type="hidden" name="job_card_id" value={jobId} />
                        </ConfirmDialog>
                      </ActionMenu>
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {kit ? <div className="mt-3">{kit}</div> : null}
      {costsVisible && (totals.all > 0 || invoiced != null) ? (
        <Sum className="mt-3 border-t border-edge-soft pt-3">
          {kinds.length > 1 ? kinds.map(([key, cents]) => <SumRow key={key} label={t(key, locale)}>{rands(cents)}</SumRow>) : null}
          {invoiced != null && totals.all > 0 ? <SumRow label={sumLabel}>{rands(totals.all)}</SumRow> : null}
          <SumRow total={kinds.length > 1 || invoiced != null} strong label={<>{invoiced != null ? t("jobview.onInvoice", locale) : sumLabel} <span className="font-normal text-ink-muted">({t("jobcards.exVatNote", locale)})</span></>}>
            {rands(invoiced ?? totals.all)}
          </SumRow>
        </Sum>
      ) : null}
    </Card>
  );
}
