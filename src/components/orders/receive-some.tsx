import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatQty, qty, type PurchaseOrderLine } from "@/lib/purchase-orders";
import { receiveSome } from "@/app/(app)/orders/actions";
import { EditIcon } from "@/components/ui/icons";

/**
 * A part of the order came: how many of each item are here by now, one box an item, standing on what is known already.
 * The same pop-up puts a wrong count right afterwards.
 */
export function ReceiveSome({ orderId, lines, menu = false, locale }: {
  orderId: string;
  lines: PurchaseOrderLine[];
  /** In the "…" menu, for putting it right once everything is in. */
  menu?: boolean;
  locale: Lang;
}) {
  return (
    <DialogForm
      trigger={t(menu ? "po.receiveFix" : "po.receiveSome", locale)}
      triggerVariant="secondary"
      triggerLook={menu ? "menuItem" : "button"}
      triggerIcon={menu ? <EditIcon /> : undefined}
      title={t("po.receiveTitle", locale)}
      description={t("po.receiveHint", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={receiveSome}>
        <input type="hidden" name="order_id" value={orderId} />
        <ul className="flex flex-col divide-y divide-edge-soft">
          {lines.map((l) => (
            <li key={l.id} data-field="" className="flex items-center gap-3 py-3 first:pt-0">
              <input type="hidden" name="line_id" value={l.id} />
              <label htmlFor={`came-${l.id}`} className="min-w-0 flex-1 break-words text-sm font-medium text-ink">
                {l.description}
                {l.part_no ? <span className="block text-xs font-normal text-ink-muted">{l.part_no}</span> : null}
              </label>
              <Input
                id={`came-${l.id}`} name="qty_received" inputMode="decimal" step="0.001"
                defaultValue={qty(l.qty_received)} className="w-24 shrink-0 text-right" aria-describedby={`of-${l.id}`}
              />
              <span id={`of-${l.id}`} className="w-14 shrink-0 text-sm tabular-nums text-ink-muted">
                {t("po.ofOrdered", locale).replace("{n}", formatQty(l.qty_ordered))}
              </span>
            </li>
          ))}
        </ul>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
