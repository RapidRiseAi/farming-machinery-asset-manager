import Link from "next/link";

import { currentFarmId, farmAllows, getFarmPlan, requireProfileHere } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { fill } from "@/lib/fill";
import { countLabel, enumLabel, shortDate, todayLocal } from "@/lib/format";
import { policyLabel, readBookValues, registerTotals } from "@/lib/depreciation";
import { setDepreciationForAll, setDepreciationPolicy } from "./actions";

import { Card, CardTitle } from "@/components/ui/card";
import { Table, Thead, Tbody, Tr, Th, Td, PhoneLine } from "@/components/ui/table";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { GetStarted } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import type { BookValueRow } from "@/lib/depreciation";
import { isIsoDate } from "@/lib/ids";
import { DownloadIcon, EditIcon } from "@/components/ui/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { SelectReveals } from "@/components/ui/select-reveals";
import { amountBox } from "@/lib/typed-number";

export const dynamic = "force-dynamic";

/**
 * The asset register: what the fleet is worth, on a date.
 *
 * == THE TWO PEOPLE WHO ASK FOR THIS ==========================================
 * The broker, once a year, wants a schedule of values to insure. The accountant wants
 * book values for the financials. Both answers were assembled by hand off an invoice
 * folder, and both are the same table.
 *
 * == THE DATE IS A FIELD, NOT TODAY ===========================================
 * Because the question is almost never about today. It is "what was this worth at the
 * year end", asked in March about the previous February. `farm_book_values` takes the
 * date, so the register is as-at whatever day is typed rather than a figure that quietly
 * drifts between asking and printing.
 *
 * == IT SAYS WHAT IT IS NOT ===================================================
 * Not a SARS capital-allowance schedule. A farmer who hands this to their accountant
 * believing it is one has been let down by a screen that did not say so, so it says so -
 * on the page, not only in the info panel.
 *
 * == WHO SEES IT ==============================================================
 * Whoever may see the purchase price, decided in the database: `farm_book_values` repeats
 * `machine_financials`' gate, so a farm that has not opened costs to its operators has not
 * opened them here either. `canViewFarmCosts` only decides whether to render words
 * explaining the empty screen instead of an empty table.
 */
export default async function AssetRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ on?: string; error?: string; saved?: string; edit?: string }>;
}) {
  const profile = await requireProfileHere();
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = await currentFarmId(profile);

  const supabase = await createClient();
  // The register is Professional analytics (`tco`, 20261104220000); `farm_book_values`
  // refuses a lower plan too, so this decides what to say rather than what is read.
  const allowed = await farmAllows(farmId, "tco", profile);
  if (!allowed) {
    return (
      <PageContainer>
        <PageHeader
          title={t("depreciation.title", locale)}
          lead={t("depreciation.lead", locale)}
          infoKey="assetRegister"
          locale={locale}
          back={{ href: "/reports", label: t("reports.title", locale) }}
        />
        <UpgradeNotice
          feature="tco"
          requiredPlan="professional"
          currentPlan={farmId ? await getFarmPlan(farmId) : null}
          locale={locale}
          canUpgrade={profile.role === "owner"}
        />
      </PageContainer>
    );
  }
  const canSeeCosts = await canViewFarmCosts(supabase, farmId);

  const on = isIsoDate(sp.on) ? sp.on : undefined;
  const rows = canSeeCosts ? await readBookValues(supabase, farmId, on) : [];
  const totals = registerTotals(rows);
  // The farm day, not UTC: before 02:00 in South Africa UTC is still on yesterday.
  const asAt = on ?? todayLocal();
  // Only the owner and a manager may set a policy. The database refuses anybody else
  // inside `set_machine_depreciation`, so this decides whether to render a control that
  // would be refused rather than deciding anything about the data.
  const canSetPolicy = profile.role === "owner" || profile.role === "manager";
  // `?edit=<machine>` still works as a deep link: it opens that row's dialog on arrival.
  const editId = sp.edit && canSetPolicy ? sp.edit : null;

  const header = (
    <PageHeader
      title={t("depreciation.title", locale)}
      lead={t("depreciation.lead", locale)}
      infoKey="assetRegister"
      locale={locale}
      back={{ href: "/reports", label: t("reports.title", locale) }}
      menu={rows.length > 0 ? (
        <DownloadLink
          href={`/reports/assets/register.csv?as=xlsx${on ? `&on=${on}` : ""}`}
          labels={downloadLabels(locale)}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <DownloadIcon aria-hidden /> {t("reports.csv", locale)}
        </DownloadLink>
      ) : undefined}
    />
  );

  if (!canSeeCosts) {
    return (
      <PageContainer size="wide">
        {header}
        <GetStarted
          title={t("depreciation.deniedTitle", locale)}
          hint={t("depreciation.deniedBody", locale)}
        />
      </PageContainer>
    );
  }

  const machineName = (r: BookValueRow) => (r.reg_no ? `${r.name} · ${r.reg_no}` : r.name);

  /** How it loses value. Each answer asks only for its own figures; "does not" asks for none. */
  const howFields = (id: string, r?: BookValueRow) => (
    <SelectReveals
      label={t("depreciation.fieldMethod", locale)}
      id={`dp-method-${id}`}
      name="method"
      defaultValue={r?.method ?? "straight_line"}
      panels={{
        straight_line: (
          <Field label={t("depreciation.fieldYears", locale)} htmlFor={`dp-years-${id}`}>
            <Input
              id={`dp-years-${id}`}
              name="years"
              inputMode="decimal"
              max={100}
              defaultValue={r?.life_months != null ? Math.round((r.life_months / 12) * 100) / 100 : ""}
            />
          </Field>
        ),
        reducing_balance: (
          <Field label={t("depreciation.fieldRate", locale)} htmlFor={`dp-rate-${id}`} hint={t("depreciation.fieldRateHint", locale)}>
            <Input id={`dp-rate-${id}`} name="rate" inputMode="decimal" max={100} defaultValue={r?.rate_bps != null ? r.rate_bps / 100 : ""} />
          </Field>
        ),
        ...(r
          ? {
              "straight_line reducing_balance": (
                <DialogFields>
                  <Field label={t("depreciation.fieldResidual", locale)} htmlFor={`dp-residual-${id}`} hint={t("depreciation.fieldResidualHint", locale)}>
                    <Input id={`dp-residual-${id}`} name="residual" inputMode="decimal" defaultValue={amountBox(r.residual_value_cents)} />
                  </Field>
                  <Field label={t("depreciation.fieldStart", locale)} htmlFor={`dp-start-${id}`} hint={t("depreciation.fieldStartHint", locale)}>
                    <Input id={`dp-start-${id}`} name="start" type="date" defaultValue={r.start_date ?? ""} />
                  </Field>
                </DialogFields>
              ),
            }
          : {}),
      }}
    >
      {r ? <option value="none">{t("depreciation.methodNone", locale)}</option> : null}
      <option value="straight_line">{t("depreciation.methodStraight", locale)}</option>
      <option value="reducing_balance">{t("depreciation.methodReducing", locale)}</option>
    </SelectReveals>
  );

  // One pop-up per row: it used to open BELOW the table via ?edit=, a scroll away from the tap.
  const howDialog = (r: BookValueRow) => (
    <DialogForm
      trigger={<EditIcon aria-hidden />}
      triggerLabel={fill(t("depreciation.policyFor", locale), { machine: machineName(r) })}
      triggerVariant="icon"
      title={fill(t("depreciation.policyFor", locale), { machine: machineName(r) })}
      closeLabel={t("ui.close", locale)}
      size="md"
      defaultOpen={editId === r.machine_id}
    >
      <form action={setDepreciationPolicy} className="flex flex-col gap-4">
        <input type="hidden" name="machine_id" value={r.machine_id} />
        {howFields(r.machine_id, r)}
        <DialogActions cancelLabel={t("depreciation.cancel", locale)}>
          <SubmitButton>{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  const today = asAt === todayLocal();
  const missing = rows.filter((r) => r.purchase_price_cents == null).length;

  return (
    <PageContainer size="wide">
      {header}
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("depreciation.saved", locale) : undefined} />

      {rows.length === 0 ? (
        <GetStarted
          title={t("depreciation.emptyTitle", locale)}
          hint={t("depreciation.emptyBody", locale)}
        />
      ) : (
        <>
          {/* One answer, and the day it is for: the question is almost never about today ("what was it worth at the year
              end?", asked in March), so the date stands beside the amount it changes. */}
          <Card data-span="full">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-8">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink-muted">
                  {today ? t("depreciation.worthToday", locale) : fill(t("depreciation.worthOn", locale), { date: shortDate(asAt, locale) })}
                </p>
                <p className="mt-1 break-words text-3xl font-bold tracking-tight tabular-nums text-ink">{rands(totals.book)}</p>
                <p className="mt-1 text-sm text-ink-muted">
                  {totals.depreciated
                    ? fill(t("depreciation.costLine", locale), { cost: rands(totals.cost), off: rands(totals.depreciated) })
                    : fill(t("depreciation.costLineNone", locale), { cost: rands(totals.cost) })}
                </p>
              </div>
              <form className="flex items-end gap-2 md:w-80 md:shrink-0">
                <Field label={t("depreciation.asAt", locale)} htmlFor="asat" className="min-w-0 flex-1">
                  <Input id="asat" name="on" type="date" defaultValue={asAt} />
                </Field>
                <SubmitButton variant="secondary">{t("depreciation.recalculate", locale)}</SubmitButton>
              </form>
            </div>
            {/* The register's own to-do list. A vehicle nobody said anything about counts at what it cost, which quietly
                overstates the whole; one without a price is not counted at all. */}
            {totals.undecided > 0 || missing > 0 ? (
              <div className="mt-4 flex flex-col gap-3 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm leading-relaxed text-callout-warn-ink sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  {totals.undecided > 0 ? <p>{countLabel(totals.undecided, "depreciation.undecidedOne", "depreciation.undecidedMany", locale)}</p> : null}
                  {missing > 0 ? <p>{countLabel(missing, "depreciation.noPriceOne", "depreciation.noPriceMany", locale)}</p> : null}
                </div>
                {canSetPolicy && totals.undecided > 0 ? (
                  <DialogForm
                    trigger={totals.undecided === 1 ? t("depreciation.setOne", locale) : fill(t("depreciation.setAll", locale), { n: String(totals.undecided) })}
                    triggerVariant="secondary"
                    triggerSize="sm"
                    title={t("depreciation.setAllTitle", locale)}
                    description={countLabel(totals.undecided, "depreciation.setAllHintOne", "depreciation.setAllHint", locale)}
                    closeLabel={t("ui.close", locale)}
                    size="md"
                  >
                    <form action={setDepreciationForAll} className="flex flex-col gap-4">
                      {howFields("all")}
                      <DialogActions cancelLabel={t("depreciation.cancel", locale)}>
                        <SubmitButton>{t("common.save", locale)}</SubmitButton>
                      </DialogActions>
                    </form>
                  </DialogForm>
                ) : null}
              </div>
            ) : null}
          </Card>

          <Card flush>
            <div className="p-4 pb-0 sm:p-5 sm:pb-0">
              <CardTitle>{t("depreciation.listTitle", locale)}</CardTitle>
            </div>
            {/* A table here: this one is read at a desk beside an insurance schedule and its columns are compared down the page. */}
            <Table stacked>
              <Thead>
                <Tr>
                  <Th>{t("depreciation.colMachine", locale)}</Th>
                  <Th>{t("depreciation.colPolicy", locale)}</Th>
                  <Th className="text-right">{t("depreciation.colCost", locale)}</Th>
                  <Th className="text-right">{t("depreciation.colWrittenOff", locale)}</Th>
                  <Th className="text-right">{t("depreciation.colBook", locale)}</Th>
                  {canSetPolicy ? <Th><span className="sr-only">{t("common.actions", locale)}</span></Th> : null}
                </Tr>
              </Thead>
              <Tbody>
                {rows.map((r) => {
                  const policy = policyLabel(r);
                  const priced = r.purchase_price_cents != null;
                  // A way to lose value needs a day to count from.
                  const noDay = priced && r.method !== "none" && !r.start_date;
                  const how = [
                    ...(priced ? [fill(t(policy.key, locale), policy.vars)] : []),
                    ...(noDay ? [t("depreciation.needsDay", locale)] : []),
                  ].join(" · ");
                  // Worth what it cost: on a phone the cost beside the value would be the same figure twice.
                  const asBought = !r.depreciated_cents && r.book_value_cents === r.purchase_price_cents;
                  return (
                    <Tr key={r.machine_id}>
                      <Td label={t("depreciation.colMachine", locale)}>
                        <Link
                          href={`/machines/${r.machine_id}`}
                          className="focus-ring rounded font-medium text-brand-ink hover:underline"
                        >
                          {machineName(r)}
                        </Link>
                        <span className="block text-sm text-ink-muted">
                          {[
                            enumLabel("machineType", r.type, locale),
                            ...(r.purchase_date ? [fill(t("depreciation.boughtOn", locale), { date: shortDate(r.purchase_date, locale) })] : []),
                          ].join(" · ")}
                        </span>
                        {!priced ? <PhoneLine>{t("depreciation.noPrice", locale)}</PhoneLine> : null}
                        {priced && r.method !== "none" ? <PhoneLine>{how}</PhoneLine> : null}
                      </Td>
                      <Td laptop label={t("depreciation.colPolicy", locale)} className={cn("text-sm", r.method === "none" && "text-ink-muted")}>{how || "-"}</Td>
                      <Td laptop={asBought} label={t("depreciation.colCost", locale)} className="text-right tabular-nums">
                        {r.purchase_price_cents != null ? rands(r.purchase_price_cents) : "-"}
                      </Td>
                      <Td laptop={asBought} label={t("depreciation.colWrittenOff", locale)} className="text-right tabular-nums text-ink-muted">
                        {r.depreciated_cents ? rands(r.depreciated_cents) : "-"}
                      </Td>
                      <Td figure label={t("depreciation.colBook", locale)} className="text-right font-semibold tabular-nums">
                        {r.book_value_cents != null ? rands(r.book_value_cents) : "-"}
                      </Td>
                      {canSetPolicy ? <Td corner className="text-right">{howDialog(r)}</Td> : null}
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </Card>

          {/* On the page and not only behind the (i): somebody is about to email this to their accountant. */}
          <p className="text-sm leading-relaxed text-ink-muted">{t("depreciation.notTaxNote", locale)}</p>
        </>
      )}
    </PageContainer>
  );
}
