import Link from "next/link";

import { companyTypes, t } from "@/lib/i18n";
import { TERMS_VERSION, COMPANY } from "@/lib/legal";
import { deviceLocale } from "@/lib/locale";
import { errorMessage } from "@/lib/errors";
import {
  PLANS,
  perVehiclePeriodCents,
  FEATURE_MIN_PLAN,
  type Feature,
} from "@/lib/entitlements";

/**
 * What every plan includes, however cheap.
 *
 * These are the capabilities `FEATURE_MIN_PLAN` deliberately does NOT list, because they
 * are ungated, the vehicle register, QR capture, servicing, job cards and faults. They
 * are the reason somebody buys Essential at all, so leaving them off the comparison would
 * make the cheapest plan look empty.
 */
const CORE_FEATURE_KEYS = ["coreRegister", "coreServicing", "coreJobCards", "coreQr"] as const;
import { Field, SelectField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { HeroAside, SplitLayout, Tick, PublicHeading } from "@/components/public-shell";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { turnstileWidget } from "@/lib/security/turnstile";
import { PlanPicker } from "./plan-picker";
import { signupPrefill } from "./prefill";
import { mailtoHref } from "@/lib/contact";


// The public page always supplies signUp. Only the admin page binds the
// separately authenticated test action, never a search parameter or form field.
export default async function SignupForm({
  searchParams, submit, testEmail,
}: {
  searchParams: Promise<{ error?: string; quote?: string } & Record<string, string | string[] | undefined>>;
  submit: (form: FormData) => Promise<void>;
  testEmail?: string;
}) {
  const sp = await searchParams;
  // Pre-auth there is no profile to read a language from, so the device decides.
  const locale = await deviceLocale();
  // The bot check, or null while its keys are not set (then nothing renders).
  const captcha = testEmail ? null : turnstileWidget(locale);

  const options = PLANS.map((plan) => {
    return {
      plan,
      label: t(`plan.${plan}`, locale),
      blurb: t(`signup.blurb.${plan}`, locale),
      monthlyCents: perVehiclePeriodCents(plan, "monthly"),
      // The stated annual price per full space (R490 / R790 / R990), never a monthly price
      // times a number of months. Shown per YEAR, because that is what leaves the bank.
      annualCents: perVehiclePeriodCents(plan, "annual"),
    };
  });

  // The same gold tile the green panel numbers its steps with, as the website's contact page.
  const step = (nth: number, label: string) => (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-gold-500 text-sm font-bold text-accent-on-fill">
        {nth}
      </span>
      <h3 className="text-lg font-bold text-ink">{label}</h3>
    </div>
  );

  return (
    <>
      {/* The website's contact-page split: the three steps on the green, the form on cream. */}
      <SplitLayout
        formWidth="xl"
        aside={
          <HeroAside
            eyebrow={t("signup.eyebrow", locale)}
            title={t("signup.heroTitle", locale)}
            accent={t("signup.heroAccent", locale)}
            lead={t("signup.lead", locale)}
            points={[
              { icon: "1", title: t("signup.stepPlan", locale), body: t("signup.stepPlanHint", locale) },
              { icon: "2", title: t("signup.stepDetails", locale), body: t("signup.stepDetailsHint", locale) },
              { icon: "3", title: t("signup.stepPay", locale), body: t("signup.stepPayHint", locale) },
            ]}
          />
        }
      >
      <PublicHeading title={t(testEmail ? "adminBilling.testTitle" : "signup.title", locale)}>
        <span className="lg:hidden">{t("signup.lead", locale)}</span>
      </PublicHeading>

      {sp.error ? (
        <div className="mt-5">
          <Flash tone="error" message={errorMessage(sp.error, locale)} />
        </div>
      ) : null}
      {/* More than 200 full spaces: the request is with Rapid Rise (decision 39). */}
      {sp.quote === "sent" ? (
        <div className="mt-5">
          <Flash inline tone="success" message={t("signup.quoteSent", locale)} />
        </div>
      ) : null}

      <form action={submit} className="mt-6 space-y-5 sm:mt-8">
        {/* Step 1, the plan, the period and the vehicle count all move one number, so
            they belong in one box. The picker itself is untouched: its arithmetic is
            proven across 24 plan/period/count combinations. */}
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 shadow-xs sm:p-6">
          {step(1, t("signup.stepPlan", locale))}
          <div className="mt-4">
        <PlanPicker
          options={options}
          // The website's plan, period, full spaces and equipment, checked: a starting choice only.
          initial={signupPrefill(sp, options.filter((o) => o.monthlyCents != null).map((o) => o.plan))}
          // Keyed off `FEATURE_MIN_PLAN` itself so the comparison cannot advertise a
          // feature on a plan whose gate will refuse it. Labels only; the mapping is the
          // gate's.
          featureLabels={Object.fromEntries(
            (Object.keys(FEATURE_MIN_PLAN) as Feature[]).map((f) => [
              f,
              t(`signup.feat.${f}`, locale),
            ]),
          )}
          coreFeatures={CORE_FEATURE_KEYS.map((k) => t(`signup.feat.${k}`, locale))}
          askHref={mailtoHref(COMPANY.email, t("signup.askPriceSubject", locale), t("signup.askPriceBody", locale))}
          labels={{
            vehicles: t("signup.vehicles", locale),
            compareTitle: t("signup.compareTitle", locale),
            compareShow: t("signup.compareShow", locale),
            compareHide: t("signup.compareHide", locale),
            compareFeature: t("signup.compareFeature", locale),
            compareChosen: t("signup.compareChosen", locale),
            compareYes: t("signup.compareYes", locale),
            compareNo: t("signup.compareNo", locale),
            compareSwipe: t("signup.compareSwipe", locale),
            saveAnnual: t("signup.saveAnnual", locale),
            annualPerMonth: t("signup.annualPerMonth", locale),
            vehiclesHelp: t("signup.vehiclesHelp", locale),
            vehiclesFewer: t("signup.vehiclesFewer", locale),
            vehiclesMore: t("signup.vehiclesMore", locale),
            totalMonthlyNote: t("signup.totalMonthlyNote", locale),
            totalAnnualNote: t("signup.totalAnnualNote", locale),
            monthly: t("signup.monthly", locale),
            annual: t("signup.annual", locale),
            perMonth: t("signup.perMonth", locale),
            perYear: t("signup.perYear", locale),
            total: t("signup.total", locale),
            annualNote: t("signup.annualNote", locale),
            askPrice: t("signup.askPrice", locale),
            choosePlan: t("signup.choosePlan", locale),
            howOften: t("signup.howOften", locale),
            equipment: t("signup.equipment", locale),
            equipmentHelp: t("signup.equipmentHelp", locale),
            equipmentFewer: t("signup.equipmentFewer", locale),
            equipmentMore: t("signup.equipmentMore", locale),
            perAssetMonth: t("signup.perAssetMonth", locale),
            perAssetYear: t("signup.perAssetYear", locale),
            lineSpaces: t("signup.lineSpaces", locale),
            lineEquipment: t("signup.lineEquipment", locale),
            lineEquipmentExtra: t("signup.lineEquipmentExtra", locale),
            includedFree: t("signup.includedFree", locale),
            quoteNote: t("signup.quoteNote", locale),
            quoteTotal: t("signup.quoteTotal", locale),
          }}
        />

          </div>
        </section>

        {/* Step 2, who they are. On the kit's Field/Input, which carry the 48px floor,
            real labels that stay put, and `aria-invalid` wiring. The hand-rolled inputs
            this replaces used `bg-surface`, a token committed config never defined, so
            they had no background at all in production. */}
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 shadow-xs sm:p-6">
          {step(2, t("signup.stepDetails", locale))}
          <div className="mt-4 space-y-4">
            <SelectField
              name="company_type"
              id="company_type"
              label={t("signup.companyType", locale)}
              hint={t("signup.companyTypeHint", locale)}
              required
              defaultValue=""
            >
              <option value="" disabled>{t("signup.companyTypeChoose", locale)}</option>
              {companyTypes.map((c) => (
                <option key={c} value={c}>{t(`companyType.${c}`, locale)}</option>
              ))}
            </SelectField>
            <Field label={t("signup.farmName", locale)} htmlFor="farm_name" required>
              <Input id="farm_name" name="farm_name" required autoComplete="organization" />
            </Field>
            <Field label={t("signup.yourName", locale)} htmlFor="name" required>
              <Input id="name" name="name" required autoComplete="name" />
            </Field>
            <Field
              label={t("signup.email", locale)}
              htmlFor="email"
              required
              hint={t(testEmail ? "adminBilling.testEmail" : "signup.emailHint", locale)}
            >
              <Input id="email" name="email" type="email" required readOnly={!!testEmail} defaultValue={testEmail} autoComplete={testEmail ? "off" : "email"} />
            </Field>
            <Field
              label={t("signup.password", locale)}
              htmlFor="password"
              required
              hint={t("signup.passwordHint", locale)}
            >
              <PasswordInput id="password" name="password" required minLength={8} autoComplete="new-password" />
            </Field>
          </div>
        </section>

        {/* An explicit tick, not a line of small print. ECTA §43 and the Consumer
            Protection Act both want the terms available BEFORE the transaction and an
            affirmative act, and "by continuing you agree" is weaker precisely because the
            visitor need never have seen it. The links open in a new tab so a half-filled
            form is not thrown away by somebody who stops to read.

            The version travels with the form, so what gets recorded is what this page
            rendered rather than whatever is current by the time the submit lands. */}
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 shadow-xs sm:p-6">
          {step(3, t("signup.stepPay", locale))}

          {/* The three things somebody actually worries about with a card in their hand,
              next to the button rather than in small print under it. */}
          <ul className="mt-4 space-y-2">
            {(["card", "cancel", "open"] as const).map((k) => (
              <li key={k} className="flex items-start gap-2.5 text-sm text-sand-700">
                <Tick className="mt-0.5 text-status-ok" />
                <span>{t(`signup.assure.${k}`, locale)}</span>
              </li>
            ))}
          </ul>

          {/* No promo-code box (founder record of 26 October 2026): a Founding Farmer deal is
              negotiated with Rapid Rise and set on the farm by staff, never typed in here. */}

        <input type="hidden" name="terms_version" value={TERMS_VERSION} />
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-sand-200 bg-sand-50 p-4">
          <input type="checkbox" name="terms" required className="mt-1 size-5" />
          <span className="text-sm text-sand-800">
            {t("signup.termsPre", locale)}{" "}
            <a href="/terms" target="_blank" rel="noopener" className="font-medium text-brand-ink underline">
              {t("signup.termsLink", locale)}
            </a>{" "}
            {t("signup.termsAnd", locale)}{" "}
            <a href="/privacy" target="_blank" rel="noopener" className="font-medium text-brand-ink underline">
              {t("signup.privacyLink", locale)}
            </a>
            {t("signup.termsPost", locale)}
          </span>
        </label>

        {captcha ? (
          <div className="mt-4">
            <TurnstileWidget siteKey={captcha.siteKey} language={captcha.language} />
          </div>
        ) : null}

        {/* SubmitButton, not a bare button: it disables itself while the farm is being
            created, so a second tap on a slow connection cannot start a second sign-up.
            The note that sat under it repeated the three ticks above word for word. */}
        <SubmitButton fullWidth size="lg" className="mt-4" pendingText={t("signup.submitting", locale)}>
          {t(testEmail ? "adminBilling.testStart" : "signup.submit", locale)}
        </SubmitButton>
        </section>
      </form>

      <p className="mt-8 text-sm text-ink-muted">
        {t("signup.haveAccount", locale)}{" "}
        <Link href="/login" className="font-bold text-brand-ink underline underline-offset-4">
          {t("signup.signIn", locale)}
        </Link>
      </p>
      </SplitLayout>
    </>
  );
}
