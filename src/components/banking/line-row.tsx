import Link from "next/link";
import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import type { MatchConfidence } from "@/lib/banking";
import { cn } from "@/components/ui/cn";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { InTrayIcon, OutTrayIcon, TrashIcon, UndoIcon, DocumentsIcon } from "@/components/ui/icons";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { RowHead } from "@/components/ui/row-head";
import { confirmMatch, undoMatch, setAsideLine, restoreLine, removeLine } from "@/app/(app)/banking/actions";
import { keepWords } from "@/components/ui/keep-words";

export type BankLineView = {
  id: string;
  txn_date: string;
  description: string | null;
  reference: string | null;
  amount_cents: number;
  status: string;
  matched_at: string | null;
  matched_document_id: string | null;
  matched_expense_id: string | null;
};

export type SuggestionView = {
  targetId: string;
  targetKind: "invoice" | "expense";
  confidence: MatchConfidence;
  reasons: string[];
  amountCents: number;
  outstandingCents: number;
  /** What the partner will recognise: an invoice number, a supplier's name. */
  label: string;
  sub: string | null;
};

/** "Engen Malmesbury · R1 250,55 · 26 Dec 2026": the line as the title of what is opened from it. */
export const lineTitle = (line: BankLineView, locale: Lang) =>
  `${line.description || t("bank.noDescription", locale)} · ${rands(line.amount_cents)} · ${shortDate(line.txn_date, locale)}`;

/**
 * One bank line, and what can be done about it.
 *
 * The design decision worth stating: a suggestion is never pre-selected and never sits
 * behind a bare "Confirm" button. Each one names WHY it was suggested, the amount is
 * exactly what is owed, the reference contains the invoice number, and pressing it opens a
 * dialog that puts the bank line and the document's outstanding balance side by side. This
 * writes real money into a real customer's account, and it will be pressed on a phone, in a
 * hurry, by someone who has twenty of them to get through. The friction is the feature.
 *
 * A line that looks like nothing in the books has one button for what it probably is
 * (`instead`); with a suggestion under it, that same step waits in the line's menu.
 */
export function BankLineRow({ locale, line, suggestions = [], instead, insteadInMenu, matched }: {
  locale: Lang;
  line: BankLineView;
  suggestions?: SuggestionView[];
  /** What to do with a line nothing in the books looks like: a button, or a sentence. */
  instead?: ReactNode;
  /** The same step as a row of the menu, for a line that does have suggestions. */
  insteadInMenu?: ReactNode;
  /** What it settled, and where that opens. */
  matched?: { label: string; href: string; open: string } | null;
}) {
  const title = lineTitle(line, locale);
  const lineId = <input type="hidden" name="line_id" value={line.id} />;
  const cancelLabel = t("common.cancel", locale);
  const closeLabel = t("ui.close", locale);

  return (
    <li className="px-4 py-3.5 sm:px-5">
      <RowHead
        menu={
          <ActionMenu title={title} label={t("common.actions", locale)} closeLabel={closeLabel}>
            {line.status === "unmatched" ? (
              <>
                {insteadInMenu}
                <form action={setAsideLine}>
                  {lineId}
                  <SubmitButton look="menuItem" leftIcon={<InTrayIcon />}>{t("bank.setAside", locale)}</SubmitButton>
                </form>
                <ConfirmDialog
                  action={removeLine} triggerLabel={t("common.remove", locale)} triggerIcon={<TrashIcon />} triggerLook="menuItem"
                  title={t("bank.removeTitle", locale)} intro={title}
                  consequences={[t("bank.removeConsequence1", locale), t("bank.removeConsequence2", locale)]}
                  confirmLabel={t("common.remove", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
                >
                  {lineId}
                </ConfirmDialog>
              </>
            ) : line.status === "ignored" ? (
              <form action={restoreLine}>
                {lineId}
                <SubmitButton look="menuItem" leftIcon={<OutTrayIcon />}>{t("bank.restore", locale)}</SubmitButton>
              </form>
            ) : (
              <>
                {matched ? <Link href={matched.href} className={menuItemClass()}><DocumentsIcon />{matched.open}</Link> : null}
                <ConfirmDialog
                  action={undoMatch} triggerLabel={t("bank.undo", locale)} triggerLook="menuItem" triggerIcon={<UndoIcon />}
                  title={t("bank.undoTitle", locale)} intro={title}
                  consequences={[
                    t(line.matched_expense_id ? "bank.undoConsequenceOut" : "bank.undoConsequence1", locale),
                    t("bank.undoConsequence2", locale),
                  ]}
                  confirmLabel={t("bank.undo", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
                >
                  {lineId}
                </ConfirmDialog>
              </>
            )}
          </ActionMenu>
        }
      >
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words font-semibold leading-snug text-ink">{line.description || t("bank.noDescription", locale)}</p>
          {/* Money out wears its minus, so in and out are never told apart by the colour alone. */}
          <p className={cn("shrink-0 whitespace-nowrap font-semibold leading-snug tabular-nums", line.amount_cents > 0 ? "text-status-ok" : "text-ink")}>
            {rands(line.amount_cents)}
          </p>
        </div>
        <p className="mt-0.5 break-words text-sm text-ink-muted">
          {keepWords([shortDate(line.txn_date, locale), line.reference, matched?.label].filter(Boolean).join(" · "))}
        </p>
      </RowHead>

      {suggestions.length > 0 ? (
        <ul className="mt-2.5 divide-y divide-edge-soft rounded-xl bg-surface-sunken px-3.5">
          {suggestions.map((sg) => (
            <li key={`${sg.targetKind}-${sg.targetId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-sm font-semibold text-ink">{sg.label}</p>
                {sg.sub ? <p className="text-sm text-ink-muted">{sg.sub}</p> : null}
                {/* Why this was suggested, in words. A ranked list with no reasons is
                    just an oracle, and an oracle is not something a person can check. */}
                <p className="mt-0.5 text-xs text-ink-muted">
                  <span className="font-semibold">{t(`bank.confidence.${sg.confidence}`, locale)}:</span>{" "}
                  {sg.reasons.map((r) => t(`bank.why.${r}`, locale)).join(", ")}
                </p>
              </div>
              <ConfirmDialog
                action={confirmMatch} triggerLabel={t("bank.confirmMatch", locale)} triggerVariant="secondary" triggerSize="sm" tone="brand"
                title={t(sg.targetKind === "invoice" ? "bank.confirmInTitle" : "bank.confirmOutTitle", locale)} intro={sg.label}
                facts={[
                  { label: t("bank.factBankLine", locale), value: rands(Math.abs(line.amount_cents)), hint: shortDate(line.txn_date, locale) },
                  { label: t(sg.targetKind === "invoice" ? "bank.factOutstanding" : "bank.factBillTotal", locale), value: rands(sg.outstandingCents) },
                ]}
                consequences={[t(sg.targetKind === "invoice" ? "bank.confirmInConsequence" : "bank.confirmOutConsequence", locale)]}
                footnote={t("bank.confirmFootnote", locale)}
                confirmLabel={t("bank.confirmMatch", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
              >
                {lineId}
                <input type="hidden" name="target_kind" value={sg.targetKind} />
                <input type="hidden" name="target_id" value={sg.targetId} />
              </ConfirmDialog>
            </li>
          ))}
        </ul>
      ) : instead ? <div className="mt-2.5">{instead}</div> : null}
    </li>
  );
}
