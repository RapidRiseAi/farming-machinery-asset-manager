import Link from "next/link";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import {
  vatPeriods, currentVatPeriod, vatIsPayable, EMPTY_VAT_RETURN,
  type VatReturn, type VatCategory,
} from "@/lib/expenses";
import { claimNeedsProof } from "@/lib/receipt-media";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AllClear } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Disclosure } from "@/components/ui/disclosure";
import { PeriodChips } from "@/components/books/period-chips";
import { DownloadIcon } from "@/components/ui/icons";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { isIsoDate } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * The VAT return (G6).
 *
 * This is the screen whose absence most directly sent a partner back to a spreadsheet.
 * Every invoice they raise here carries VAT, and until now there was no way to total it
 * for a period, so twice a year they exported everything and rebuilt the numbers
 * somewhere else, and once the numbers live somewhere else, so do the books.
 *
 * Two things it insists on, because both are how small businesses get this wrong:
 *
 *   1. The window is a REAL VAT period, not a free date range. SARS runs most vendors on
 *      two-month cycles and which two months depends on the category they registered
 *      under. A return built over the wrong pair double-counts one month and omits
 *      another, and nothing about the resulting number looks wrong.
 *   2. It is on the INVOICE basis, the VAT is declared when the invoice was issued, not
 *      when the customer paid. The page says so in words, next to the figure, because a
 *      partner who assumes otherwise under-declares and finds out two years later.
 */
export default async function VatPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect("/documents");
  const locale = profile.lang;
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  // Running the books here is the `books` product (0492). Denied BEFORE any query runs,
  // so a partner without it never causes the data to be read, let alone rendered.
  const gate = await checkWorkshopEntitlement("financials", profile);
  if (!gate.allowed) {
    return (
      <PageContainer size="narrow">
        <UpgradeNotice
          feature="financials"
          requiredPlan={gate.requiredPlan}
          currentPlan={gate.plan}
          locale={locale}
        />
      </PageContainer>
    );
  }

  const category = ((workshop as { vat_category?: string }).vat_category ?? "A") as VatCategory;
  const closed = vatPeriods(category);
  // The open period is offered first but is never the default: the default stays the one
  // about to be filed. Without it, an invoice captured today falls in no period on offer.
  const open = currentVatPeriod(category);
  const periods = [open, ...closed];
  const chosen = periods.find((p) => p.from === sp.from && p.to === sp.to);
  // A custom range only from real dates: Postgres refuses `2026-02-30`.
  const from = chosen?.from ?? (isIsoDate(sp.from) ? sp.from : closed[0].from);
  const to = chosen?.to ?? (isIsoDate(sp.to) ? sp.to : closed[0].to);
  const viewingOpen = from === open.from && to === open.to;

  const supabase = await createClient();
  const results = await Promise.all([
    supabase.rpc("partner_vat_return", { p_workshop: workshop.id, p_from: from, p_to: to }),
    readAll(() => supabase
      .from("partner_documents")
      .select("id, number, kind, status, issue_date, bill_to_name, subtotal_cents, discount_cents, vat_cents")
      .eq("workshop_id", workshop.id)
      .in("kind", ["invoice", "credit_note", "debit_note"])
      .in("status", ["sent", "part_paid", "paid", "written_off"])
      .gte("issue_date", from)
      .lte("issue_date", to)
      .is("deleted_at", null)
      .order("issue_date")),
    readAll(() => supabase
      .from("partner_expenses")
      .select("id, supplier_name, expense_date, amount_cents, vat_cents, vat_claimable, category, receipt_path")
      .gte("expense_date", from)
      .lte("expense_date", to)
      .is("deleted_at", null)
      .order("expense_date")),
  ]);
  mustAll(results, "vat:page");
  const [{ data: vatData }, { data: docData }, { data: expData }] = results;

  const vat = (((vatData ?? []) as VatReturn[])[0] ?? EMPTY_VAT_RETURN);
  const docs = (docData ?? []) as {
    id: string; number: string; kind: string; status: string; issue_date: string;
    bill_to_name: string | null; subtotal_cents: number; discount_cents: number; vat_cents: number;
  }[];
  const expenses = (expData ?? []) as {
    id: string; supplier_name: string; expense_date: string; amount_cents: number;
    vat_cents: number; vat_claimable: boolean; category: string; receipt_path: string | null;
  }[];

  // How much of the input VAT in this return has no supplier tax invoice behind it. The
  // figure is still claimed, the founder's call was to warn, not block, but this is the
  // part an auditor would disallow, so the return says so before it is filed.
  const unsupportedVat = expenses.filter(claimNeedsProof).reduce((s, e) => s + e.vat_cents, 0);

  const payable = vatIsPayable(vat);
  const netAbs = Math.abs(vat.net_vat_cents);
  const q = `from=${from}&to=${to}`;

  return (
    <PageContainer>
      <PageHeader
        title={t("vat.title", locale)}
        lead={t("vat.lead", locale)}
        meta={workshop.vat_registered === false ? undefined : t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale))}
        infoKey="vat"
        locale={locale}
      />

      {/* Not VAT registered: this whole screen is a claim they must not make. */}
      {workshop.vat_registered === false ? (
        <Card>
          <CardHeader><CardTitle>{t("vat.notRegisteredTitle", locale)}</CardTitle></CardHeader>
          <p className="text-sm text-sand-600">{t("vat.notRegisteredBody", locale)}</p>
          <Link href="/contractor/settings" className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-3 self-start`}>
            {t("vat.goToSettings", locale)}
          </Link>
        </Card>
      ) : (
        <>
          {/* Which SARS period. Chips, not a card of filled buttons: the chosen one was a
              second green primary on a screen whose one job is the amount below. */}
          <div className="flex flex-col gap-2">
            <p className="text-sm text-sand-600">
              {t("vat.periodBody", locale)}{" "}
              <Badge tone="neutral">{t(`vat.category${category === "monthly" ? "Monthly" : category}`, locale)}</Badge>
            </p>
            <PeriodChips
              label={t("vat.periodTitle", locale)}
              items={periods.map((p) => {
                const isOpen = p.from === open.from && p.to === open.to;
                return {
                  key: p.from,
                  href: `/vat?from=${p.from}&to=${p.to}`,
                  label: `${t("books.range", locale).replace("{from}", shortDate(p.from, locale)).replace("{to}", shortDate(p.to, locale))}${isOpen ? ` · ${t("vat.periodOpen", locale)}` : ""}`,
                  active: p.from === from && p.to === to,
                };
              })}
            />
            {viewingOpen ? (
              <p className="text-sm text-sand-600">{t("vat.periodOpenNote", locale)}</p>
            ) : null}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                {payable ? t("vat.owingTitle", locale) : t("vat.refundTitle", locale)}
              </CardTitle>
            </CardHeader>
            <p className="text-4xl font-bold tabular-nums text-sand-900">{rands(netAbs)}</p>
            <p className="mt-1 text-sm text-sand-600">
              {payable ? t("vat.owingBody", locale) : t("vat.refundBody", locale)}
            </p>
            <p className="mt-3 rounded-lg bg-sand-50 px-3 py-2 text-sm text-sand-600">
              {t("vat.invoiceBasis", locale)}
            </p>

            <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 border-t border-sand-200 pt-3 text-sm sm:max-w-md">
              <dt className="text-sand-600">{t("vat.standardSales", locale)}</dt>
              <dd className="text-right tabular-nums text-sand-900">{rands(vat.standard_ex_cents)}</dd>
              {vat.zero_rated_cents > 0 ? (
                <>
                  <dt className="text-sand-600">{t("vat.zeroRated", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-900">{rands(vat.zero_rated_cents)}</dd>
                </>
              ) : null}
              {vat.credits_ex_cents > 0 ? (
                <>
                  <dt className="text-sand-600">{t("vat.creditsIssued", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-900">{lessRands(vat.credits_ex_cents)}</dd>
                </>
              ) : null}
              <dt className="font-medium text-sand-800">{t("vat.outputVat", locale)}</dt>
              <dd className="text-right font-medium tabular-nums text-sand-900">{rands(vat.output_vat_cents)}</dd>

              <dt className="mt-2 text-sand-600">{t("vat.purchases", locale)}</dt>
              <dd className="mt-2 text-right tabular-nums text-sand-900">{rands(vat.input_ex_cents)}</dd>
              <dt className="font-medium text-sand-800">{t("vat.inputVat", locale)}</dt>
              <dd className="text-right font-medium tabular-nums text-sand-900">{lessRands(vat.input_vat_cents)}</dd>
              {vat.blocked_vat_cents > 0 ? (
                <>
                  <dt className="text-sand-600">{t("vat.blockedVat", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-500">{rands(vat.blocked_vat_cents)}</dd>
                </>
              ) : null}

              <dt className="mt-1 border-t border-sand-200 pt-1 font-semibold text-sand-900">
                {payable ? t("vat.netPayable", locale) : t("vat.netRefundable", locale)}
              </dt>
              <dd className="mt-1 border-t border-sand-200 pt-1 text-right font-bold tabular-nums text-sand-900">
                {rands(netAbs)}
              </dd>
            </dl>

            {/* A written-off invoice still declared its VAT. Bad-debt relief (s22) is a
                separate claim with its own conditions, so this points at it rather than
                quietly making it. */}
            {vat.written_off_vat_cents > 0 ? (
              <p className="mt-4 rounded-lg border border-sand-200 bg-sand-50 px-3 py-2 text-sm text-sand-700">
                {t("vat.badDebtNote", locale).replace("{amount}", rands(vat.written_off_vat_cents))}
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-2">
              <DownloadLink href={`/api/vat/csv?${q}`} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                <DownloadIcon /> {t("vat.downloadCsv", locale)}
              </DownloadLink>
              <DownloadLink href={`/api/vat/pdf?${q}`} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                <DownloadIcon /> {t("vat.downloadPdf", locale)}
              </DownloadLink>
            </div>
          </Card>

          {/* The lines behind the return are detail to READ (and to check before filing),
              so each list is a disclosure showing its count, not two long tables that push
              the downloads and the next period out of reach. */}
          <Disclosure summary={t("vat.salesTitle", locale)} meta={String(docs.length)}>
            {docs.length === 0 ? (
              <AllClear title={t("vat.noSales", locale)} hint={t("vat.noSalesHint", locale)} />
            ) : (
                <Table stacked className="lg:min-w-[36rem]">
                  <Thead>
                    <Tr className="text-left text-sand-500">
                      <Th className="font-medium">{t("vat.colDate", locale)}</Th>
                      <Th className="font-medium">{t("vat.colDocument", locale)}</Th>
                      <Th className="font-medium">{t("vat.colCustomer", locale)}</Th>
                      <Th className="text-right font-medium">{t("vat.colExVat", locale)}</Th>
                      <Th className="text-right font-medium">{t("vat.colVat", locale)}</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {docs.map((d) => {
                      const sign = d.kind === "credit_note" ? -1 : 1;
                      const net = sign * Math.max(0, d.subtotal_cents - Math.min(d.discount_cents, d.subtotal_cents));
                      return (
                        <Tr key={d.id}>
                          <Td label={t("vat.colDate", locale)} className="whitespace-nowrap text-sand-600">{shortDate(d.issue_date, locale)}</Td>
                          <Td label={t("vat.colDocument", locale)}>
                            <Link href={`/documents/${d.id}`} className="focus-ring rounded text-brand-ink underline-offset-2 hover:underline">
                              {d.number}
                            </Link>
                            {d.status === "written_off" ? (
                              <Badge tone="danger" className="ml-2">{t("docStatus.written_off", locale)}</Badge>
                            ) : null}
                          </Td>
                          <Td lead label={t("vat.colCustomer", locale)} className="text-sand-700">{d.bill_to_name}</Td>
                          <Td label={t("vat.colExVat", locale)} className="text-right tabular-nums text-sand-800">{rands(net)}</Td>
                          <Td label={t("vat.colVat", locale)} className="text-right tabular-nums text-sand-800">{rands(sign * d.vat_cents)}</Td>
                        </Tr>
                      );
                    })}
                  </Tbody>
                </Table>
            )}
          </Disclosure>

          <Disclosure
            summary={t("vat.purchasesTitle", locale)}
            meta={String(expenses.length)}
            defaultOpen={unsupportedVat > 0}
          >
            {unsupportedVat > 0 ? (
              <p className="mb-3 rounded-lg border border-callout-warn-edge bg-callout-warn-bg px-3 py-2 text-sm text-callout-warn-ink">
                {t("vat.unsupportedInput", locale)}{" "}
                <span className="font-semibold tabular-nums">{rands(unsupportedVat)}</span>{" "}
                {t("vat.unsupportedInputTail", locale)}
              </p>
            ) : null}
            {expenses.length === 0 ? (
              <p className="text-sm text-sand-600">
                {t("vat.noPurchases", locale)}{" "}
                <Link href="/expenses" className="focus-ring rounded text-brand-ink underline-offset-2 hover:underline">
                  {t("vat.capturePurchases", locale)}
                </Link>
              </p>
            ) : (
                <Table stacked className="lg:min-w-[34rem]">
                  <Thead>
                    <Tr className="text-left text-sand-500">
                      <Th className="font-medium">{t("vat.colDate", locale)}</Th>
                      <Th className="font-medium">{t("expenses.colSupplier", locale)}</Th>
                      <Th className="text-right font-medium">{t("vat.colExVat", locale)}</Th>
                      <Th className="text-right font-medium">{t("vat.colVat", locale)}</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {expenses.map((e) => (
                      <Tr key={e.id}>
                        <Td label={t("vat.colDate", locale)} className="whitespace-nowrap text-sand-600">{shortDate(e.expense_date, locale)}</Td>
                        <Td lead label={t("expenses.colSupplier", locale)} className="text-sand-900">
                          {e.supplier_name}
                          <span className="block text-xs text-sand-500">{t(`expenseCategory.${e.category}`, locale)}</span>
                          {claimNeedsProof(e) ? (
                            <span className="block text-xs text-status-warn">{t("expenses.receiptMissing", locale)}</span>
                          ) : null}
                        </Td>
                        <Td label={t("vat.colExVat", locale)} className="text-right tabular-nums text-sand-800">{rands(e.amount_cents)}</Td>
                        <Td label={t("vat.colVat", locale)} className="text-right tabular-nums text-sand-800">
                          {e.vat_claimable ? rands(e.vat_cents) : <span className="text-sand-400">{rands(0)}</span>}
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
            )}
          </Disclosure>
        </>
      )}
    </PageContainer>
  );
}
