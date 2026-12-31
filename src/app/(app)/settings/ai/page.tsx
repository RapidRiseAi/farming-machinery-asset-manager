import { currentFarmId, requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { num, shortDate } from "@/lib/format";
import { aiResult } from "@/lib/ai-usage/results";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Checkbox } from "@/components/ui/checkbox";
import {
  acceptWhatsappCharges,
  linkOpenAiKey,
  recheckOpenAiKey,
  removeOpenAiKey,
  setFarmAiLimit,
  setFarmAiSwitches,
  setMemberAiLimit,
} from "./actions";
import { EditIcon } from "@/components/ui/icons";
import { RowList } from "@/components/ui/link-row";
import { Fact, FactList } from "@/components/ui/facts";
import { Disclosure } from "@/components/ui/disclosure";
import { amountBox } from "@/lib/typed-number";

export const dynamic = "force-dynamic";

/**
 * AI and voice, for the farm's owner (docs/AI_USAGE.md): what this month has cost, by
 * person; the monthly limit at which voice and AI pause; AI help and voice on or off for
 * the farm; and the farm's own OpenAI key.
 *
 * Owner and Rapid Rise only, like billing (docs/BILLING.md section 10): `requireRole`
 * bounces everyone else, and ai_farm_usage refuses anyone who is not the farm's billing
 * admin, so a manager typing the URL gets neither the screen nor the data. Every change
 * is a dialog; the page itself carries no form fields.
 */

type Person = {
  user_id: string;
  name: string;
  voice_seconds: number;
  ai_requests: number;
  billed_cents: number;
  limit_cents: number | null;
};

type Usage = {
  month: string;
  /** The customer's chosen limit (20261118120200); null when nobody has chosen one. */
  budget: { chosen_cents: number; source: "owner" | "migrated" | "rapid_rise"; chosen_at: string } | null;
  time_zone: string;
  resets_at: string;
  sites: number;
  whatsapp: { billing_on: boolean; accepted_at: string | null; terms_version: string | null; messages: number; billed_cents: number };
  limit_cents: number;
  max_limit_cents: number;
  has_paid: boolean;
  billed_cents: number;
  held_cents: number;
  settings: { ai_enabled: boolean; voice_enabled: boolean; own_key_fallback: "pause" | "platform" } | null;
  key: { hint: string; status: "active" | "invalid" | "no_quota"; checked_at: string } | null;
  people: Person[];
  months: { month: string; billed_cents: number }[];
};

const cents = (value: number) => rands(Math.round(value));
const minutes = (seconds: number) => num(Math.round(Number(seconds) / 6) / 10, 1);

export default async function AiSettingsPage({ searchParams }: { searchParams: Promise<{ ai?: string }> }) {
  // For a farm-side person, requireRole checks the role on the SELECTED farm and returns
  // the profile with that farm in farm_id, so this page and its actions (requireAiAdmin,
  // currentFarmId) always act on the same farm, for owners of several farms too.
  const profile = await requireRole(["owner", "rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = profile.role === "rr_admin" ? await currentFarmId(profile) : profile.farm_id;
  const header = <PageHeader title={t("aiUsage.title", locale)} lead={t("aiUsage.lead", locale)} locale={locale} back={profile.role === "owner" ? { href: "/settings", label: t("nav.settings", locale) } : undefined} />;
  const result = aiResult(sp.ai);
  const flash = result ? (
    <Flash tone={result.tone} message={t(`aiUsage.result.${result.code}`, locale)} clearParams={["ai"]} />
  ) : null;

  if (!farmId) {
    return (
      <PageContainer>
        {header}
        <Card><p className="text-sm text-sand-700">{t("aiUsage.noFarm", locale)}</p></Card>
      </PageContainer>
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ai_farm_usage", { p_farm: farmId });
  if (error || !data) {
    return (
      <PageContainer>
        {header}
        <Card><p className="text-sm text-sand-700">{t("aiUsage.unavailable", locale)}</p></Card>
      </PageContainer>
    );
  }
  const usage = data as Usage;
  const settings = usage.settings ?? { ai_enabled: true, voice_enabled: true, own_key_fallback: "pause" as const };
  const committed = Number(usage.billed_cents) + Number(usage.held_cents);
  const share = usage.limit_cents > 0 ? Math.min(1, committed / usage.limit_cents) : 1;
  const paused = committed >= usage.limit_cents;
  const status = !settings.ai_enabled && !settings.voice_enabled
    ? { tone: "neutral" as const, key: "aiUsage.statusOff" }
    : !usage.budget
      ? { tone: "warning" as const, key: "aiUsage.statusNotChosen" }
    : paused
      ? { tone: "warning" as const, key: "aiUsage.statusPaused" }
      : { tone: "ok" as const, key: "aiUsage.statusOn" };

  return (
    <PageContainer>
      {header}
      {flash}

      {!usage.budget ? (
        <Card tone="info">
          <CardTitle>{t("aiUsage.setupTitle", locale)}</CardTitle>
          <p className="mt-2 text-sm leading-relaxed text-sand-800">{t("aiUsage.setupBody", locale)}</p>
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <CardTitle>{t("aiUsage.thisMonth", locale)}</CardTitle>
          <Badge tone={status.tone}>{t(status.key, locale)}</Badge>
        </div>
        <StatGrid className="mt-4">
          <Stat label={t("aiUsage.spent", locale)} value={cents(committed)} valueKind="text" />
          <Stat label={t("aiUsage.limit", locale)} value={usage.budget ? cents(usage.limit_cents) : t("aiUsage.notChosen", locale)} valueKind="text" />
        </StatGrid>
        {/* No bar without a limit: nothing used of nothing drew it full and red. */}
        {usage.budget && usage.limit_cents > 0 ? <div
          className="mt-4 h-2 w-full overflow-hidden rounded-full bg-sand-100"
          role="img"
          aria-label={t("aiUsage.barLabel", locale).replace("{percent}", String(Math.round(share * 100)))}
        >
          <div className={paused ? "h-full bg-dangerSolid" : share >= 0.8 ? "h-full bg-gold-500" : "h-full bg-brand-600"} style={{ width: `${Math.round(share * 100)}%` }} />
        </div> : null}
        <p className="mt-3 text-sm text-ink-muted">
          {t("aiUsage.resetNote", locale).replace("{date}", shortDate(usage.resets_at, locale))}
          {!usage.has_paid ? ` ${t("aiUsage.trialNote", locale)}` : ""}
        </p>
        <div className="mt-4">
          <DialogForm
            trigger={t(usage.budget ? "aiUsage.changeLimit" : "aiUsage.chooseLimit", locale)}
            title={t("aiUsage.changeLimitTitle", locale)}
            description={t("aiUsage.changeLimitHelp", locale).replace("{max}", cents(usage.max_limit_cents))}
            closeLabel={t("ui.close", locale)}
            triggerVariant="secondary"
          >
            <form action={setFarmAiLimit}>
              <input type="hidden" name="farm_id" value={farmId} />
              <DialogFields>
                <Field label={t("aiUsage.limitField", locale)} htmlFor="ai-limit" required>
                  <Input id="ai-limit" name="limit" inputMode="decimal" required defaultValue={usage.budget ? amountBox(usage.limit_cents) : ""} />
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        </div>
        <Disclosure variant="inline" summary={t("aiUsage.aboutFigures", locale)} className="mt-4">
          <ul className="flex flex-col gap-2 text-sm text-ink-muted">
            <li>
              {Number(usage.held_cents) > 0
                ? t("aiUsage.heldNote", locale).replace("{held}", cents(usage.held_cents))
                : t("aiUsage.exVatNote", locale)}
            </li>
            <li>{t("aiUsage.monthNote", locale)}</li>
            {usage.sites > 1 ? <li>{t("aiUsage.sitesNote", locale).replace("{n}", String(usage.sites))}</li> : null}
            {usage.budget?.source === "migrated" ? (
              <li>{t("aiUsage.migratedNote", locale).replace("{date}", shortDate(usage.budget.chosen_at, locale))}</li>
            ) : null}
          </ul>
        </Disclosure>
      </Card>

      <Card>
        <CardTitle>{t("aiUsage.whatsappTitle", locale)}</CardTitle>
        <p className="mt-2 text-sm leading-relaxed text-sand-700">
          {!usage.whatsapp.billing_on
            ? t("aiUsage.whatsappNotBilled", locale)
            : usage.whatsapp.accepted_at
              ? t("aiUsage.whatsappAccepted", locale).replace("{date}", shortDate(usage.whatsapp.accepted_at, locale))
              : t("aiUsage.whatsappNeedsAcceptance", locale)}
        </p>
        {usage.whatsapp.messages > 0 ? (
          <p className="mt-1 text-xs leading-5 text-ink-muted">
            {t("aiUsage.whatsappMessages", locale)
              .replace("{n}", num(usage.whatsapp.messages))
              .replace("{amount}", cents(usage.whatsapp.billed_cents))}
          </p>
        ) : null}
        {usage.whatsapp.accepted_at || (usage.whatsapp.billing_on && usage.budget) ? <div className="mt-4">
          {usage.whatsapp.accepted_at ? (
            <form action={acceptWhatsappCharges}>
              <input type="hidden" name="farm_id" value={farmId} />
              <input type="hidden" name="accept" value="0" />
              <SubmitButton variant="secondary">{t("aiUsage.whatsappWithdraw", locale)}</SubmitButton>
            </form>
          ) : usage.budget ? (
            <DialogForm
              trigger={t("aiUsage.whatsappAccept", locale)}
              title={t("aiUsage.whatsappAcceptTitle", locale)}
              description={t("aiUsage.whatsappAcceptBody", locale).replace("{limit}", cents(usage.limit_cents))}
              closeLabel={t("ui.close", locale)}
              triggerVariant="secondary"
            >
              <form action={acceptWhatsappCharges}>
                <input type="hidden" name="farm_id" value={farmId} />
                <DialogFields>
                  <Checkbox name="accept" value="1" required label={t("aiUsage.whatsappAcceptField", locale)} />
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton>{t("aiUsage.whatsappAccept", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          ) : null}
        </div> : null}
      </Card>

      <Card>
        <CardTitle>{t("aiUsage.byPerson", locale)}</CardTitle>
        {usage.people.length === 0 ? (
          <p className="mt-2 text-sm text-sand-600">{t("aiUsage.nobodyYet", locale)}</p>
        ) : (
          <RowList bleed className="mt-3">
            {usage.people.map((person) => (
              <li key={person.user_id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-ink">{person.name}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {t("aiUsage.personUse", locale)
                      .replace("{requests}", num(Number(person.ai_requests), 0))
                      .replace("{minutes}", minutes(person.voice_seconds))}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-semibold text-ink">{cents(person.billed_cents)}</p>
                  {person.limit_cents !== null ? (
                    <p className="mt-0.5 text-xs leading-5 text-ink-muted">{t("aiUsage.personLimitOf", locale).replace("{limit}", cents(person.limit_cents))}</p>
                  ) : null}
                </div>
                <div className="-mr-2.5 shrink-0">
                <DialogForm
                  trigger={<EditIcon aria-hidden />}
                  triggerLabel={t("aiUsage.setPersonalLimitFor", locale).replace("{name}", person.name)}
                  title={t("aiUsage.personalLimitTitle", locale).replace("{name}", person.name)}
                  description={t("aiUsage.personalLimitHelp", locale)}
                  closeLabel={t("ui.close", locale)}
                  triggerVariant="icon"
                >
                  <form action={setMemberAiLimit}>
                    <input type="hidden" name="farm_id" value={farmId} />
                    <input type="hidden" name="user_id" value={person.user_id} />
                    <DialogFields>
                      <Field label={t("aiUsage.limitField", locale)} htmlFor={`limit-${person.user_id}`}>
                        <Input
                          id={`limit-${person.user_id}`}
                          name="limit"
                          inputMode="decimal"
                          defaultValue={amountBox(person.limit_cents)}
                        />
                      </Field>
                    </DialogFields>
                    <DialogActions cancelLabel={t("common.cancel", locale)}>
                      <SubmitButton>{t("common.save", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
                </div>
              </li>
            ))}
          </RowList>
        )}
      </Card>

      <Card>
        <CardTitle>{t("aiUsage.switchesTitle", locale)}</CardTitle>
        <p className="mt-1 text-sm leading-6 text-sand-600">{t("aiUsage.switchesHelp", locale)}</p>
        <FactList className="mt-3">
          <Fact label={t("aiUsage.aiHelp", locale)} value={<Badge tone={settings.ai_enabled ? "ok" : "neutral"}>{t(settings.ai_enabled ? "aiUsage.on" : "aiUsage.off", locale)}</Badge>} />
          <Fact label={t("aiUsage.voice", locale)} value={<Badge tone={settings.voice_enabled ? "ok" : "neutral"}>{t(settings.voice_enabled ? "aiUsage.on" : "aiUsage.off", locale)}</Badge>} />
        </FactList>
        <div className="mt-3">
          <DialogForm
            trigger={t("aiUsage.changeSwitches", locale)}
            title={t("aiUsage.switchesTitle", locale)}
            closeLabel={t("ui.close", locale)}
            triggerVariant="secondary"
          >
            <form action={setFarmAiSwitches}>
              <input type="hidden" name="farm_id" value={farmId} />
              <DialogFields>
                <Field label={t("aiUsage.aiHelp", locale)} htmlFor="ai-enabled">
                  <Select id="ai-enabled" name="ai_enabled" defaultValue={settings.ai_enabled ? "on" : "off"}>
                    <option value="on">{t("aiUsage.on", locale)}</option>
                    <option value="off">{t("aiUsage.off", locale)}</option>
                  </Select>
                </Field>
                <Field label={t("aiUsage.voice", locale)} htmlFor="voice-enabled">
                  <Select id="voice-enabled" name="voice_enabled" defaultValue={settings.voice_enabled ? "on" : "off"}>
                    <option value="on">{t("aiUsage.on", locale)}</option>
                    <option value="off">{t("aiUsage.off", locale)}</option>
                  </Select>
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        </div>
      </Card>

      <Card>
        <CardTitle>{t("aiUsage.keyTitle", locale)}</CardTitle>
        <p className="mt-1 text-sm leading-6 text-sand-600">{t("aiUsage.keyHelp", locale)}</p>
        {usage.key ? (
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-sm text-sand-800">
              <span className="font-mono">sk-...{usage.key.hint}</span>{" "}
              <Badge tone={usage.key.status === "active" ? "ok" : "warning"}>{t(`aiUsage.keyStatus.${usage.key.status}`, locale)}</Badge>
            </p>
            <p className="text-xs text-ink-muted">
              {t("aiUsage.keyChecked", locale).replace("{date}", shortDate(usage.key.checked_at, locale))}{" "}
              {t(settings.own_key_fallback === "platform" ? "aiUsage.fallbackPlatform" : "aiUsage.fallbackPause", locale)}
            </p>
            <div className="flex flex-wrap gap-2">
              <form action={recheckOpenAiKey}>
                <input type="hidden" name="farm_id" value={farmId} />
                <SubmitButton variant="secondary" size="sm">{t("aiUsage.checkKey", locale)}</SubmitButton>
              </form>
              <DialogForm
                trigger={t("aiUsage.fallbackChange", locale)}
                title={t("aiUsage.fallbackTitle", locale)}
                closeLabel={t("ui.close", locale)}
                triggerVariant="ghost"
                triggerSize="sm"
              >
                <form action={setFarmAiSwitches}>
                  <input type="hidden" name="farm_id" value={farmId} />
                  <DialogFields>
                    <Field label={t("aiUsage.fallbackTitle", locale)} htmlFor="own-key-fallback">
                      <Select id="own-key-fallback" name="own_key_fallback" defaultValue={settings.own_key_fallback}>
                        <option value="pause">{t("aiUsage.fallbackPauseOption", locale)}</option>
                        <option value="platform">{t("aiUsage.fallbackPlatformOption", locale)}</option>
                      </Select>
                    </Field>
                  </DialogFields>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton>{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
              <ConfirmDialog
                triggerLabel={t("aiUsage.removeKey", locale)}
                triggerVariant="ghost"
                triggerSize="sm"
                title={t("aiUsage.removeKeyTitle", locale)}
                intro={t("aiUsage.removeKeyHelp", locale)}
                confirmLabel={t("aiUsage.removeKey", locale)}
                cancelLabel={t("common.cancel", locale)}
                action={removeOpenAiKey}
                tone="danger"
              >
                <input type="hidden" name="farm_id" value={farmId} />
              </ConfirmDialog>
            </div>
          </div>
        ) : (
          <div className="mt-3">
            <DialogForm
              trigger={t("aiUsage.linkKey", locale)}
              title={t("aiUsage.linkKeyTitle", locale)}
              description={t("aiUsage.linkKeyHelp", locale)}
              closeLabel={t("ui.close", locale)}
              triggerVariant="secondary"
            >
              <form action={linkOpenAiKey}>
                <input type="hidden" name="farm_id" value={farmId} />
                <DialogFields>
                  <Field label={t("aiUsage.keyField", locale)} htmlFor="openai-key" required>
                    <Input id="openai-key" name="key" type="password" autoComplete="off" spellCheck={false} required placeholder="sk-..." />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton>{t("aiUsage.linkKeySave", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          </div>
        )}
      </Card>

      {usage.months.length > 0 ? (
        <Card>
          <CardTitle>{t("aiUsage.earlierMonths", locale)}</CardTitle>
          <dl className="mt-3 divide-y divide-edge-soft">
            {usage.months.map((month) => (
              <div key={month.month} className="flex items-center justify-between gap-2 py-2">
                <dt className="text-sm text-sand-800">{shortDate(month.month, locale).replace(/^\d+\s/, "")}</dt>
                <dd className="text-sm font-medium tabular-nums text-sand-900">{cents(month.billed_cents)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
    </PageContainer>
  );
}
