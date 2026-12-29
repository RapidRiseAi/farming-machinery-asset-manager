
import { checkEntitlement, requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { num, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { Badge } from "@/components/ui/badge";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { EmptyState } from "@/components/ui/empty-state";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit-button";
import { importStatement, markFillChecked } from "./actions";
import { LinkRow, ListHeading, ROW_SURFACE, RowList } from "@/components/ui/link-row";
import { ShowMore } from "@/components/ui/show-more";
import { FileInput } from "@/components/ui/file-input";

/** A fuel card statement, checked against the fleet. Owners and managers only. */
export const dynamic = "force-dynamic";

type Fill = {
  id: string;
  occurred_at: string;
  card_ref: string;
  vehicle_ref: string | null;
  machine_id: string | null;
  driver_ref: string | null;
  merchant: string | null;
  litres: number;
  amount_cents: number;
  flags: string[];
  checked_at: string | null;
};

export default async function FuelCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; added?: string; skipped?: string }>;
}) {
  const profile = await requireRole(["owner", "manager"]);
  const sp = await searchParams;
  const locale = profile.lang;
  const farmId = profile.farm_id ?? "";

  const gate = await checkEntitlement("fuel");
  if (!gate.allowed) {
    return (
      <PageContainer>
        <PageHeader title={t("fuelCards.title", locale)} />
        <UpgradeNotice feature="fuel" requiredPlan={gate.requiredPlan} currentPlan={gate.plan} locale={locale} />
      </PageContainer>
    );
  }

  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("fuel_card_transactions")
      .select("id, occurred_at, card_ref, vehicle_ref, machine_id, driver_ref, merchant, litres, amount_cents, flags, checked_at")
      .eq("farm_id", farmId)
      .order("occurred_at", { ascending: false })
      .limit(500),
    supabase.from("machines").select("id, name").eq("farm_id", farmId).limit(2000),
  ]);
  mustAll(results, "fuel-cards:page");
  const [{ data: fillData }, { data: machineData }] = results;
  const fills = (fillData ?? []) as Fill[];
  const names = new Map(((machineData ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]));

  const waiting = (f: Fill) => f.flags.length > 0 && !f.checked_at;
  const toCheck = fills.filter(waiting);
  const others = fills.filter((f) => !waiting(f));
  const vehicle = (f: Fill) => (f.machine_id ? names.get(f.machine_id) : f.vehicle_ref) ?? t("fuelCards.flag.unknown_vehicle", locale);
  const facts = (f: Fill) => [shortDate(f.occurred_at, locale), `${num(Number(f.litres))} ${t("fuel.litresShort", locale)}`, f.merchant].filter(Boolean).join(" · ");
  const spent = fills.reduce((sum, f) => sum + Number(f.amount_cents), 0);
  const added = sp.added != null ? Number.parseInt(sp.added, 10) : null;
  const skipped = sp.skipped != null ? Number.parseInt(sp.skipped, 10) : 0;

  const bringIn = (
    <DialogForm trigger={t("fuelCards.bringIn", locale)} triggerVariant="primary" title={t("fuelCards.bringIn", locale)}
      description={t("fuelCards.bringInHint", locale)} closeLabel={t("ui.close", locale)} size="md">
      <form action={importStatement}>
        <DialogFields columns={1}>
          <Field label={t("fuelCards.file", locale)} htmlFor="fc_file">
            <FileInput id="fc_file" name="file" chooseLabel={t("upload.chooseFile", locale)} accept=".csv,text/csv" required />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton>{t("fuelCards.import", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("fuelCards.title", locale)}
        lead={t("fuelCards.lead", locale)}
        back={{ href: "/fuel", label: t("fuelCards.back", locale) }}
        actions={bringIn}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash
        inline
        tone="success"
        message={added != null && Number.isFinite(added)
          ? t("fuelCards.imported", locale).replace("{added}", String(added)).replace("{skipped}", String(Number.isFinite(skipped) ? skipped : 0))
          : undefined}
      />

      {fills.length === 0 ? (
        <EmptyState title={t("fuelCards.emptyTitle", locale)} hint={t("fuelCards.emptyHint", locale)} />
      ) : (
        <>
          <StatGrid columns={3}>
            <Stat label={t("fuelCards.statFills", locale)} value={num(fills.length)} size="md" />
            <Stat label={t("fuelCards.statSpent", locale)} value={rands(spent)} size="md" />
            <Stat label={t("fuelCards.statCheck", locale)} value={num(toCheck.length)} tone={toCheck.length > 0 ? "overdue" : "default"} size="md" />
          </StatGrid>
          {toCheck.length > 0 ? (
            <section className="flex flex-col gap-3">
              <ListHeading>{t("fuelCards.statCheck", locale)}</ListHeading>
              <RowList>
                {toCheck.map((f) => (
                  <li key={f.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 break-words font-semibold text-ink">{vehicle(f)}</p>
                        <p className="shrink-0 font-semibold tabular-nums text-ink">{rands(Number(f.amount_cents))}</p>
                      </div>
                      <p className="mt-0.5 break-words text-sm text-ink-muted">{facts(f)}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {f.flags.map((flag) => <Badge key={flag} tone="warning" wrap>{t(`fuelCards.flag.${flag}`, locale)}</Badge>)}
                      </div>
                    </div>
                    <form action={markFillChecked}>
                      <input type="hidden" name="id" value={f.id} />
                      <SubmitButton variant="secondary" size="sm" fullWidth>{t("fuelCards.markChecked", locale)}</SubmitButton>
                    </form>
                  </li>
                ))}
              </RowList>
            </section>
          ) : null}
          {others.length > 0 ? (
            <section className="flex flex-col gap-3">
              <ListHeading>{t(toCheck.length > 0 ? "fuelCards.others" : "fuelCards.statFills", locale)}</ListHeading>
              <ShowMore
                more={others.length > 5}
                label={t("fuelCards.showAll", locale).replace("{n}", num(others.length))}
                region={t("fuelCards.statFills", locale)}
                className={ROW_SURFACE}
              >
                {others.map((f) => (
                  <LinkRow
                    key={f.id}
                    title={vehicle(f)}
                    figure={rands(Number(f.amount_cents))}
                    sub={facts(f)}
                    // Something looked wrong and somebody has been over it: said once, not flag by flag.
                    badges={f.flags.length > 0 ? <Badge tone="neutral">{t("fuelCards.checked", locale)}</Badge> : undefined}
                  />
                ))}
              </ShowMore>
            </section>
          ) : null}
        </>
      )}
    </PageContainer>
  );
}
