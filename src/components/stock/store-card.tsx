import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { todayLocal } from "@/lib/format";
import { leftWords, qtyLabel, stockTone, type StockItem } from "@/lib/stock";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { TrashIcon, EditIcon, InTrayIcon, OutTrayIcon } from "@/components/ui/icons";
import Link from "next/link";
import { RequestIdInput } from "@/components/ui/request-id-input";
import {
  receiveDelivery,
  recordMovement,
  updateStockItem,
  untrackPart,
} from "@/app/(app)/parts/stock-actions";
import { amountBox } from "@/lib/typed-number";

export type StoreRow = StockItem & {
  part_no: string;
  description: string | null;
  supplier: string | null;
  typical_cost_cents: number | null;
};

/** A list long enough to scroll earns a one-line summary of what is low. */
const LOW_SUMMARY_FROM = 6;

/**
 * The store: what a farm actually holds, and the things done to it.
 *
 * Each row states what IS: the part, the count with its tone, and where it lives. The
 * count leads, because "have we got one?" is the question this screen exists to answer.
 *
 * Everything that CHANGES the count sits behind the row's menu, titled with the part.
 * This used to be three inline forms per row (seven boxes and four buttons, about 800px
 * per part on a phone), defended on the grounds that a delivery means typing six
 * quantities in a row. That case now has its own dialog, "Receive a delivery", which
 * lists every tracked part once and books the filled rows together, so the page no
 * longer grows by seven inputs for every part a farm decides to count.
 */
export function StoreCard({
  locale,
  rows,
  machines,
  canManage,
  showReceive = true,
}: {
  locale: Lang;
  rows: StoreRow[];
  machines: { id: string; name: string }[];
  canManage: boolean;
  /** The parts page puts Receive stock in its action bar instead (12 Dec 2026). */
  showReceive?: boolean;
}) {
  const low = rows.filter((r) => stockTone(r) !== "ok");
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const today = todayLocal();
  const partName = (r: StoreRow) => (r.description ? `${r.part_no} · ${r.description}` : r.part_no);
  const onShelf = (r: StoreRow) =>
    t("stock.onShelf", locale).replace("{qty}", qtyLabel(r.on_hand, r.unit));

  return (
    <Card id="store">
      <CardHeader
        action={
          canManage && rows.length > 0 && showReceive ? (
            <ReceiveDeliveryDialog locale={locale} rows={rows} />
          ) : null
        }
      >
        <CardTitle>{t("stock.storeTitle", locale)}</CardTitle>
      </CardHeader>
      {/* What the count means lives behind the page's info button (28 Dec 2026: less text on the screen). */}
      {rows.length === 0 ? <p className="mb-3 text-sm text-sand-600">{t("stock.storeLead", locale)}</p> : null}

      {rows.length === 0 ? (
        <EmptyState title={t("stock.emptyTitle", locale)} hint={t("stock.emptyBody", locale)} />
      ) : (
        <>
          {low.length > 0 && rows.length >= LOW_SUMMARY_FROM ? (
            <p className="mb-3 rounded-lg border border-callout-warn-edge bg-callout-warn-bg px-3 py-2 text-sm text-callout-warn-ink">
              {t("stock.lowSummary", locale)}{" "}
              <span className="break-words font-semibold">{low.map((r) => r.part_no).join(", ")}</span>
            </p>
          ) : null}

          <ul className="flex flex-col divide-y divide-edge-soft">
            {rows.map((r) => {
              const tone = stockTone(r);
              // Its number, where it lies, when to order again and what it costs: only what somebody filled in.
              const facts = [
                r.description ? r.part_no : null,
                r.bin ? `${t("stock.bin", locale)}: ${r.bin}` : null,
                r.reorder_point != null ? `${t("stock.reorderAt", locale)} ${qtyLabel(r.reorder_point, r.unit)}` : null,
                r.typical_cost_cents ? rands(r.typical_cost_cents) : null,
              ].filter(Boolean).join(" · ");
              return (
                <li key={r.id} className="flex items-center gap-1 py-1.5">
                  {/* The whole line opens the part; its "..." is for taking out, booking in and the rest. */}
                  <Link href={`/parts/${r.id}`} className="focus-ring -mx-2 flex min-h-[56px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-hover">
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-semibold leading-snug text-ink">{r.description || r.part_no}</span>
                      {facts ? <span className="mt-0.5 block break-words text-xs text-ink-muted">{facts}</span> : null}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={
                          "min-w-9 rounded-full px-2.5 py-1 text-center text-sm font-semibold tabular-nums " +
                          (tone === "negative"
                            ? "bg-callout-danger-bg text-status-overdue"
                            : tone === "low"
                              ? "bg-callout-warn-bg text-status-due"
                              // None left is not good news in green; it is simply none.
                              : Number(r.on_hand) === 0 ? "bg-surface-sunken text-ink-muted" : "bg-brand-tint text-brand-ink")
                        }
                      >
                        {leftWords(Number(r.on_hand), r.unit, locale)}
                      </span>
                      {tone === "negative" ? (
                        <StatusBadge label={t("stock.negative", locale)} tone="danger" shape="square" />
                      ) : tone === "low" ? (
                        <StatusBadge label={t("stock.low", locale)} tone="warning" shape="triangle" />
                      ) : null}
                    </span>
                  </Link>

                  {canManage ? (
                    <span className="-mr-2 shrink-0">
                    <ActionMenu title={partName(r)} label={t("common.actions", locale)} closeLabel={closeLabel}>
                      {/* Issue, to a machine. The cost goes to that vehicle. */}
                      <DialogForm
                        triggerLook="menuItem" triggerIcon={<OutTrayIcon />}
                        trigger={t("stock.takeOut", locale)}
                        title={partName(r)}
                        description={`${t("stock.takeOut", locale)}. ${onShelf(r)}`}
                        closeLabel={closeLabel}
                        size="md"
                      >
                        <form action={recordMovement}>
                          <RequestIdInput action="stock:movement" />
                          <input type="hidden" name="stock_item_id" value={r.id} />
                          <input type="hidden" name="kind" value="issue" />
                          <DialogFields>
                            <Field label={t("revise.qty", locale)} htmlFor={`iq-${r.id}`} required>
                              <Input id={`iq-${r.id}`} name="qty" inputMode="decimal" step="0.001" required />
                            </Field>
                            <Field label={t("stock.toMachine", locale)} htmlFor={`im-${r.id}`}>
                              <Select id={`im-${r.id}`} name="machine_id">
                                <option value="">{t("stock.noMachine", locale)}</option>
                                {machines.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                            <Field label={t("stock.unitCost", locale)} htmlFor={`ic-${r.id}`}>
                              <Input
                                id={`ic-${r.id}`}
                                name="unit_cost"
                                inputMode="decimal"
                                defaultValue={r.typical_cost_cents ? amountBox(r.typical_cost_cents) : ""}
                              />
                            </Field>
                          </DialogFields>
                          <DialogActions cancelLabel={cancelLabel}>
                            <SubmitButton variant="primary">{t("stock.issueDo", locale)}</SubmitButton>
                          </DialogActions>
                        </form>
                      </DialogForm>

                      {/* Receive one part, no machine, no cost to any vehicle. */}
                      <DialogForm
                        triggerLook="menuItem" triggerIcon={<InTrayIcon />}
                        trigger={t("stock.receiveOne", locale)}
                        title={partName(r)}
                        description={`${t("stock.receiveOne", locale)}. ${onShelf(r)}`}
                        closeLabel={closeLabel}
                        size="md"
                      >
                        <form action={recordMovement}>
                          <RequestIdInput action="stock:movement" />
                          <input type="hidden" name="stock_item_id" value={r.id} />
                          <input type="hidden" name="kind" value="receipt" />
                          <DialogFields>
                            <Field label={t("revise.qty", locale)} htmlFor={`rq-${r.id}`} required>
                              <Input id={`rq-${r.id}`} name="qty" inputMode="decimal" step="0.001" required />
                            </Field>
                            <Field label={t("stock.unitCost", locale)} htmlFor={`rc-${r.id}`}>
                              <Input id={`rc-${r.id}`} name="unit_cost" inputMode="decimal" />
                            </Field>
                          </DialogFields>
                          <DialogActions cancelLabel={cancelLabel}>
                            <SubmitButton variant="primary">{t("stock.receiveDo", locale)}</SubmitButton>
                          </DialogActions>
                        </form>
                      </DialogForm>

                      {/* Where it lives and when to reorder. Never the quantity. */}
                      <DialogForm
                        triggerLook="menuItem" triggerIcon={<EditIcon />}
                        trigger={t("stock.editPlace", locale)}
                        title={partName(r)}
                        description={t("stock.editPlace", locale)}
                        closeLabel={closeLabel}
                        size="md"
                      >
                        <form action={updateStockItem}>
                          <input type="hidden" name="stock_item_id" value={r.id} />
                          <input type="hidden" name="unit" value={r.unit} />
                          <DialogFields>
                            <Field label={t("stock.bin", locale)} htmlFor={`bn-${r.id}`}>
                              <Input id={`bn-${r.id}`} name="bin" defaultValue={r.bin ?? ""} />
                            </Field>
                            <Field label={t("stock.reorderPoint", locale)} htmlFor={`rp-${r.id}`}>
                              <Input
                                id={`rp-${r.id}`}
                                name="reorder_point"
                                inputMode="decimal"
                                step="0.001"
                                defaultValue={r.reorder_point ?? ""}
                              />
                            </Field>
                          </DialogFields>
                          <DialogActions cancelLabel={cancelLabel}>
                            <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                          </DialogActions>
                        </form>
                      </DialogForm>

                      <ConfirmDialog
                        action={untrackPart}
                        triggerLook="menuItem"
                        triggerLabel={t("stock.untrack", locale)}
                        triggerIcon={<TrashIcon />}
                        title={t("stock.untrackTitle", locale)}
                        intro={partName(r)}
                        consequences={[t("stock.untrackConsequence", locale)]}
                        confirmLabel={t("stock.untrack", locale)}
                        cancelLabel={cancelLabel}
                        closeLabel={closeLabel}
                      >
                        <input type="hidden" name="stock_item_id" value={r.id} />
                      </ConfirmDialog>
                    </ActionMenu>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

/**
 * "Receive a delivery": every tracked part once, the filled rows booked together. Also the parts
 * page's main button (12 Dec 2026), so it is its own component.
 */
export function ReceiveDeliveryDialog({
  locale,
  rows,
  triggerVariant = "secondary",
  triggerSize = "sm",
  triggerIcon,
  tile = false,
  returnTo,
}: {
  locale: Lang;
  rows: StoreRow[];
  /** A part's own page, to come back to after the save. */
  returnTo?: string;
  triggerVariant?: "primary" | "secondary" | "ghost";
  triggerSize?: "sm" | "md" | "lg";
  triggerIcon?: ReactNode;
  /** As a quick-action tile on the parts page (16 Dec 2026). */
  tile?: boolean;
}) {
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const today = todayLocal();
  const partName = (r: StoreRow) => (r.description ? `${r.part_no} · ${r.description}` : r.part_no);
  const onShelf = (r: StoreRow) =>
    t("stock.onShelf", locale).replace("{qty}", qtyLabel(r.on_hand, r.unit));
  return (
    <DialogForm
      trigger={t("stock.receiveDelivery", locale)}
      triggerVariant={triggerVariant}
      triggerSize={triggerSize}
      triggerIcon={triggerIcon}
      triggerLook={tile ? "tile" : "button"}
      triggerHint={tile ? t("stock.tileReceiveHint", locale) : undefined}
      title={t("stock.receiveDelivery", locale)}
      description={t("stock.receiveDeliveryHint", locale)}
      closeLabel={closeLabel}
    >
      <form action={receiveDelivery} className="flex flex-col gap-3">
        {returnTo ? <input type="hidden" name="return_to" value={returnTo} /> : null}
        <RequestIdInput action="stock:delivery" />
        <ul className="flex flex-col divide-y divide-sand-100">
          {rows.map((r) => (
            <li key={r.id} className="py-3 first:pt-0">
              <input type="hidden" name="stock_item_id" value={r.id} />
              <p className="break-words text-sm font-medium text-sand-900">{partName(r)}</p>
              <p className="mb-2 text-xs text-sand-500">{onShelf(r)}</p>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("revise.qty", locale)} htmlFor={`dq-${r.id}`}>
                  <Input id={`dq-${r.id}`} name={`qty__${r.id}`} inputMode="decimal" step="0.001" />
                </Field>
                <Field label={t("stock.unitCost", locale)} htmlFor={`dc-${r.id}`}>
                  <Input id={`dc-${r.id}`} name={`unit_cost__${r.id}`} inputMode="decimal" />
                </Field>
              </div>
            </li>
          ))}
        </ul>
        <DialogFields>
          <DialogSection title={t("stock.deliveryMore", locale)}>
            <Field label={t("stock.deliveredOn", locale)} htmlFor="delivery-date">
              <Input id="delivery-date" name="occurred_on" type="date" defaultValue={today} max={today} />
            </Field>
            <Field label={t("stock.deliveryNote", locale)} htmlFor="delivery-note">
              <Input id="delivery-note" name="note" />
            </Field>
          </DialogSection>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("stock.receiveDo", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/**
 * "Take out for a job" from the top of the parts page: pick the part, how many, and the vehicle
 * it went into (the cost goes to that vehicle). The same movement as the row menu's Take out.
 */
export function TakeOutDialog({
  locale,
  rows,
  machines,
  triggerIcon,
  tile = false,
  returnTo,
}: {
  locale: Lang;
  rows: StoreRow[];
  machines: { id: string; name: string }[];
  triggerIcon?: ReactNode;
  tile?: boolean;
  /** A part's own page, to come back to after the save. */
  returnTo?: string;
}) {
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const partName = (r: StoreRow) => (r.description ? `${r.part_no} · ${r.description}` : r.part_no);
  return (
    <DialogForm
      trigger={t("stock.takeOutForJob", locale)}
      triggerVariant="secondary"
      triggerIcon={triggerIcon}
      triggerLook={tile ? "tile" : "button"}
      triggerHint={tile ? t("stock.tileTakeOutHint", locale) : undefined}
      title={t("stock.takeOutForJob", locale)}
      description={t("stock.takeOutForJobHint", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={recordMovement}>
        {returnTo ? <input type="hidden" name="return_to" value={returnTo} /> : null}
        <RequestIdInput action="stock:movement" />
        <input type="hidden" name="kind" value="issue" />
        <DialogFields>
          <Field label={t("stock.whichPart", locale)} htmlFor="to-part" required>
            <Select id="to-part" name="stock_item_id" required defaultValue="">
              <option value="" disabled>{t("stock.pickPart", locale)}</option>
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {partName(r)} ({qtyLabel(r.on_hand, r.unit)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("revise.qty", locale)} htmlFor="to-qty" required>
            <Input id="to-qty" name="qty" inputMode="decimal" step="0.001" required />
          </Field>
          <Field label={t("stock.toMachine", locale)} htmlFor="to-machine">
            <Select id="to-machine" name="machine_id">
              <option value="">{t("stock.noMachine", locale)}</option>
              {machines.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("stock.deliveryNote", locale)} htmlFor="to-note">
            <Input id="to-note" name="note" />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("stock.issueDo", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
