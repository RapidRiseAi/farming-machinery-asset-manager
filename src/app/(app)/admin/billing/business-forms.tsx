import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field, SelectField, TextField } from "@/components/ui/field";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { UndoIcon } from "@/components/ui/icons";
import { UploadField } from "@/components/upload/upload-field";
import {
  outstandingCents,
  type AttemptRow, type FarmBillingRow, type InvoiceRow, type PaymentRow, type SubscriptionRow,
} from "@/lib/billing/view";
import { shiftDay } from "@/lib/days";
import { BILLING_PERIODS, PLANS, PLAN_PRICING } from "@/lib/entitlements";
import { fill } from "@/lib/fill";
import { dateTime } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { amountBox } from "@/lib/typed-number";
import {
  adminExtendAccess, adminRaiseServiceInvoice, adminReconcileAttempt, adminRecordPayment, adminRetryCharge,
  adminReversePayment, adminSetDiscount, adminSetPlan, adminStartSubscription,
} from "./actions";

/**
 * Everything Rapid Rise can do to one customer's bill, each in a pop-up of its own (31 Dec 2026, open request 48).
 * The rules live in `./actions.ts` and in the database; a form here only asks for what they need.
 */
type Shared = { farmId: string; farmName: string; locale: Lang };

/** The longest a paused customer may be kept open, as `admin_extend_billing_access` has it. */
const KEEP_OPEN_DAYS = 60;

/** The plans with a price of their own: one without cannot be billed from a list. The one they are on stays in it. */
const plansFor = (now: string) => PLANS.filter((p) => p === now || PLAN_PRICING[p].perVehicleMonthlyCents != null);

function PlanFields({ prefix, plan, period, locale }: { prefix: string; plan: string; period: string; locale: Lang }) {
  return (
    <>
      <SelectField id={`${prefix}-plan`} name="plan" label={t("adminBilling.changePlanField", locale)} defaultValue={plan}>
        {plansFor(plan).map((p) => <option key={p} value={p}>{t(`plan.${p}`, locale)}</option>)}
      </SelectField>
      <SelectField id={`${prefix}-period`} name="billing_period" label={t("adminBilling.changePeriodField", locale)} defaultValue={period}>
        {BILLING_PERIODS.map((b) => <option key={b} value={b}>{t(`billingPeriod.${b}`, locale)}</option>)}
      </SelectField>
    </>
  );
}

/** The form that puts a customer on a subscription, for a pop-up of its own and for a row that opens it. */
export function StartFields({ farm, trialDays, locale }: { farm: Pick<FarmBillingRow, "id" | "plan" | "billing_period">; trialDays: number; locale: Lang }) {
  return (
    <form action={adminStartSubscription}>
      <input type="hidden" name="farm_id" value={farm.id} />
      <DialogFields>
        <PlanFields prefix={`start-${farm.id}`} plan={farm.plan} period={farm.billing_period} locale={locale} />
        <TextField
          id={`start-${farm.id}-trial`} name="trial_days" type="number" inputMode="numeric" min={0} max={365}
          label={t("adminBilling.startTrialField", locale)} hint={t("adminBilling.startTrialHint", locale)} defaultValue={String(trialDays)}
        />
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)} note={t("adminBilling.startNote", locale)}>
        <SubmitButton variant="primary">{t("adminBilling.startAction", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}

export function StartSubscription({ farm, trialDays, locale }: { farm: FarmBillingRow; trialDays: number; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("adminBilling.startAction", locale)} title={t("adminBilling.startAction", locale)} description={farm.name}
      closeLabel={t("ui.close", locale)} size="md"
    >
      <StartFields farm={farm} trialDays={trialDays} locale={locale} />
    </DialogForm>
  );
}

/** Money that came in outside the app, against the bills that are still open. */
export function RecordPayment({ farmId, farmName, open, today, main, locale }: Shared & {
  open: InvoiceRow[];
  today: string;
  /** The thing to do on this page now: something is owed. */
  main: boolean;
}) {
  const slot = crypto.randomUUID();
  const one = open.length === 1 ? open[0] : null;
  return (
    <DialogForm
      trigger={t("adminBilling.recordOpen", locale)} triggerVariant={main ? "primary" : "secondary"}
      title={fill(t("adminBilling.recordTitle", locale), { farm: farmName })} description={t("adminBilling.recordLead", locale)}
      closeLabel={t("ui.close", locale)}
    >
      <form action={adminRecordPayment}>
        <input type="hidden" name="farm_id" value={farmId} />
        {one ? (
          <>
            <input type="hidden" name="invoice_id" value={one.id} />
            <p className="mb-4 text-sm font-medium text-ink">
              {fill(t("adminBilling.recordFor", locale), { ref: one.invoice_ref, amount: rands(outstandingCents(one)) })}
            </p>
          </>
        ) : null}
        <DialogFields>
          {one ? null : (
            <SelectField id="record-invoice" name="invoice_id" label={t("adminBilling.recordInvoice", locale)} required>
              {open.map((i) => <option key={i.id} value={i.id}>{`${i.invoice_ref}: ${rands(outstandingCents(i))}`}</option>)}
            </SelectField>
          )}
          <TextField
            id="record-amount" name="amount" inputMode="decimal" required label={t("adminBilling.recordAmount", locale)}
            defaultValue={one ? amountBox(outstandingCents(one)) : undefined}
          />
          <TextField id="record-received" name="received_on" type="date" required max={today} defaultValue={today} label={t("adminBilling.recordReceived", locale)} />
          <SelectField id="record-method" name="method" defaultValue="eft" label={t("adminBilling.recordMethod", locale)}>
            <option value="eft">{t("adminBilling.methodEft", locale)}</option>
            <option value="cash">{t("adminBilling.methodCash", locale)}</option>
            <option value="other">{t("adminBilling.methodOther", locale)}</option>
          </SelectField>
          <TextField id="record-reference" name="reference" required maxLength={80} label={t("adminBilling.recordReference", locale)} />
          <Field label={t("adminBilling.recordProof", locale)} hint={t("adminBilling.recordProofHint", locale)} required>
            {/* Straight to a bucket only the server reads. */}
            <UploadField
              locale={locale} accept="document" uploadLabel="proof" finish="caller"
              scope={`billing-proof:${farmId}:${slot}`} target={{ kind: "billing_payment", id: slot, farmId }}
            />
          </Field>
          <TextField id="record-note" name="note" maxLength={500} label={t("adminBilling.recordNote", locale)} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("adminBilling.recordSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** Real money, off a real card, now: the question names the card, the bill and the amount. */
export function ChargeCard({ farmId, farmName, invoice, amountCents, card, locale }: Shared & { invoice: InvoiceRow; amountCents: number; card: string }) {
  const amount = rands(amountCents);
  return (
    <ConfirmDialog
      action={adminRetryCharge} tone="danger" triggerVariant="secondary" triggerLabel={t("adminBilling.retryTrigger", locale)}
      title={fill(t("adminBilling.retryDialogTitle", locale), { farm: farmName })} intro={t("adminBilling.retryIntro", locale)}
      facts={[
        { label: t("adminBilling.retryFactAmount", locale), value: amount },
        { label: t("adminBilling.retryFactCard", locale), value: card },
        { label: t("adminBilling.retryFactBill", locale), value: invoice.invoice_ref },
      ]}
      consequences={[t("adminBilling.retryEffect1", locale), t("adminBilling.retryEffect2", locale)]}
      confirmLabel={fill(t("adminBilling.retryYes", locale), { amount })} cancelLabel={t("adminBilling.retryNo", locale)} closeLabel={t("ui.close", locale)}
    >
      <input type="hidden" name="farm_id" value={farmId} />
      <input type="hidden" name="invoice_id" value={invoice.id} />
    </ConfirmDialog>
  );
}

/** What became of a payment the provider never answered. It asks; it never charges. */
export function AskProvider({ farmId, attempt, locale }: Pick<Shared, "farmId" | "locale"> & { attempt: AttemptRow }) {
  return (
    <ConfirmDialog
      action={adminReconcileAttempt} tone="brand" triggerVariant="primary" triggerLabel={t("adminBilling.reconcileTrigger", locale)}
      title={fill(t("adminBilling.reconcileDialogTitle", locale), { ref: attempt.attempt_ref })} intro={t("adminBilling.reconcileIntro", locale)}
      facts={[
        { label: t("adminBilling.reconcileFactAmount", locale), value: rands(attempt.amount_incl_cents) },
        { label: t("adminBilling.reconcileFactWhen", locale), value: dateTime(attempt.requested_at, locale) },
      ]}
      consequences={[t("adminBilling.reconcileEffect1", locale), t("adminBilling.reconcileEffect2", locale)]}
      confirmLabel={t("adminBilling.reconcileYes", locale)} cancelLabel={t("adminBilling.reconcileNo", locale)} closeLabel={t("ui.close", locale)}
    >
      <input type="hidden" name="farm_id" value={farmId} />
      <input type="hidden" name="attempt_id" value={attempt.id} />
    </ConfirmDialog>
  );
}

/** Past the days of grace, until a date and for a reason that is kept. */
export function KeepOpen({ farmId, farmName, today, locale }: Shared & { today: string }) {
  return (
    <DialogForm
      trigger={t("adminBilling.extendOpen", locale)} triggerVariant="secondary" title={fill(t("adminBilling.extendTitle", locale), { farm: farmName })}
      description={t("adminBilling.extendLead", locale)} closeLabel={t("ui.close", locale)} size="md"
    >
      <form action={adminExtendAccess}>
        <input type="hidden" name="farm_id" value={farmId} />
        <DialogFields columns={1}>
          <TextField
            id="extend-until" name="until" type="date" required min={today} max={shiftDay(today, KEEP_OPEN_DAYS)}
            label={t("adminBilling.extendUntil", locale)} hint={t("adminBilling.extendUntilHint", locale)}
          />
          <TextField id="extend-reason" name="reason" required maxLength={500} label={t("adminBilling.extendReason", locale)} hint={t("adminBilling.extendReasonHint", locale)} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("adminBilling.extendSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

export function ChangePlan({ sub, farmName, locale }: Pick<Shared, "farmName" | "locale"> & { sub: SubscriptionRow }) {
  return (
    <DialogForm
      trigger={t("adminBilling.changeOpen", locale)} triggerVariant="secondary" triggerSize="sm" title={t("adminBilling.changeTitle", locale)}
      description={farmName} closeLabel={t("ui.close", locale)} size="md"
    >
      <form action={adminSetPlan}>
        <input type="hidden" name="farmId" value={sub.farm_id} />
        <input type="hidden" name="subscription_id" value={sub.id} />
        <DialogFields><PlanFields prefix="change" plan={sub.plan} period={sub.billing_period} locale={locale} /></DialogFields>
        <p className="mt-4 text-sm text-ink-muted">{t("adminBilling.changeLead", locale)}</p>
        <DialogActions cancelLabel={t("common.cancel", locale)} note={t("adminBilling.changeNote", locale)}>
          <SubmitButton variant="primary">{t("adminBilling.changeSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

export function TheirPrice({ sub, locale }: { sub: SubscriptionRow; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("adminBilling.discountOpen", locale)} triggerVariant="secondary" triggerSize="sm" title={t("adminBilling.discountTitle", locale)}
      description={t("adminBilling.discountLead", locale)} closeLabel={t("ui.close", locale)}
    >
      <form action={adminSetDiscount}>
        <input type="hidden" name="farm_id" value={sub.farm_id} />
        <input type="hidden" name="subscription_id" value={sub.id} />
        <DialogFields>
          <TextField
            id="discount-percent" name="percent" inputMode="decimal" label={t("adminBilling.discountPercentField", locale)} hint={t("adminBilling.discountPercentHint", locale)}
            defaultValue={sub.discount_percent_bps != null ? String(sub.discount_percent_bps / 100) : ""}
          />
          <TextField
            id="discount-rands" name="rands" inputMode="decimal" label={t("adminBilling.discountRandsField", locale)} hint={t("adminBilling.discountRandsHint", locale)}
            defaultValue={amountBox(sub.discount_fixed_cents)}
          />
          <TextField
            id="discount-label" name="label" maxLength={60} label={t("adminBilling.discountLabelField", locale)} hint={t("adminBilling.discountLabelHint", locale)}
            defaultValue={sub.discount_label ?? ""}
          />
          <TextField
            id="discount-until" name="until" type="date" label={t("adminBilling.discountUntilField", locale)} hint={t("adminBilling.discountUntilHint", locale)}
            defaultValue={sub.discount_until ?? ""}
          />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)} note={t("adminBilling.discountNote", locale)}>
          <SubmitButton variant="primary">{t("adminBilling.discountSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** A service from the catalogue that is priced per case (20261029110000). */
export type Service = { code: string; name_en: string; name_af: string; unit_en: string; unit_af: string; unit_price_incl_cents: number | null };

/** The action reads six lines: five of the catalogue, and one that is described here. */
const CATALOGUE_LINES = 5;

export function InvoiceService({ farmId, farmName, catalogue, locale }: Shared & { catalogue: Service[] }) {
  const af = locale.startsWith("af");
  const lines = catalogue.slice(0, CATALOGUE_LINES).map((c) => ({ code: c.code, name: af ? c.name_af : c.name_en, unit: af ? c.unit_af : c.unit_en, price: c.unit_price_incl_cents }));
  const amounts = (i: number, price: number | null) => (
    <div className="grid grid-cols-2 gap-3">
      <TextField id={`svc-qty-${i}`} name={`line_${i}_qty`} inputMode="numeric" label={t("adminBilling.serviceQty", locale)} />
      <TextField id={`svc-price-${i}`} name={`line_${i}_price`} inputMode="decimal" label={t("adminBilling.servicePrice", locale)} defaultValue={amountBox(price)} />
    </div>
  );
  return (
    <DialogForm
      trigger={t("adminBilling.serviceOpen", locale)} triggerVariant="secondary" triggerSize="sm" title={fill(t("adminBilling.serviceTitle", locale), { farm: farmName })}
      description={t("adminBilling.serviceLead", locale)} closeLabel={t("ui.close", locale)}
    >
      <form action={adminRaiseServiceInvoice}>
        <input type="hidden" name="farm_id" value={farmId} />
        {/* The same post twice raised two identical invoices (review round 5, finding app-8). */}
        <RequestIdInput action="admin-billing:service-invoice" />
        <div className="flex flex-col divide-y divide-edge-soft">
          {lines.map((line, i) => (
            <fieldset key={line.code} className="grid gap-x-4 gap-y-2 py-3 first:pt-0 sm:grid-cols-2 sm:items-end">
              <legend className="sr-only">{line.name}</legend>
              <input type="hidden" name={`line_${i}_code`} value={line.code} />
              <TextField id={`svc-desc-${i}`} name={`line_${i}_description`} label={`${line.name} (${line.unit})`} defaultValue={line.name} maxLength={200} />
              {amounts(i, line.price)}
            </fieldset>
          ))}
          <fieldset className="grid gap-x-4 gap-y-2 py-3 sm:grid-cols-2 sm:items-end">
            <legend className="sr-only">{t("adminBilling.serviceOther", locale)}</legend>
            <input type="hidden" name={`line_${lines.length}_code`} value="" />
            <TextField id={`svc-desc-${lines.length}`} name={`line_${lines.length}_description`} label={t("adminBilling.serviceOther", locale)} maxLength={200} />
            {amounts(lines.length, null)}
          </fieldset>
        </div>
        <DialogFields>
          <TextField id="svc-due" name="due_on" type="date" label={t("adminBilling.serviceDue", locale)} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)} note={t("adminBilling.serviceNote", locale)}>
          <SubmitButton variant="primary">{t("adminBilling.serviceSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** Taking back a payment that was recorded by hand. A card payment is only ever undone by the provider. */
export function ReversePayment({ farmId, payment, locale }: Pick<Shared, "farmId" | "locale"> & { payment: PaymentRow }) {
  return (
    <DialogForm
      triggerLook="menuItem" triggerIcon={<UndoIcon />} triggerTone="danger" trigger={t("adminBilling.reverseOpen", locale)} title={t("adminBilling.reverseTitle", locale)}
      description={t("adminBilling.reverseLead", locale)} closeLabel={t("ui.close", locale)} size="md"
    >
      <form action={adminReversePayment}>
        <input type="hidden" name="farm_id" value={farmId} />
        <input type="hidden" name="payment_id" value={payment.id} />
        <DialogFields columns={1}>
          <TextField id={`reverse-${payment.id}`} name="reason" required maxLength={500} label={t("adminBilling.reverseReason", locale)} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="danger">{t("adminBilling.reverseSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
