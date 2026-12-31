import { WORKSHOP_PLANS, WORKSHOP_PLAN_PRICE_MONTHLY, isWorkshopPlan, workshopPlanNameKey } from "@/lib/contractor-plan";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { SelectField } from "@/components/ui/field";
import { CheckIcon, SwapIcon, UndoIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { setPartnerApproval, setPartnerPlan } from "./actions";

/** A product's name in words, whatever is stored. */
export const productName = (plan: string) => (isWorkshopPlan(plan) ? t(workshopPlanNameKey(plan), "en") : plan);

/** What a product costs a month in rand, or null where no price has been set. Display only: nothing here charges anyone. */
export const productPrice = (plan: string): number | null =>
  WORKSHOP_PLAN_PRICE_MONTHLY[plan as keyof typeof WORKSHOP_PLAN_PRICE_MONTHLY] ?? null;

/** "Not priced yet" where a price has not been set, never a zero: "R0,00 a month" reads as a decision somebody made. */
export const productPriceLabel = (plan: string) => {
  const p = productPrice(plan);
  return p == null ? "Not priced yet" : `${rands(p * 100)} a month`;
};

/** What Rapid Rise can change on one partner: the same menu on the list and on the partner's own page. */
export function PartnerMenu({ id, name, plan, approved, here }: {
  id: string; name: string; plan: string; approved: boolean;
  /** Opened from the partner's own page: a save comes back to it. */
  here?: boolean;
}) {
  const close = t("ui.close", "en");
  const cancel = t("common.cancel", "en");
  const hidden = (
    <>
      <input type="hidden" name="workshop_id" value={id} />
      {here ? <input type="hidden" name="here" value="1" /> : null}
    </>
  );
  return (
    <ActionMenu title={name} label={`Actions for ${name}`} closeLabel={close}>
      <DialogForm triggerLook="menuItem" triggerIcon={<SwapIcon />} trigger="Change product" title="Change product" description={name} closeLabel={close} size="md">
        <form action={setPartnerPlan}>
          {hidden}
          <DialogFields columns={1}>
            <SelectField name="plan" id={`plan-${id}`} label="Product" defaultValue={plan} hint="This records which product they are on. It charges nobody.">
              {WORKSHOP_PLANS.map((p) => (
                <option key={p} value={p}>{productPrice(p) == null ? productName(p) : `${productName(p)}, ${productPriceLabel(p)}`}</option>
              ))}
            </SelectField>
          </DialogFields>
          <DialogActions cancelLabel={cancel}><SubmitButton>{t("common.save", "en")}</SubmitButton></DialogActions>
        </form>
      </DialogForm>
      {approved ? (
        <ConfirmDialog
          action={setPartnerApproval} triggerLook="menuItem" triggerIcon={<UndoIcon />} triggerLabel="Withdraw partner approval"
          title={`Withdraw partner approval for ${name}?`} intro="They become a contractor by link again."
          consequences={["Every business's access for them ends within 7 days, unless that business renews it, 7 days at a time."]}
          confirmLabel="Withdraw approval" cancelLabel={cancel} closeLabel={close}
        >
          {hidden}
          <input type="hidden" name="approve" value="0" />
        </ConfirmDialog>
      ) : (
        <ConfirmDialog
          action={setPartnerApproval} triggerLook="menuItem" triggerIcon={<CheckIcon />} triggerLabel="Approve as FLEETWISE partner"
          title={`Approve ${name} as a FLEETWISE partner?`} intro="Use this when terms have been agreed with them outside FLEETWISE."
          consequences={["Businesses can then give them access with no end date, instead of 7 days at a time."]}
          confirmLabel="Approve" cancelLabel={cancel} closeLabel={close} tone="brand"
        >
          {hidden}
          <input type="hidden" name="approve" value="1" />
        </ConfirmDialog>
      )}
    </ActionMenu>
  );
}
