import { errorMessage } from "@/lib/errors";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { companyTypes, t } from "@/lib/i18n";
import { PLANS } from "@/lib/entitlements";
import { adminOnboardCustomer, createFarm } from "./actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { MIN_BILLED_SLOTS, PLAN_PRICING } from "@/lib/entitlements";
import { SelectField, TextField } from "@/components/ui/field";
import { Badge, StatusBadge, type StatusLook } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DateText } from "@/components/ui/date-text";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { PlusIcon } from "@/components/ui/icons";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { num, todayLocal } from "@/lib/format";
import { farmHealth, type HealthLevel } from "@/lib/admin/farm-health";
import { wordsFound } from "@/lib/search-words";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { FilterBar } from "@/components/ui/filter-bar";

const HEALTH_TONE: Record<HealthLevel, "ok" | "warning" | "danger"> = { healthy: "ok", watch: "warning", risk: "danger" };

type FarmRow = { id: string; name: string; plan: string; status: string; created_at: string; is_test: boolean };

const planLabel = (p: string): string => t(`plan.${p}`, "en");

// Status is shape + word + colour, never colour alone.
const statusLook = (s: string): StatusLook =>
  s === "active"
    ? { tone: "ok", shape: "dot" }
    : s === "trial"
      ? { tone: "info", shape: "half" }
      : s === "suspended"
        ? { tone: "warning", shape: "triangle" }
        : { tone: "danger", shape: "square" };
const statusWord = (s: string): string => {
  const words = s.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export default async function AdminFarmsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; created?: string; q?: string }>;
}) {
  // The profile was discarded here, so this page had no locale to translate with.
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();

  // The month as it is here: worked out from the server's clock, it began two hours late.
  const monthStart = `${todayLocal().slice(0, 7)}-01T00:00:00+02:00`;
  // Counted by the database, one row per farm: counting rows here stopped at the API's
  // thousandth machine, user or job card across the whole platform (20261013090000).
  // last_seen (20261209210000) is the last change of ANY kind, not only a job card or fault.
  type Activity = { farm_id: string; machines: number; active_users: number; jobs_this_month: number; last_activity: string | null; last_seen: string | null };
  type SignIns = { farm_id: string | null; workshop_id: string | null; people: number; signed_in_7d: number };
  const results = await Promise.all([
    readAll(() => supabase.from("farms").select("id, name, plan, status, created_at, is_test").order("created_at", { ascending: false })),
    readAll<Activity>(() => supabase.rpc("admin_farm_activity", { p_month_start: monthStart }), { key: "farm_id" }),
    supabase.rpc("admin_people_signins"),
  ]);
  // A failed read showed "No farms yet", or every farm with 0 machines and no activity.
  mustAll(results, "admin-farms:list");
  const [{ data: fData }, { data: aData }, { data: sData }] = results;
  const signInsBy = new Map(((sData as SignIns[] | null) ?? []).filter((r) => r.farm_id).map((r) => [r.farm_id as string, r]));
  const farms = (fData as FarmRow[] | null) ?? [];
  // Test farms (the click-through farm the automatic checks sign in to) are listed, so they
  // can be opened, but are not customers and stay out of the count (20261014110000).
  const customers = farms.filter((f) => !f.is_test).length;
  const tests = farms.length - customers;
  const wanted = (sp.q ?? "").trim();
  const search = wanted ? new URLSearchParams({ q: wanted }).toString() : "";
  const shown = wanted ? farms.filter((f) => wordsFound(wanted, [f.name, planLabel(f.plan), statusWord(f.status)])) : farms;
  const real = shown.filter((f) => !f.is_test);
  const test = shown.filter((f) => f.is_test);

  const activity = new Map(((aData as Activity[] | null) ?? []).map((a) => [a.farm_id, a]));
  const lastSeenBy = new Map(
    [...activity].flatMap(([id, a]) => { const at = a.last_seen ?? a.last_activity; return at ? [[id, at] as const] : []; }),
  );
  const daysAgo = (iso?: string) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

  const newFarm = (
    <DialogForm
      trigger="New empty business"
      triggerVariant="secondary"
      title="New empty business"
      description="It has no subscription, no invoice and no owner yet: invite its owner from its page once it exists. For somebody who is going to pay, use Set up a customer."
      closeLabel={t("ui.close", "en")}
      size="md"
    >
      <form action={createFarm}>
        <DialogFields columns={1}>
          <TextField name="name" id="farm-name" label="Business name" required autoComplete="off" />
          <SelectField name="plan" id="farm-plan" label="Plan" defaultValue="essential">
            {PLANS.map((p) => (
              <option key={p} value={p}>{planLabel(p)}</option>
            ))}
          </SelectField>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", "en")}>
          <SubmitButton>Create business</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  // A quoted customer, set up in one step: farm, pending subscription and first invoice
  // (no trial), and the owner's invitation (20261105100000). Plans with a list price only.
  const onboard = (
    <DialogForm
      trigger="Set up a customer"
      triggerIcon={<PlusIcon />}
      title="Set up a quoted customer"
      description={`Creates the business, raises its first invoice and invites the owner. No trial: they sign in, pay by card or EFT, then use FLEETWISE. At least ${MIN_BILLED_SLOTS} spaces for vehicles.`}
      closeLabel={t("ui.close", "en")}
      size="md"
    >
      <form action={adminOnboardCustomer}>
        <RequestIdInput action="admin:onboard" />
        <DialogFields columns={1}>
          <TextField name="name" id="onboard-name" label="Business name" required autoComplete="off" />
          <SelectField name="company_type" id="onboard-type" label="Kind of business" defaultValue="other">
            {companyTypes.map((c) => (
              <option key={c} value={c}>{t(`companyType.${c}`, "en")}</option>
            ))}
          </SelectField>
          <SelectField name="plan" id="onboard-plan" label="Plan" defaultValue="essential">
            {PLANS.filter((p) => PLAN_PRICING[p].perVehicleMonthlyCents != null).map((p) => (
              <option key={p} value={p}>{planLabel(p)}</option>
            ))}
          </SelectField>
          <SelectField name="billing_period" id="onboard-period" label="Billing" defaultValue="monthly">
            <option value="monthly">Monthly</option>
            <option value="annual">Yearly (ten months)</option>
          </SelectField>
          <TextField name="slots" id="onboard-slots" label="Spaces for vehicles" type="number" inputMode="numeric" min={MIN_BILLED_SLOTS} defaultValue={String(MIN_BILLED_SLOTS)} required />
          <TextField name="owner_name" id="onboard-owner-name" label="Owner's name" required autoComplete="off" />
          <TextField name="owner_email" id="onboard-owner-email" label="Owner's email" type="email" required autoComplete="off" />
          <SelectField name="language" id="onboard-language" label="Owner's language" defaultValue="af">
            <option value="af">Afrikaans</option>
            <option value="en">English</option>
          </SelectField>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", "en")}>
          <SubmitButton>Set up and invite</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  const row = (f: FarmRow) => {
    const last = lastSeenBy.get(f.id);
    const quietDays = daysAgo(last);
    const a = activity.get(f.id);
    const signIns = signInsBy.get(f.id);
    // Sign-ins are counted for real accounts only, so a test business falls back to the people on it: it read
    // "Only one person on it" with six.
    const people = signIns?.people ?? a?.active_users ?? 0;
    const health = farmHealth({
      status: f.status,
      machines: a?.machines ?? 0,
      people,
      signedIn7d: signIns?.signed_in_7d ?? (f.is_test ? people : 0),
      jobsThisMonth: a?.jobs_this_month ?? 0,
      daysQuiet: quietDays,
    });
    const machines = a?.machines ?? 0;
    const jobs = a?.jobs_this_month ?? 0;
    return (
      <LinkRow
        key={f.id}
        href={`/admin/farms/${f.id}`}
        title={f.name}
        sub={[
          planLabel(f.plan),
          `${num(machines)} vehicle${machines === 1 ? "" : "s"}`,
          jobs > 0 ? `${num(jobs)} job card${jobs === 1 ? "" : "s"} this month` : null,
        ].filter(Boolean).join(" · ")}
        meta={signIns ? `${num(signIns.signed_in_7d)} of ${num(signIns.people)} people signed in this week` : `${num(people)} ${people === 1 ? "person" : "people"}`}
        figure={last ? <DateText value={last} locale="en" format="relative" /> : "Never"}
        figureNote="last used"
        badges={
          <>
            {f.status !== "active" ? <StatusBadge {...statusLook(f.status)} label={statusWord(f.status)} /> : null}
            {health && health.level !== "healthy" ? (
              <Badge tone={HEALTH_TONE[health.level]}>
                {[t(`adminHealth.level.${health.level}`, locale), health.reasons[0] ? t(`adminHealth.reason.${health.reasons[0]}`, locale) : null].filter(Boolean).join(": ")}
              </Badge>
            ) : health ? <Badge tone="ok">{t("adminHealth.level.healthy", locale)}</Badge> : null}
          </>
        }
      />
    );
  };

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminHome.navClients", locale)}
        meta={farms.length > 0 ? `${num(customers)} customer${customers === 1 ? "" : "s"}${tests > 0 ? `, plus ${num(tests)} test` : ""}` : undefined}
        lead="Every business on FLEETWISE. Open one to change its plan or status, or to help it in support mode."
        actions={<>{onboard}{newFarm}</>}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.created ? t("admin.farmCreated", locale) : undefined} />

      {farms.length > 8 || wanted ? (
        <FilterBar
          path="/admin/farms"
          search={search}
          groups={[]}
          filtersLabel={t("filters.filters", locale)}
          clearLabel={t("filters.clear", locale)}
          searchField={{ label: "Find a customer", clearLabel: t("common.clearSearch", locale) }}
        />
      ) : null}

      {farms.length === 0 ? (
        <EmptyState title="No customers yet" hint="Set one up with its plan, its first invoice and its owner in one step." />
      ) : shown.length === 0 ? (
        <NoMatches title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearHref="/admin/farms" clearLabel={t("empty.clearFilters", locale)} />
      ) : (
        <>
          {real.length ? <RowList>{real.map(row)}</RowList> : null}
          {test.length ? (
            <section className="flex flex-col gap-3">
              <ListHeading count={test.length}>Test businesses</ListHeading>
              <RowList>{test.map(row)}</RowList>
            </section>
          ) : null}
        </>
      )}
    </PageContainer>
  );
}
