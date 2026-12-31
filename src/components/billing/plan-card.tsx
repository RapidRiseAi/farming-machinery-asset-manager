import Link from "next/link";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { SubmitButton } from "@/components/ui/submit-button";
import { SELF_SERVICE_PLANS } from "@/lib/billing/calculator";
import {
  SUBSCRIPTION_LOOK, billingLook, spacePeriodCents,
  type PlanChoice as PricedPlan, type PriceRow, type QuoteRow, type SubscriptionRow,
} from "@/lib/billing/view";
import { type BillingPeriod } from "@/lib/entitlements";
import { countLabel, enumLabel, shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { PlanChoice, type PlanOption, type PlanTerm } from "./plan-choice";
import { CountField } from "@/components/ui/count-stepper";
import { featureNames, perPeriod } from "@/lib/billing/words";
import { fill } from "@/lib/fill";

type Action = (formData: FormData) => Promise<void>;

const DONE_FOR_YOU = "done_for_you";

/**
 * The plan, how much of it is in use, and the two ways to change it (31 Dec 2026, open request 48).
 *
 * This was four cards: the plan, the "slots", a fold with two forms and a card of rules. The plan could only be changed
 * by choosing words from a dropdown that named no price, and "See plans" on a locked screen led to the top of this page.
 */
export function PlanCard({ sub, plan, period, effectivePlan, price, used, own, equipment, choices, open, waiting, canChange, admin, farmId, request, locale }: {
  sub: SubscriptionRow | null;
  /** What was bought, or without a subscription what is open. */
  plan: string;
  period: BillingPeriod;
  /** `farms.plan`: lower than the plan that was bought while a payment is outstanding. */
  effectivePlan: string | null;
  /** What the account pays now, null when it has no price. */
  price: PriceRow | null;
  /** Full spaces in use, with the sites billed through this one. */
  used: number;
  /** Of those, the ones that stand on this site. */
  own: number;
  /** Support equipment in use. */
  equipment: number;
  choices: PricedPlan[];
  /** Somebody was sent here to change this: the pop-up is open when the page arrives. */
  open: "plan" | "slots" | null;
  /** Changes the owner asked for: listed with their price in a card of their own. */
  waiting: QuoteRow[];
  canChange: boolean;
  admin: boolean;
  farmId: string;
  request: Action;
  locale: Lang;
}) {
  const bought = sub?.asset_quota ?? null;
  const full = bought != null && used >= bought;
  const reduced = effectivePlan && effectivePlan !== plan && featureNames(plan, effectivePlan, locale).length > 0 ? effectivePlan : null;
  const extra = sub?.equipment_extra_quota ?? 0;
  const hasEquipment = price?.equipment_period_incl_cents != null;
  const booked = (change: QuoteRow["change"], on: string | null | undefined, what: string | null) =>
    on && what && !waiting.some((q) => q.status === "scheduled" && q.change === change)
      ? <p className="mt-0.5 text-sm font-medium text-ink">{fill(t("billing.bookedLine", locale), { date: shortDate(on, locale), what })}</p> : null;

  return (
    <Card id="plan" className="scroll-mt-20">
      <CardHeader
        action={sub ? (
          <StatusBadge
            label={enumLabel("billingSubStatus", sub.status, locale)}
            tone={billingLook(SUBSCRIPTION_LOOK, sub.status).tone}
            shape={billingLook(SUBSCRIPTION_LOOK, sub.status).shape}
          />
        ) : undefined}
      >
        <CardTitle>{t("billing.planTitle", locale)}</CardTitle>
      </CardHeader>

      <p className="text-2xl font-bold tracking-tight text-ink">{t(`plan.${plan}`, locale)}</p>
      <p className="mt-0.5 text-sm text-ink-muted">
        {t(!sub ? "billing.noSubTitle" : period === "annual" ? "billing.paidYearly" : "billing.paidMonthly", locale)}
      </p>
      {booked("plan", sub?.pending_plan_on, sub?.pending_plan
        ? [t(`plan.${sub.pending_plan}`, locale), t((sub.pending_billing_period ?? period) === "annual" ? "signup.annual" : "signup.monthly", locale)].join(", ") : null)}

      {reduced ? (
        <p className="mt-3 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-sand-900">
          {fill(t("billing.reducedNote", locale), { plan: t(`plan.${reduced}`, locale) })}
        </p>
      ) : null}

      {sub ? (
        <div className="mt-4 flex flex-col gap-1.5">
          {bought != null ? (
            <>
              <div className="h-3 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
                <div
                  className={cn("h-3 rounded-full", full ? "bg-status-due" : "bg-brand-500")}
                  style={{ width: `${Math.min(100, bought > 0 ? (used / bought) * 100 : 0)}%` }}
                />
              </div>
              <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm">
                <span className="font-semibold text-ink">{fill(t("billing.spacesInUse", locale), { used: String(used), quota: String(bought) })}</span>
                <span className={full ? "font-medium text-status-due" : "text-ink-muted"}>
                  {full ? t("billing.statSlotsFull", locale) : fill(t("billing.statSlotsFree", locale), { n: String(bought - used) })}
                </span>
              </p>
            </>
          ) : (
            <p className="text-sm font-semibold text-ink">{fill(t("billing.meteredLine", locale), { n: String(used) })}</p>
          )}
          {booked("capacity", sub.pending_quota_on, sub.pending_quota != null ? countLabel(sub.pending_quota, "billing.oneSpace", "billing.nSpaces", locale) : null)}
          {used > own ? (
            <p className="text-sm text-ink-muted">{fill(t("billing.spacesElsewhere", locale), { own: String(own), other: String(used - own) })}</p>
          ) : null}
          {hasEquipment && (equipment > 0 || extra > 0) ? (
            <p className="text-sm text-ink-muted">
              {fill(t(extra > 0 ? "billing.equipmentUseExtra" : "billing.equipmentUse", locale), {
                n: String(equipment), included: String(price?.equipment_included ?? 0), extra: String(extra),
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2 empty:hidden max-sm:[&>*]:grow">
        {sub ? (
          canChange ? (
            <>
              {plan === DONE_FOR_YOU ? null : (
                <PlanDialog
                  choices={choices} plan={plan} period={period} open={open === "plan"}
                  oldAgreement={!hasEquipment} request={request} locale={locale}
                />
              )}
              {bought != null ? (
                <DialogForm
                  trigger={t("billing.changeSpacesButton", locale)} triggerVariant="secondary" title={t("billing.changeSpacesTitle", locale)}
                  description={t("billing.seePriceFirst", locale)} closeLabel={t("ui.close", locale)} size="md" defaultOpen={open === "slots"}
                >
                  <form action={request}>
                    <input type="hidden" name="change" value="capacity" />
                    <Counts sub={sub} bought={bought} price={price} used={used} hasEquipment={hasEquipment} locale={locale} />
                    <p className="mt-4 text-sm text-ink-muted">{t("billing.slotsRule", locale)}</p>
                    {hasEquipment ? null : <p className="mt-2 text-sm text-ink-muted">{t("billing.equipmentNoTerms", locale)}</p>}
                    <DialogActions cancelLabel={t("common.cancel", locale)}>
                      <SubmitButton variant="primary">{t("billing.seeCost", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
              ) : null}
              {plan === DONE_FOR_YOU ? <Link href="/help?from=/billing" className={buttonVariants({ variant: "secondary" })}>{t("services.askLink", locale)}</Link> : null}
            </>
          ) : null
        ) : admin ? (
          <Link href={`/admin/billing?farm=${farmId}`} className={buttonVariants({ variant: "primary" })}>{t("billing.noFarmCta", locale)}</Link>
        ) : (
          <PlanDialog choices={choices} plan={plan} period={period} open={open === "plan"} asking locale={locale} />
        )}
      </div>

      {sub ? (
        <Disclosure variant="inline" summary={t("billing.spacesHow", locale)} className="mt-3">
          <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-muted">
            <p>{t(bought != null ? "billing.quotaRule" : "billing.vehiclesRule", locale)}</p>
            {hasEquipment ? <p>{fill(t("billing.changeEquipmentRule", locale), { included: String(price?.equipment_included ?? 0) })}</p> : null}
          </div>
        </Disclosure>
      ) : null}
    </Card>
  );
}

/** How many spaces to hold. The price is worked out by the engine on the next step, never here. */
function Counts({ sub, bought, price, used, hasEquipment, locale }: {
  sub: SubscriptionRow; bought: number; price: PriceRow | null; used: number; hasEquipment: boolean; locale: Lang;
}) {
  // As few as it may become: what is in use, or what the plan bills at least.
  const min = Math.max(used, price?.min_billed_slots ?? 0, 1);
  const cents = spacePeriodCents(price);
  const extra = sub.equipment_extra_quota ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <CountField
        id="spaces-full" name="full" label={t("billing.changeFullField", locale)}
        hint={fill(t(cents == null ? "billing.spaceHintPlain" : "billing.spaceHint", locale), {
          price: cents == null ? "" : perPeriod(cents, sub.billing_period, locale), used: String(used),
        })}
        value={Math.max(bought, min)} min={min} fewer={t("billing.spacesFewer", locale)} more={t("billing.spacesMore", locale)}
      />
      {hasEquipment ? (
        <CountField
          id="spaces-equipment" name="equipment_extra" label={t("billing.changeEquipmentField", locale)}
          hint={fill(t("billing.equipmentHint", locale), {
            price: perPeriod(price?.equipment_period_incl_cents ?? 0, sub.billing_period, locale), included: String(price?.equipment_included ?? 0),
          })}
          value={extra} min={extra} fewer={t("signup.equipmentFewer", locale)} more={t("signup.equipmentMore", locale)}
        />
      ) : null}
    </div>
  );
}

/** The plans side by side. For a business without a subscription the same choice becomes a question to Rapid Rise. */
function PlanDialog({ choices, plan, period, open, oldAgreement = false, asking = false, request, locale }: {
  choices: PricedPlan[];
  plan: string;
  period: BillingPeriod;
  open: boolean;
  /** From before support equipment: the same plan on today's list is a change of its own. */
  oldAgreement?: boolean;
  asking?: boolean;
  request?: Action;
  locale: Lang;
}) {
  const termOf = (p: string, on: BillingPeriod): PlanTerm | null => {
    const c = choices.find((x) => x.plan === p && x.period === on);
    if (!c) return null;
    const monthly = on === "annual" ? choices.find((x) => x.plan === p && x.period === "monthly") : undefined;
    const saves = monthly ? monthly.totalCents * 12 - c.totalCents : 0;
    return {
      total: perPeriod(c.totalCents, on, locale),
      detail: [
        fill(t("billing.spacesAt", locale), { n: String(c.spaces), price: rands(c.spaceCents) }),
        c.equipmentCents > 0 ? fill(t("billing.withEquipment", locale), { amount: rands(c.equipmentCents) }) : null,
        c.discountCents > 0 ? fill(t("billing.withDiscount", locale), { amount: rands(c.discountCents) }) : null,
      ].filter(Boolean).join(" · "),
      saves: saves > 0 ? fill(t("signup.saveAnnual", locale), { amount: rands(saves) }) : undefined,
      current: p === plan && on === period,
    };
  };
  const options: PlanOption[] = SELF_SERVICE_PLANS.map((p) => ({
    plan: p,
    name: t(`plan.${p}`, locale),
    blurb: t(`signup.blurb.${p}`, locale),
    gains: featureNames(p, plan, locale),
    loses: featureNames(plan, p, locale),
    terms: { monthly: termOf(p, "monthly"), annual: termOf(p, "annual") },
  }));
  const fields = (
    <PlanChoice
      options={options} term={period} canKeep={asking}
      list={oldAgreement ? { title: t("billing.currentListTitle", locale), note: t("billing.currentListNote", locale) } : undefined}
      words={{
        howOften: t("signup.howOften", locale), monthly: t("signup.monthly", locale), annual: t("signup.annual", locale),
        choosePlan: t("signup.choosePlan", locale), now: t("billing.planNow", locale),
        gains: t("billing.youAlsoGet", locale), loses: t("billing.youLose", locale),
      }}
    />
  );
  const ours = (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-surface-sunken px-3.5 py-3">
      <p className="min-w-0 flex-1 basis-52 text-sm text-ink">{fill(t("billing.dfyLine", locale), { plan: t(`plan.${DONE_FOR_YOU}`, locale) })}</p>
      <Link href={`/help?ask=plan&plan=${DONE_FOR_YOU}&from=/billing`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("services.askLink", locale)}</Link>
    </div>
  );
  return (
    <DialogForm
      trigger={t(asking ? "signup.choosePlan" : "billing.changePlan", locale)} triggerVariant={asking ? "primary" : "secondary"}
      title={t(asking ? "signup.choosePlan" : "billing.changePlanTitle", locale)} description={t(asking ? "billing.askPlanLead" : "billing.seePriceFirst", locale)}
      closeLabel={t("ui.close", locale)} size="md" defaultOpen={open}
    >
      {asking ? (
        // A plain address: the help page opens its own form with this in it.
        <form action="/help" method="get">
          <input type="hidden" name="ask" value="plan" />
          <input type="hidden" name="from" value="/billing" />
          {fields}
          {ours}
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary">{t("billing.askForPlan", locale)}</SubmitButton>
          </DialogActions>
        </form>
      ) : (
        <form action={request}>
          <input type="hidden" name="change" value="plan" />
          {fields}
          <p className="mt-3 text-sm text-ink-muted">{t("billing.startsNote", locale)}</p>
          {ours}
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary">{t("billing.seeCost", locale)}</SubmitButton>
          </DialogActions>
        </form>
      )}
    </DialogForm>
  );
}
