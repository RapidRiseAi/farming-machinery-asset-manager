import Link from "next/link";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { accessibleFarms, checkEntitlement, currentFarmId, effectiveFarmRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { ReportFaultDialog } from "@/components/report-fault-dialog";
// Import from specific modules (not the barrel) so this Server Component stays
// free of the kit's client chunk, see src/components/ui/README.md.
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { cn } from "@/components/ui/cn";
import { Flash } from "@/components/ui/flash";
import { GetStarted } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { MachinesIcon, PlusIcon } from "@/components/ui/icons";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { lastReadingLine, greeting } from "@/lib/format";
import { weekdayDayMonth } from "@/lib/month-names";
import { SETTING_NUMBERS } from "@/lib/settings";
import { MODULE_KEYS, moduleOn } from "@/lib/modules";
import { soft } from "@/lib/supabase/must";
import { loadDashData, type DashMachine } from "@/lib/dashboard/data";
import { computeWidget } from "@/lib/dashboard/compute";
import { defaultLayout } from "@/lib/dashboard/defaults";
import { normalizeLayout } from "@/lib/dashboard/schema";
import type { LayoutItem } from "@/lib/dashboard/layout";
import { WIDGETS, WIDGET_BY_TYPE, widgetBlock, type SourceKey, type WidgetAccess } from "@/lib/dashboard/widgets";
import { WidgetBody } from "@/components/dashboard/widget-body";
import { CustomiseButton, DashboardGrid, type CatalogEntry, type WidgetFrameInfo } from "@/components/dashboard/dashboard-grid";
import { AttentionList } from "./attention";
import { recordDashboardReading, recordDashboardReadings, saveDashboardLayout } from "./actions";
import { buildAttention } from "@/lib/dashboard/attention";
import { SetupCard } from "@/components/setup/setup-card";
import { setupProgress, teamSize } from "@/lib/setup-progress";
import { DeniedNote } from "@/components/denied-note";

/** The stale-meters dialog is one field per machine; past this it stops being quick. */
const STALE_FORM_MAX = 12;

const SAVED_KEYS: Record<string, string> = {
  reading: "dashboard.readingsSaved",
  readings: "dashboard.readingsSaved",
};

/** The attention list and the header's count read these on every board. */
const ALWAYS: SourceKey[] = ["machines", "service", "faults", "jobCards", "licences", "fines"];

/**
 * The dashboard: a board of widgets each person arranges for themselves, starting from
 * the FLEETWISE board (lib/dashboard/defaults.ts).
 *
 * It is a window onto the other screens, never the only place a number lives: every
 * widget links to the page that shows what it counted (lib/dashboard/widgets.ts). The
 * server reads only what the widgets on the board need, renders each widget's body, and
 * hands the bodies to the grid, which owns only the arrangement.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; denied?: string }>;
}) {
  const sp = await searchParams;
  // Dashboard is a Professional+ feature (FR-19.2). Deny server-side for under-plan
  // farms, the KPI data below is never fetched or rendered; an upgrade prompt shows.
  const gate = await checkEntitlement("dashboard");
  const profile = gate.profile;
  const locale = profile.lang;
  // A contractor (workshop role) has no single "farm", their home is the aggregated
  // contractor dashboard (F12c), not this farm-centric one.
  if (profile.role === "workshop") redirect("/contractor");
  // Without it the vehicle list is the first screen (standardHomeFor): a locked page was the
  // first thing an owner on that plan saw after signing in (30 Dec 2026).
  if (!gate.allowed) redirect(sp.denied ? "/machines?denied=1" : "/machines");
  const supabase = await createClient();
  // Multi-site (F7): every widget reads the farm the person is acting in. rr_admin
  // (farmId null) keeps its all-farms view, on the FLEETWISE board, not customisable.
  const farmId = await currentFarmId(profile);
  const role = farmId ? ((await effectiveFarmRole(farmId, profile)) ?? profile.role) : profile.role;
  const isBoss = role === "owner" || role === "manager" || role === "rr_admin";
  const [costsVisible, farms, farmRes, tco, fuel, aarto, savedRes] = await Promise.all([
    farmId ? canViewFarmCosts(supabase, farmId) : Promise.resolve(profile.role === "rr_admin"),
    accessibleFarms(profile),
    farmId ? supabase.from("farms").select("name, settings").eq("id", farmId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    checkEntitlement("tco", profile),
    checkEntitlement("fuel", profile),
    checkEntitlement("aarto", profile),
    farmId
      ? supabase.from("dashboard_layouts").select("layout").eq("user_id", profile.id).eq("farm_id", farmId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const farmRow = farmRes.data as { name: string; settings: Record<string, unknown> | null } | null;
  const settings = farmRow?.settings ?? {};
  // A board that cannot be read is not a reason to show nothing: the FLEETWISE board.
  soft(savedRes, "dashboard:layout");

  const access: WidgetAccess = {
    costs: costsVisible,
    features: { tco: tco.allowed, fuel: fuel.allowed, aarto: aarto.allowed },
    modules: Object.fromEntries(MODULE_KEYS.map((m) => [m, moduleOn(settings, m)])),
  };
  const defaults = defaultLayout(role, access);
  const saved = savedRes.data ? normalizeLayout((savedRes.data as { layout: unknown }).layout) : null;
  const items: LayoutItem[] = saved ?? defaults;

  const blockOf = (item: LayoutItem) => {
    const def = WIDGET_BY_TYPE.get(item.type);
    return def ? widgetBlock(def, access) : "plan";
  };
  const needed = new Set<SourceKey>(ALWAYS);
  for (const item of items) if (!blockOf(item)) for (const s of WIDGET_BY_TYPE.get(item.type)!.sources) needed.add(s);
  if (!aarto.allowed) needed.delete("fines");
  if (access.modules.tyres) needed.add("tyres");
  const data = await loadDashData(supabase, farmId, needed);

  const staleSetting = settings.stale_reading_days;
  const staleDays = typeof staleSetting === "number" && Number.isFinite(staleSetting) && staleSetting > 0
    ? Math.round(staleSetting)
    : SETTING_NUMBERS.stale_reading_days;
  const attention = buildAttention(data, locale, aarto.allowed);
  const active = data.machines.filter((m) => m.status !== "retired" && m.status !== "sold");
  const metered = active
    .filter((m) => m.meter_type !== "none")
    .sort((a, b) => (a.current_reading_date ?? "").localeCompare(b.current_reading_date ?? "") || a.name.localeCompare(b.name));
  const lastReadingText = (m: DashMachine) =>
    lastReadingLine(m.current_reading, m.meter_type, m.current_reading_date, locale) ?? t("dashboard.noReadingYet", locale);

  // == Widget bodies ===========================================================
  const contents: Record<string, ReactNode> = {};
  const frames: Record<string, WidgetFrameInfo> = {};
  for (const item of items) {
    const def = WIDGET_BY_TYPE.get(item.type)!;
    const block = blockOf(item);
    frames[item.id] = {
      title: item.settings.title || t(`dash.w.${item.type}.title`, locale),
      href: def.href(item.settings),
      locked: block ? t(`dash.locked.${block}`, locale) : undefined,
    };
    if (block) continue;
    if (item.type === "attention") {
      contents[item.id] = <AttentionList groups={attention.groups} locale={locale} />;
      continue;
    }
    const computed = computeWidget(item.type, item.settings, data, { locale, staleDays });
    if (!computed) continue;
    const writeDown = item.type === "stale_meters" && computed.kind === "list" && computed.rows.length > 0;
    // What a widget of h rows has for its body: 72 px a row and 16 between, less its padding and its title.
    const room = item.h * 88 - 16 - 78 - (writeDown ? 48 : 0);
    const body = <WidgetBody type={item.type} settings={item.settings} data={computed} href={frames[item.id].href} room={room} locale={locale} />;
    contents[item.id] = writeDown && computed.kind === "list" ? (
      <div className="flex h-full min-h-0 flex-col gap-2">
        <div className="min-h-0 flex-1">{body}</div>
        <StaleReadingsDialog machines={metered.filter((m) => computed.rows.some((r) => r.key === m.id))} lastReadingText={lastReadingText} locale={locale} />
      </div>
    ) : body;
  }
  const catalog: CatalogEntry[] = WIDGETS.map((w) => {
    const block = widgetBlock(w, access);
    return { type: w.type, category: w.category, blocked: block ? t(`dash.locked.${block}`, locale) : null };
  });

  // == Header ==================================================================
  const now = data.now;
  // Only a one-farm account is told its farm's name here; with more, the switcher says it.
  const farmName = farms.length > 1 ? null : farmRow?.name ?? null;
  // Same rule as /faults: the bosses and the mechanic report on any machine, an operator on their own.
  const reportMachines = active
    .filter((m) => role !== "operator" || m.assigned_operator_id === profile.id)
    .map((m) => ({ id: m.id, name: m.name }));
  const canReport = ["rr_admin", "owner", "manager", "mechanic", "operator"].includes(role) && reportMachines.length > 0;

  // == Set-up progress ========================================================
  const setup = isBoss && farmId && !settings.setup_card_dismissed_at && active.length > 0
    ? setupProgress(settings, { machines: data.machines.length, plans: data.service.length, users: await teamSize(supabase, farmId) })
    : null;

  const savedKey = sp.saved ? (SAVED_KEYS[sp.saved] ?? "ui.saved") : null;
  const headerActions = (
    <>
      {metered.length > 0 ? (
        <DialogForm
          trigger={t("dashboard.quickCaptureHours", locale)}
          triggerVariant="secondary"
          triggerIcon={<MachinesIcon />}
          title={t("dashboard.quickCaptureHours", locale)}
          description={t("dashboard.readingDialogHint", locale)}
          closeLabel={t("ui.close", locale)}
          size="md"
        >
          <form action={recordDashboardReading}>
            <RequestIdInput action="readings:dashboard" />
            <DialogFields columns={1}>
              <Field label={t("dashboard.readingMachine", locale)} htmlFor="dash-reading-machine" required>
                <Select id="dash-reading-machine" name="machine_id" defaultValue={metered[0]?.id} required>
                  {metered.map((m) => (
                    <option key={m.id} value={m.id}>{m.name} · {lastReadingText(m)}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("dashboard.readingValue", locale)} htmlFor="dash-reading-value" required>
                <Input id="dash-reading-value" name="reading" type="number" inputMode="decimal" min={0} step="0.1" required />
              </Field>
            </DialogFields>
            <DialogActions cancelLabel={t("common.cancel", locale)}>
              <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
      ) : null}
      {/* On a phone and a tablet the tab bar's centre button already reports a fault, so
          this shows only where there is no tab bar, and opens the form right here. */}
      {canReport ? (
        <div className="hidden lg:block">
          <ReportFaultDialog
            machines={reportMachines}
            redirectTo="/dashboard?saved=fault"
            locale={locale}
            trigger={t("dashboard.quickReportProblem", locale)}
            title={t("dashboard.quickReportProblem", locale)}
            triggerIcon={<PlusIcon />}
          />
        </div>
      ) : null}
      {/* Customising is rare, so on a phone it waits at the foot of the board (5 Dec 2026). */}
      {farmId && active.length > 0 ? <div className="hidden lg:block"><CustomiseButton locale={locale} /></div> : null}
    </>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={greeting(profile.name, now, locale)}
        infoKey="dashboard"
        locale={locale}
        // State before controls (5 Dec 2026): the date above the greeting, then one status line
        // with a dot that is amber when something needs you and green when nothing does.
        eyebrow={<><span className="capitalize">{weekdayDayMonth(now, locale)}</span>{farmName ? <> · {farmName}</> : null}</>}
        meta={
          <span className={cn("inline-flex items-center gap-2", attention.total > 0 ? "font-medium text-ink" : "")}>
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", attention.total > 0 ? "bg-status-due" : "bg-status-ok")} />
            {attention.total === 0
              ? t("dashboard.nothingNeedsYouSub", locale)
              : attention.total === 1
                ? t("dashboard.oneThingNeedsYou", locale)
                : t("dashboard.thingsNeedYou", locale).replace("{n}", String(attention.total))}
          </span>
        }
        actions={headerActions}
      />

      <DeniedNote denied={sp.denied} role={role} locale={locale} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={savedKey ? t(savedKey, locale) : undefined} />

      {setup ? <SetupCard setup={setup} from="/dashboard" locale={locale} /> : null}

      {active.length === 0 ? (
        <GetStarted
          icon={<MachinesIcon />}
          title={t("dashboard.noMachinesTitle", locale)}
          hint={t("dashboard.noMachinesHint", locale)}
          action={isBoss ? (
            <Link href="/machines/new" className={buttonVariants({ variant: "primary" })}>
              <PlusIcon className="text-lg" />
              {t("dashboard.noMachinesAdd", locale)}
            </Link>
          ) : undefined}
          secondaryAction={isBoss ? (
            <Link href="/onboarding" className={buttonVariants({ variant: "secondary" })}>{t("dashboard.setupOpen", locale)}</Link>
          ) : undefined}
        />
      ) : (
        <DashboardGrid
          initial={items}
          defaults={defaults}
          contents={contents}
          frames={frames}
          catalog={catalog}
          canEdit={!!farmId}
          save={saveDashboardLayout}
          locale={locale}
        />
      )}
      {farmId && active.length > 0 ? <div className="flex justify-center lg:hidden"><CustomiseButton locale={locale} quiet /></div> : null}
    </PageContainer>
  );
}

/** Stale meters: the names on the widget, and one dialog to write the numbers down. */
function StaleReadingsDialog({
  machines, lastReadingText, locale,
}: { machines: DashMachine[]; lastReadingText: (m: DashMachine) => string; locale: Lang }) {
  if (machines.length === 0) return null;
  return (
    <DialogForm
      trigger={t("dashboard.recordReadings", locale)}
      triggerVariant="secondary"
      title={t("dashboard.recordReadings", locale)}
      description={t("dashboard.recordReadingsHint", locale)}
      closeLabel={t("ui.close", locale)}
    >
      <form action={recordDashboardReadings}>
        <RequestIdInput action="readings:dashboard-batch" />
        <DialogFields columns={2}>
          {machines.slice(0, STALE_FORM_MAX).map((m) => (
            <Field key={m.id} label={m.name} htmlFor={`dash-stale-${m.id}`} hint={lastReadingText(m)}>
              <Input id={`dash-stale-${m.id}`} name={`reading:${m.id}`} type="number" inputMode="decimal" min={0} step="0.1" />
            </Field>
          ))}
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
