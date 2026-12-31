import { t, type Lang } from "@/lib/i18n";
import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import { SelectField, TextField } from "@/components/ui/field";
import { EditIcon, TrashIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { DOC_LINE_KINDS, type DocLineKind } from "@/lib/partner-docs";
import { amountBox } from "@/lib/typed-number";

/** One typed line, on a draft, a standing invoice or a purchase order (which has no kind of line): change it or take it off. */
export function LineMenu({ line, owner, update, remove, vat, locale }: {
  line: { id?: string; description: string; qty: number; unit_price_cents: number; kind?: DocLineKind; part_no: string | null };
  /** What the line stands on, under the name its actions read. */
  owner: { name: "document_id" | "schedule_id" | "order_id"; id: string };
  update: (formData: FormData) => Promise<void>;
  remove: (formData: FormData) => Promise<void>;
  /** The partner charges VAT, so a price can be typed with it in. */
  vat: boolean;
  locale: Lang;
}) {
  const closeLabel = t("ui.close", locale);
  const bought = owner.name === "order_id";
  const partNumber = <TextField name="part_no" label={t("doc.linePartNo", locale)} defaultValue={line.part_no ?? ""} maxLength={200} />;
  const ids = (
    <>
      <input type="hidden" name={owner.name} value={owner.id} />
      <input type="hidden" name="line_id" value={line.id ?? ""} />
    </>
  );
  return (
    <span className="-my-2 -mr-2.5 inline-flex shrink-0">
      <ActionMenu title={line.description} label={t("common.actions", locale)} closeLabel={closeLabel}>
        <DialogForm
          trigger={t("doc.editLine", locale)}
          triggerLook="menuItem"
          triggerIcon={<EditIcon />}
          title={t("doc.editLine", locale)}
          closeLabel={closeLabel}
          size="md"
        >
          <form action={update}>
            {ids}
            <DialogFields columns={1}>
              <TextField name="description" label={t(bought ? "po.lineDescription" : "doc.lineDescription", locale)} defaultValue={line.description} required maxLength={2000} />
              <DialogPair>
                <TextField name="qty" inputMode="decimal" step="0.001" label={t("doc.lineQty", locale)} defaultValue={line.qty} required />
                <TextField
                  name="unit_price" inputMode="decimal" label={t("doc.lineUnitRands", locale)} required={!bought}
                  defaultValue={bought && line.unit_price_cents === 0 ? "" : amountBox(line.unit_price_cents)}
                />
              </DialogPair>
              {bought ? partNumber : (
                <DialogPair>
                  <SelectField name="kind" label={t("doc.lineKind", locale)} defaultValue={line.kind}>
                    {DOC_LINE_KINDS.map((k) => <option key={k} value={k}>{t(`lineKind.${k}`, locale)}</option>)}
                  </SelectField>
                  {partNumber}
                </DialogPair>
              )}
              {vat ? <Checkbox name="incl_vat" label={t("doc.priceInclVat", locale)} /> : null}
            </DialogFields>
            <DialogActions cancelLabel={t("common.cancel", locale)}>
              <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
        <ConfirmDialog
          action={remove}
          triggerLook="menuItem"
          triggerLabel={t("doc.removeLineMenu", locale)}
          triggerIcon={<TrashIcon />}
          title={t("doc.removeLine", locale)}
          intro={line.description}
          confirmLabel={t("common.remove", locale)}
          cancelLabel={t("common.cancel", locale)}
          closeLabel={closeLabel}
        >
          {ids}
        </ConfirmDialog>
      </ActionMenu>
    </span>
  );
}
