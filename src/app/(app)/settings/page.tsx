import Link from "next/link";
import type { ReactNode } from "react";

import { errorMessage } from "@/lib/errors";
import { requireProfile, currentPlan, requireRole } from "@/lib/auth";
import { planAllows } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { companyTypes, t } from "@/lib/i18n";
import { countLabel, hourOfDay, num, quietHoursRange, vatPercent } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { setCompanyType, updateSettings } from "./actions";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { VatRateField } from "@/components/vat-rate-field";
import { SupportVisits } from "@/components/support/support-visits";
import { buttonVariants } from "@/components/ui/button";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { OWNED_FIELD } from "@/lib/settings";
import { MODULE_KEYS, moduleOn, moduleSettingKey, simpleDriverMode } from "@/lib/modules";
import { CompleteExport } from "@/components/export/complete-export";
import { downloadLabels } from "@/lib/interaction-labels";
import { Tabs } from "@/components/ui/tabs";
import { readTab } from "@/components/ui/tabs-url";
import { SETTINGS_TABS } from "@/lib/settings-tabs";

type Settings = Record<string, unknown>;

/**
 * How this farm is configured.
 *
 * == It states its settings, it is not a form ==================================
 * This screen used to be one `<form>` holding twenty-two input boxes across nine cards,
 * with a jump-to nav across the top and a sticky Save that followed you down. All three
 * of those were treatments for the same problem, which is that the page was too big to
 * take in: you could not answer "what is our VAT rate?" without reading the contents of
 * a text field, and the page looked like work outstanding rather than a record of
 * decisions already taken.
 *
 * So each group now STATES its values and carries one `Edit` button that opens just
 * that group's fields. The jump nav and the sticky Save are gone because there is
 * nothing long left to navigate or to save.
 *
 * == What that required of the action =========================================
 * `updateSettings` rebuilt the whole settings blob from the submitted form, falling
 * back to defaults for anything absent, so a three-field dialog would have reset the
 * other fifteen settings. Each dialog therefore declares the keys it owns in
 * `__fields`, and the action merges over what is stored. See `src/lib/settings.ts`.
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; tab?: string }>;
}) {
  // The business in use, as every save here writes to it. Read from the person's own profile,
  // somebody with two businesses saw the first one's settings and saved them over the other's.
  const profile = await requireRole(["owner", "manager"]);
  const homeFarmId = (await requireProfile()).farm_id;
  const locale = profile.lang;
  const sp = await searchParams;
  // The same gate the shell's "API access" nav item uses, so the link below appears
  // exactly when the nav row does.
  const { plan } = await currentPlan(profile);
  const apiAllowed = plan != null && planAllows(plan, "api_access");
  const customFieldsAllowed = plan != null && planAllows(plan, "custom_fields")
    && (profile.role === "owner" || profile.role === "manager");

  const supabase = await createClient();
  // must: a failed read stated every default (VAT rate, quiet hours) as the farm's own, and
  // the edit dialogs offered those defaults to save.
  const data = must(
    await supabase
      .from("farms")
      .select("name, settings, company_type, trading_name, reg_number, vat_number, billing_address, billing_email")
      .eq("id", profile.farm_id ?? "")
      .maybeSingle(),
    "settings:farm",
  );
  const farm = data as {
    name: string; settings: Settings; company_type: string;
    trading_name: string | null; reg_number: string | null; vat_number: string | null;
    billing_address: string | null; billing_email: string | null;
  } | null;
  const s = (farm?.settings ?? {}) as Record<string, unknown>;
  const n = (k: string, d: number) => (typeof s[k] === "number" ? (s[k] as number) : d);
  const b = (k: string) => s[k] === true;

  // Units live in the VALUE ("25 hours"), not in the label ("... (hours) 25").
  const hoursOf = (v: number) => countLabel(v, "settings.nHoursOne", "settings.nHours", locale);
  const daysOf = (v: number) => countLabel(v, "settings.nDaysOne", "settings.nDays", locale);
  // A box to type in has no unit in it, so there the label carries it.
  const inUnit = (label: string, unit: "hours" | "days" | "%") => `${label} (${unit === "%" ? unit : t(`settings.unit.${unit}`, locale)})`;
  const hourOptions = Array.from({ length: 24 }, (_, h) => (
    <option key={h} value={String(h)}>
      {hourOfDay(h, locale)}
    </option>
  ));
  const heading = (id: string, key: string) => (
    <h2 id={id} className="section-mark mt-2 text-lg font-bold tracking-tight text-ink sm:text-xl xl:[column-span:all]">
      {t(key, locale)}
    </h2>
  );
  // Under a tab that already says it, only for a screen reader.
  const quietHeading = (id: string, key: string) => <h2 id={id} className="sr-only">{t(key, locale)}</h2>;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const notSet = t("settings.notSet", locale);
  const yesNo = (on: boolean) => t(on ? "common.yes" : "common.no", locale);

  /**
   * One settings group: its values, and an Edit button that opens only its fields.
   *
   * `owns` becomes the `__fields` marker, which is what keeps this dialog from
   * resetting the eight other groups when it saves.
   */
  const group = ({
    title,
    owns,
    facts,
    fields,
    hint,
    tab,
    id,
  }: {
    title: string;
    owns: string[];
    facts: ReactNode;
    fields: ReactNode;
    hint?: string;
    /** The part of the page it is in: its save comes back there (SETTINGS_TABS). */
    tab?: string;
    /** For a link that means exactly this group. */
    id?: string;
  }) => (
    <Card id={id} className={id ? "scroll-mt-20" : undefined}>
      <CardHeader
        action={
          <DialogForm
            trigger={t("common.edit", locale)}
            triggerVariant="secondary"
            triggerSize="sm"
            title={title}
            description={hint}
            closeLabel={closeLabel}
            size="md"
          >
            <form action={updateSettings}>
              <input type="hidden" name={OWNED_FIELD} value={owns.join(" ")} />
              {tab ? <input type="hidden" name="settings_tab" value={tab} /> : null}
              <DialogFields columns={1}>{fields}</DialogFields>
              <DialogActions cancelLabel={cancelLabel}>
                <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        }
      >
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <FactList>{facts}</FactList>
    </Card>
  );

  return (
    // One column of cards up to a laptop; two from 1280px, where one narrow column left
    // most of a PC screen empty (5 November).
    <PageContainer size="narrow" flow="single" className="xl:max-w-none">
      {/* The farm's name is the quiet line, not part of the h1: "Settings, Weltevrede
          Boerdery" wrapped on a phone, and the farm switcher already names it there. */}
      <PageHeader title={t("settings.title", locale)} meta={farm?.name || undefined} infoKey="settings" locale={locale} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      {/* Five parts, a tap apart, instead of one long page (28 Dec 2026, open request 46): a save comes back to its part. */}
      <Tabs
        param="tab"
        defaultTab={readTab(sp.tab, SETTINGS_TABS)}
        tabs={[
          { key: "business", label: t("settings.tabBusiness", locale), content: (<div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          action={
            <DialogForm
              trigger={t("common.edit", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("settings.companyType", locale)}
              description={t("settings.companyTypeHint", locale)}
              closeLabel={closeLabel}
              size="md"
            >
              <form action={setCompanyType}>
                <DialogFields columns={1}>
                  <Field label={t("settings.companyType", locale)} htmlFor="company_type">
                    <Select id="company_type" name="company_type" defaultValue={farm?.company_type ?? "other"}>
                      {companyTypes.map((c) => (
                        <option key={c} value={c}>{t(`companyType.${c}`, locale)}</option>
                      ))}
                    </Select>
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancelLabel}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("settings.companyTypeNow", locale)}</CardTitle>
        </CardHeader>
        <FactList>
          <Fact label={t("settings.companyType", locale)} value={t(`companyType.${farm?.company_type ?? "other"}`, locale)} />
        </FactList>
      </Card>

      {/* The other settings screens, and what belongs to the person rather than the
          company: one card of rows with a button each. As three loose sentences under the
          company type they read as an afterthought, and were missed. */}
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.moreTitle", locale)}</CardTitle>
        </CardHeader>
        <RowList bleed>
          {/* Personal settings (language, wording, alerts) belong to the person, not the
              company. They live in Your account and preferences, which every role can open. */}
          <LinkRow href="/account" title={t("nav.account", locale)} sub={t("settings.rowAccount", locale)} />
          {/* /settings/api names Settings in its back link; this is the way there from here,
              not only from the nav. */}
          {apiAllowed ? <LinkRow href="/settings/api" title={t("nav.apiTokens", locale)} sub={t("settings.apiLink", locale)} /> : null}
          {/* The business's own asset fields (B5): owners and managers, Professional and up. */}
          {customFieldsAllowed ? <LinkRow href="/settings/fields" title={t("customFields.title", locale)} sub={t("customFields.settingsLink", locale)} /> : null}
          {/* What voice and AI cost, and the limit: money, so the owner's alone (BILLING.md 10). */}
          {profile.role === "owner" ? <LinkRow href="/settings/ai" title={t("aiUsage.title", locale)} sub={t("settings.rowAi", locale)} /> : null}
        </RowList>
      </Card>

      {/* == Money and invoices ================================================ */}
      <section aria-labelledby="settings-money" className="flex flex-col gap-4 xl:block xl:columns-2 xl:gap-4 xl:[&>*]:mb-4 xl:[&>*]:break-inside-avoid">
        {heading("settings-money", "settings.sectionMoney")}

        {/* Without these, an invoice a contractor raises against this farm is not a
            full tax invoice over R5 000 (VAT Act s20(4)) and the farm cannot claim the
            input VAT back. They go on the document, not in a settings blob, which is
            also why this group's `__fields` is what permits the billing RPC to run. */}
        {group({ tab: "business",
          // /billing sends an owner here to fill in who the invoice is made out to.
          id: "set-billing",
          title: t("settings.billingSection", locale),
          hint: t("settings.billingHint", locale),
          owns: ["trading_name", "reg_number", "vat_number", "billing_address", "billing_email"],
          facts: (
            <>
              <Fact
                label={t("settings.tradingName", locale)}
                value={farm?.trading_name || notSet}
                muted={!farm?.trading_name}
              />
              <Fact label={t("settings.regNo", locale)} value={farm?.reg_number || notSet} muted={!farm?.reg_number} />
              <Fact label={t("settings.vatNo", locale)} value={farm?.vat_number || notSet} muted={!farm?.vat_number} />
              <Fact
                label={t("settings.billingEmail", locale)}
                value={<span className="break-all">{farm?.billing_email || notSet}</span>}
                muted={!farm?.billing_email}
              />
              <Fact
                label={t("settings.billingAddress", locale)}
                value={<span className="whitespace-pre-line">{farm?.billing_address || notSet}</span>}
                muted={!farm?.billing_address}
              />
            </>
          ),
          fields: (
            <>
              <Field label={t("settings.tradingName", locale)} htmlFor="trading_name">
                <Input id="trading_name" name="trading_name" defaultValue={farm?.trading_name ?? ""} />
              </Field>
              <Field label={t("settings.regNo", locale)} htmlFor="reg_number">
                <Input id="reg_number" name="reg_number" defaultValue={farm?.reg_number ?? ""} />
              </Field>
              <Field label={t("settings.vatNo", locale)} hint={t("settings.vatNoHint", locale)} htmlFor="vat_number">
                <Input id="vat_number" name="vat_number" defaultValue={farm?.vat_number ?? ""} />
              </Field>
              <Field
                label={t("settings.billingEmail", locale)}
                hint={t("settings.billingEmailHint", locale)}
                htmlFor="billing_email"
              >
                <Input id="billing_email" name="billing_email" type="email" defaultValue={farm?.billing_email ?? ""} />
              </Field>
              <Field
                label={t("settings.billingAddress", locale)}
                hint={t("settings.billingAddressHint", locale)}
                htmlFor="billing_address"
              >
                <Textarea id="billing_address" name="billing_address" rows={2} defaultValue={farm?.billing_address ?? ""} />
              </Field>
            </>
          ),
        })}

        {group({ tab: "business",
          title: t("settings.money", locale),
          owns: ["vat_rate_bps"],
          facts: <Fact label={t("settings.vatRateShort", locale)} value={vatPercent(n("vat_rate_bps", 1500))} />,
          fields: <VatRateField defaultBps={n("vat_rate_bps", 1500)} locale={locale} />,
        })}
      </section>

      {/* == Reminders and alerts ============================================== */}
          </div>) },
          { key: "alerts", label: t("settings.tabAlerts", locale), content: (<div className="flex flex-col gap-6">
      <section aria-labelledby="settings-alerts" className="flex flex-col gap-4 xl:block xl:columns-2 xl:gap-4 xl:[&>*]:mb-4 xl:[&>*]:break-inside-avoid">
        {quietHeading("settings-alerts", "settings.sectionAlerts")}

        {group({ tab: "alerts",
          title: t("settings.thresholds", locale),
          owns: ["due_soon_hours", "due_soon_km", "due_soon_days", "stale_reading_days"],
          facts: (
            <>
              <Fact label={t("settings.dueHours", locale)} value={hoursOf(n("due_soon_hours", 25))} />
              <Fact label={t("settings.dueKm", locale)} value={t("settings.nKm", locale).replace("{n}", num(n("due_soon_km", 1000), 0))} />
              <Fact label={t("settings.dueDays", locale)} value={daysOf(n("due_soon_days", 14))} />
              <Fact label={t("settings.staleDays", locale)} value={daysOf(n("stale_reading_days", 30))} />
            </>
          ),
          fields: (
            <>
              <Field label={t("settings.dueHours", locale)} htmlFor="due_soon_hours">
                <Input id="due_soon_hours" name="due_soon_hours" type="number" inputMode="numeric" min={0} defaultValue={n("due_soon_hours", 25)} />
              </Field>
              {/* A km vehicle has its own window (open request 47): 25 km is twenty minutes for a lorry. */}
              <Field label={t("settings.dueKm", locale)} htmlFor="due_soon_km">
                <Input id="due_soon_km" name="due_soon_km" type="number" inputMode="numeric" min={0} defaultValue={n("due_soon_km", 1000)} />
              </Field>
              <Field label={t("settings.dueDays", locale)} htmlFor="due_soon_days">
                <Input id="due_soon_days" name="due_soon_days" type="number" inputMode="numeric" min={0} defaultValue={n("due_soon_days", 14)} />
              </Field>
              <Field label={inUnit(t("settings.staleDays", locale), "days")} htmlFor="stale_reading_days">
                <Input id="stale_reading_days" name="stale_reading_days" type="number" inputMode="numeric" min={0} defaultValue={n("stale_reading_days", 30)} />
              </Field>
            </>
          ),
        })}

        {group({ tab: "alerts",
          title: t("settings.expirySection", locale),
          owns: ["warranty_lead_days", "warranty_hours_lead", "licence_lead_days", "aarto_nomination_lead_days"],
          facts: (
            <>
              <Fact label={t("settings.warrantyLeadDays", locale)} value={daysOf(n("warranty_lead_days", 30))} />
              <Fact label={t("settings.warrantyHoursLead", locale)} value={hoursOf(n("warranty_hours_lead", 50))} />
              <Fact label={t("settings.licenceLeadDays", locale)} value={daysOf(n("licence_lead_days", 30))} />
              <Fact label={t("settings.aartoLeadDays", locale)} value={daysOf(n("aarto_nomination_lead_days", 14))} />
            </>
          ),
          fields: (
            <>
              <Field label={inUnit(t("settings.warrantyLeadDays", locale), "days")} htmlFor="warranty_lead_days">
                <Input id="warranty_lead_days" name="warranty_lead_days" type="number" inputMode="numeric" min={0} defaultValue={n("warranty_lead_days", 30)} />
              </Field>
              <Field label={inUnit(t("settings.warrantyHoursLead", locale), "hours")} htmlFor="warranty_hours_lead">
                <Input id="warranty_hours_lead" name="warranty_hours_lead" type="number" inputMode="numeric" min={0} defaultValue={n("warranty_hours_lead", 50)} />
              </Field>
              <Field label={inUnit(t("settings.licenceLeadDays", locale), "days")} htmlFor="licence_lead_days">
                <Input id="licence_lead_days" name="licence_lead_days" type="number" inputMode="numeric" min={0} defaultValue={n("licence_lead_days", 30)} />
              </Field>
              <Field label={inUnit(t("settings.aartoLeadDays", locale), "days")} htmlFor="aarto_nomination_lead_days">
                <Input id="aarto_nomination_lead_days" name="aarto_nomination_lead_days" type="number" inputMode="numeric" min={0} defaultValue={n("aarto_nomination_lead_days", 14)} />
              </Field>
            </>
          ),
        })}

        {group({ tab: "alerts",
          title: t("settings.fuelSection", locale),
          owns: ["fuel_anomaly_pct", "fuel_anomaly_min_history"],
          facts: (
            <>
              <Fact label={t("settings.fuelAnomalyPct", locale)} value={`${num(n("fuel_anomaly_pct", 50))}%`} />
              <Fact
                label={t("settings.fuelMinHistory", locale)}
                value={countLabel(n("fuel_anomaly_min_history", 3), "settings.nDrawsOne", "settings.nDraws", locale)}
              />
            </>
          ),
          fields: (
            <>
              <Field label={inUnit(t("settings.fuelAnomalyPct", locale), "%")} htmlFor="fuel_anomaly_pct">
                <Input id="fuel_anomaly_pct" name="fuel_anomaly_pct" type="number" inputMode="numeric" min={1} defaultValue={n("fuel_anomaly_pct", 50)} />
              </Field>
              <Field label={t("settings.fuelMinHistory", locale)} htmlFor="fuel_anomaly_min_history">
                <Input id="fuel_anomaly_min_history" name="fuel_anomaly_min_history" type="number" inputMode="numeric" min={1} defaultValue={n("fuel_anomaly_min_history", 3)} />
              </Field>
            </>
          ),
        })}

        {group({ tab: "alerts",
          title: t("settings.quietHours", locale),
          hint: t("settings.quietHint", locale),
          owns: ["quiet_hours_start", "quiet_hours_end"],
          facts: (
            <Fact
              label={t("settings.quietWindow", locale)}
              value={quietHoursRange(n("quiet_hours_start", 20), n("quiet_hours_end", 5), locale)}
              hint={t("account.quietUrgent", locale)}
            />
          ),
          fields: (
            <>
              <Field label={t("settings.quietStart", locale)} htmlFor="quiet_hours_start">
                <Select id="quiet_hours_start" name="quiet_hours_start" defaultValue={String(n("quiet_hours_start", 20))}>
                  {hourOptions}
                </Select>
              </Field>
              <Field label={t("settings.quietEnd", locale)} htmlFor="quiet_hours_end">
                <Select id="quiet_hours_end" name="quiet_hours_end" defaultValue={String(n("quiet_hours_end", 5))}>
                  {hourOptions}
                </Select>
              </Field>
            </>
          ),
        })}
      </section>

      {/* == Menus: module switches and simple mode for drivers (H9) ============ */}
      {/* One card: the full width, not half of two columns. */}
          </div>) },
          { key: "menus", label: t("settings.tabMenus", locale), content: (<div className="flex flex-col gap-6">
      <section aria-labelledby="settings-menus" className="flex flex-col gap-4">
        {quietHeading("settings-menus", "settings.sectionMenus")}

        {group({ tab: "menus",
          title: t("settings.modulesTitle", locale),
          hint: t("settings.modulesHint", locale),
          owns: [...MODULE_KEYS.map(moduleSettingKey), "simple_driver_mode"],
          facts: (
            <>
              <Fact
                label={t("settings.modulesOn", locale)}
                value={MODULE_KEYS.filter((m) => moduleOn(s, m, profile.company)).map((m) => t(`settings.module.${m}`, locale)).join(", ") || "-"}
              />
              {MODULE_KEYS.some((m) => !moduleOn(s, m, profile.company)) ? (
                <Fact
                  label={t("settings.modulesOff", locale)}
                  value={MODULE_KEYS.filter((m) => !moduleOn(s, m, profile.company)).map((m) => t(`settings.module.${m}`, locale)).join(", ")}
                />
              ) : null}
              <Fact label={t("settings.simpleDriverMode", locale)} value={yesNo(simpleDriverMode(s))} />
            </>
          ),
          fields: (
            <div className="flex flex-col">
              <p className="mb-1 text-sm font-medium text-sand-800">{t("settings.modulesShow", locale)}</p>
              {MODULE_KEYS.map((m) => (
                <Checkbox
                  key={m}
                  name={moduleSettingKey(m)}
                  defaultChecked={moduleOn(s, m, profile.company)}
                  label={t(`settings.module.${m}`, locale)}
                />
              ))}
              <p className="mb-1 mt-4 text-sm font-medium text-sand-800">{t("settings.driversTitle", locale)}</p>
              <Checkbox
                name="simple_driver_mode"
                defaultChecked={simpleDriverMode(s)}
                label={t("settings.simpleDriverMode", locale)}
              />
              <p className="mt-1 text-xs text-sand-600">{t("settings.simpleDriverModeHint", locale)}</p>
            </div>
          ),
        })}
      </section>

      {/* == Workflow and reports ============================================== */}
          </div>) },
          { key: "workflow", label: t("settings.tabWorkflow", locale), content: (<div className="flex flex-col gap-6">
      <section aria-labelledby="settings-workflow" className="flex flex-col gap-4 xl:block xl:columns-2 xl:gap-4 xl:[&>*]:mb-4 xl:[&>*]:break-inside-avoid">
        {quietHeading("settings-workflow", "settings.sectionWorkflow")}

        {group({ tab: "workflow",
          title: t("settings.workflow", locale),
          owns: ["approval_required", "cost_visible_to_operators"],
          facts: (
            <>
              <Fact label={t("settings.approvalRequired", locale)} value={yesNo(b("approval_required"))} />
              <Fact label={t("settings.costVisible", locale)} value={yesNo(b("cost_visible_to_operators"))} />
            </>
          ),
          fields: (
            <div className="flex flex-col">
              <Checkbox
                name="approval_required"
                defaultChecked={b("approval_required")}
                label={t("settings.approvalRequired", locale)}
              />
              <Checkbox
                name="cost_visible_to_operators"
                defaultChecked={b("cost_visible_to_operators")}
                label={t("settings.costVisible", locale)}
              />
            </div>
          ),
        })}

        {group({ tab: "workflow",
          title: t("settings.analyticsSection", locale),
          owns: ["repair_replace_pct", "utilisation_hours_per_day", "utilisation_km_per_day"],
          facts: (
            <>
              <Fact
                label={t("settings.repairReplacePct", locale)}
                value={t("settings.pctOfPrice", locale).replace("{n}", num(n("repair_replace_pct", 60)))}
              />
              <Fact label={t("settings.utilHoursPerDay", locale)} value={hoursOf(n("utilisation_hours_per_day", 10))} />
              <Fact
                label={t("settings.utilKmPerDay", locale)}
                value={t("settings.nKm", locale).replace("{n}", num(n("utilisation_km_per_day", 200), 0))}
              />
            </>
          ),
          fields: (
            <>
              <Field label={inUnit(t("settings.repairReplacePct", locale), "%")} htmlFor="repair_replace_pct">
                <Input id="repair_replace_pct" name="repair_replace_pct" type="number" inputMode="numeric" min={1} defaultValue={n("repair_replace_pct", 60)} />
              </Field>
              <Field label={t("settings.utilHoursPerDay", locale)} htmlFor="utilisation_hours_per_day">
                <Input id="utilisation_hours_per_day" name="utilisation_hours_per_day" type="number" inputMode="numeric" min={1} defaultValue={n("utilisation_hours_per_day", 10)} />
              </Field>
              <Field label={t("settings.utilKmPerDay", locale)} htmlFor="utilisation_km_per_day">
                <Input id="utilisation_km_per_day" name="utilisation_km_per_day" type="number" inputMode="numeric" min={1} defaultValue={n("utilisation_km_per_day", 200)} />
              </Field>
            </>
          ),
        })}

        {/* The language NEW people start in, not the owner's own (that is on /account). */}
        {group({ tab: "workflow",
          title: t("settings.language", locale),
          owns: ["default_language"],
          facts: (
            <Fact
              label={t("settings.languageFact", locale)}
              value={t(s.default_language === "en" ? "settings.english" : "settings.afrikaans", locale)}
              hint={t("settings.languageHint", locale)}
            />
          ),
          fields: (
            <Field label={t("settings.languageFact", locale)} htmlFor="default_language">
              <Select id="default_language" name="default_language" defaultValue={(s.default_language as string) ?? "af"}>
                <option value="af">{t("settings.afrikaans", locale)}</option>
                <option value="en">{t("settings.english", locale)}</option>
              </Select>
            </Field>
          ),
        })}
      </section>

          </div>) },
          { key: "records", label: t("settings.tabRecords", locale), content: (<div className="flex flex-col gap-6">
      {/* The complete export with files (20261120110000), for the owner and managers. */}
      {profile.farm_id ? (
        <Card id="export">
          <CardHeader><CardTitle>{t("exportJob.title", locale)}</CardTitle></CardHeader>
          <CompleteExport farmId={profile.farm_id} locale={locale} labels={downloadLabels(locale)} />
        </Card>
      ) : null}

      {/* Closing works on the person's own business only, so it is not offered beside another one's settings. */}
      {profile.role === "owner" && profile.farm_id === homeFarmId ? (
        <Card>
          <CardHeader><CardTitle>{t("closure.settingsLine", locale)}</CardTitle></CardHeader>
          <Link href="/close-account" className={buttonVariants({ variant: "secondary" })}>{t("closure.settingsLink", locale)}</Link>
        </Card>
      ) : null}

      {/* Rapid Rise's support visits to this farm, with the reason given: the owner's. */}
      {profile.role === "owner" && profile.farm_id ? <SupportVisits farmId={profile.farm_id} locale={locale} /> : null}
          </div>) },
        ]}
      />
    </PageContainer>
  );
}
