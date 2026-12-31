import type { SupplierDetails } from "../supplier-menu";
import { Table, Thead, Tbody, Tr, Th, Td, PhoneLine } from "@/components/ui/table";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { readSupplierStatement } from "@/lib/statement-read";
import {
  withSupplierRunningBalance, supplierStatementTotals, supplierStatementLabel,
  supplierStatementPeriods, defaultSupplierPeriod, supplierPaymentDates,
  remittanceTotals, isoDateOrNull, SUPPLIER_AGEING_BUCKETS, EMPTY_SUPPLIER_AGEING,
  type SupplierStatementRow, type SupplierAgeing, type RemittanceRow,
} from "@/lib/supplier-statement";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { AllClear } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DownloadIcon } from "@/components/ui/icons";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { must, mustAll } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";
import { SupplierMenu, supplierError, supplierTerms } from "../supplier-menu";
import { OwedNow } from "@/components/books/owed-now";
import { ChangeDates } from "@/components/books/change-dates";
import { dateWords } from "@/components/books/date-words";
import { PeriodChips } from "@/components/books/period-chips";
import { InfoTip } from "@/components/ui/info-tip";
import { Sum, SumRow } from "@/components/ui/sum";
import { ContactButtons } from "@/components/contact-buttons";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";


/**
 * One supplier's account: what they invoiced, what has been paid, what is still owed, and
 * the remittance advice to send with the next payment (G25, migration 0502).
 *
 * /money has been able to say "you owe Bolt & Bearing R80 500" since 0460, and there was no
 * way to open that line. This is the other half: the same question the SUPPLIER asks when
 * they ring, answered from the same ledger, so the partner is not reading a figure off one
 * screen and reconstructing the history of it in a spreadsheet.
 *
 * Everything on the page comes out of SQL (`app.supplier_statement`, `app.supplier_ageing`,
 * `app.supplier_remittance`), so this page, the PDF and the CSV cannot drift from each other
 * or from what /money shows. The one thing computed here is the wording, deliberately:
 * `supplierStatementLabel` writes the lines in the reader's language, which a Postgres
 * function cannot do.
 *
 * Two limitations are stated in words rather than hidden. Amounts are GROSS, because that is
 * what leaves the bank and what the payables ageing already uses; and a due date is DERIVED
 * from the supplier's own filed terms (0491's rule, 30 days where nothing was filed) because
 * a supplier invoice does not carry one.
 */
export default async function SupplierAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  // Suppliers belong to a workshop, not a farm, a farm reading who its contractor buys
  // from, what it pays and on what terms is reading the margin behind every quote it is
  // given (F16). RLS refuses it too; this is the door, not the lock.
  if (profile.role !== "workshop") redirect("/documents");
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) redirect("/suppliers?error=not-found");
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  // Running the books here is the `books` product (0492). Denied BEFORE any query runs, so
  // a partner without it never causes the data to be read, let alone rendered.
  const gate = await checkWorkshopEntitlement("financials", profile);
  if (!gate.allowed) {
    return (
      <PageContainer>
        <UpgradeNotice
          feature="financials"
          requiredPlan={gate.requiredPlan}
          currentPlan={gate.plan}
          locale={locale}
        />
      </PageContainer>
    );
  }

  const supabase = await createClient();
  const supplierData = must(
    await supabase
      .from("suppliers")
      .select("id, name, contact_person, phone, email, address, vat_number, account_number, payment_terms_days, notes, active")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "suppliers:account",
  );

  // A guessed id, another workshop's supplier and a retracted one all land here, RLS
  // returns no row, so there is nothing to distinguish and nothing that should be.
  const supplier = supplierData as SupplierDetails | null;
  if (!supplier) redirect("/suppliers?error=not-found");

  const periods = supplierStatementPeriods();
  const fallback = defaultSupplierPeriod();
  const from = isoDateOrNull(sp.from) ?? fallback.from;
  const to = isoDateOrNull(sp.to) ?? fallback.to;

  const statementResults = await Promise.all([
    readSupplierStatement(supabase, {
      p_workshop: workshop.id, p_supplier: supplier.id, p_from: from, p_to: to,
    }),
    supabase.rpc("supplier_ageing", { p_workshop: workshop.id, p_supplier: supplier.id }),
  ]);
  mustAll(statementResults, "suppliers:statement");
  const [{ data: stmtData }, { data: agedData }] = statementResults;

  const rows = (stmtData ?? []) as SupplierStatementRow[];
  const ageing = ((agedData ?? []) as SupplierAgeing[])[0] ?? EMPTY_SUPPLIER_AGEING;
  const lines = withSupplierRunningBalance(rows);
  const totals = supplierStatementTotals(rows);

  // A remittance is keyed on the day the money left, so the days on which this supplier was
  // actually paid are the only ones for which one can exist. Offered as choices, with the
  // most recent one selected, a partner opening this after a Friday payment run wants the
  // advice for that run, not an empty form.
  const paidDates = supplierPaymentDates(rows);
  const chosenPaid = isoDateOrNull(sp.paid) ?? paidDates[0] ?? null;
  // A date typed by hand stands among them, or nothing would say which one is shown.
  const payDays = chosenPaid && !paidDates.includes(chosenPaid) ? [chosenPaid, ...paidDates] : paidDates;

  let remittance: RemittanceRow[] = [];
  if (chosenPaid) {
    const data = must(
      await supabase.rpc("supplier_remittance", {
        p_workshop: workshop.id, p_supplier: supplier.id, p_paid_on: chosenPaid,
      }),
      "suppliers:remittance",
    );
    remittance = (data ?? []) as RemittanceRow[];
  }
  const remit = remittanceTotals(remittance);

  const qs = `from=${from}&to=${to}`;
  const stmtPdf = `/api/suppliers/${supplier.id}/statement/pdf?${qs}`;
  const stmtCsv = `/api/suppliers/${supplier.id}/statement/csv?${qs}&as=xlsx`;
  const remitPdf = chosenPaid ? `/api/suppliers/${supplier.id}/remittance/pdf?paid=${chosenPaid}` : "#";
  const remitCsv = chosenPaid ? `/api/suppliers/${supplier.id}/remittance/csv?paid=${chosenPaid}&as=xlsx` : "#";

  const agreed = supplierTerms(supplier, locale);
  const terms = [supplier.payment_terms_days == null ? t("supplierStatement.termsAssumed", locale) : null, ...agreed].filter(Boolean).join(" · ");

  return (
    <PageContainer>
      <PageHeader
        title={supplier.name}
        back={{ href: "/suppliers", label: t("supplierStatement.back", locale) }}
        badge={supplier.active ? null : <Badge tone="neutral">{t("supplier.inactive", locale)}</Badge>}
        meta={[supplier.contact_person, terms].filter(Boolean).join(" · ")}
        infoKey="supplierStatement"
        locale={locale}
        menu={<SupplierMenu row={supplier} locale={locale} />}
      />

      <ContactButtons phone={supplier.phone} email={supplier.email} locale={locale} />

      <Flash tone="error" message={supplierError(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      {/* What is owed, first. That is the question a supplier account is opened for; the
          ledger below is how it got there. */}
      <OwedNow
        label={t("supplierStatement.owedNow", locale)}
        hint={<>{t("supplierStatement.ageingHint", locale)}<br /><br />{t("supplierStatement.grossHint", locale)}</>}
        totalCents={ageing.total_cents}
        ages={SUPPLIER_AGEING_BUCKETS.map((b) => ({ key: b.key, label: t(`supplierStatement.age.${b.key}`, locale), cents: ageing[b.field], late: b.key !== "current" }))}
        none={t("supplierStatement.nothingOwed", locale)}
      />

      <Card data-span="full">
        <CardHeader
          action={
            <ChangeDates
              path={`/suppliers/${supplier.id}`} from={from} to={to}
              quick={periods.map((p) => ({ ...p, label: t(`supplierStatement.period.${p.key}`, locale) }))}
              words={dateWords(locale)}
            />
          }
        >
          <CardTitle>
            <span className="inline-flex items-center gap-1.5">{t("supplierStatement.ledgerTitle", locale)} <InfoTip>{t("supplierStatement.dueHint", locale)}</InfoTip></span>
          </CardTitle>
          <p className="mt-1 text-sm text-ink-muted">
            {keepWords(t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale)))}
          </p>
        </CardHeader>

        {lines.length === 0 ? (
          <AllClear
            title={t("supplierStatement.emptyTitle", locale)}
            hint={t("supplierStatement.emptyBody", locale)}
          />
        ) : (
          <>
              <Table stacked className="lg:min-w-[38rem]">
                <Thead>
                  <Tr className="text-left text-sand-500">
                    <Th className="font-medium">{t("supplierStatement.date", locale)}</Th>
                    <Th className="font-medium">{t("supplierStatement.what", locale)}</Th>
                    <Th className="font-medium">{t("supplierStatement.dueBy", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.charged", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.paid", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.balance", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {lines.map((l, i) => (
                    <Tr key={`${l.kind}-${l.expense_id ?? "opening"}-${i}`}>
                      <Td laptop label={t("supplierStatement.date", locale)} className="whitespace-nowrap text-sand-600">{shortDate(l.entry_date, locale)}</Td>
                      <Td lead label={t("supplierStatement.what", locale)}>
                        <span className="text-sand-900">{supplierStatementLabel(l, locale)}</span>
                        {l.reference ? <span className="ml-2 text-sand-500">{l.reference}</span> : null}
                        {l.category ? (
                          <span className="block text-xs text-sand-500">
                            {t(`expenseCategory.${l.category}`, locale)}
                          </span>
                        ) : null}
                        <PhoneLine>
                          {keepWords([
                            shortDate(l.entry_date, locale),
                            l.due_date ? `${t("supplierStatement.dueBy", locale)} ${shortDate(l.due_date, locale)}` : null,
                          ].filter(Boolean).join(" · "))}
                        </PhoneLine>
                        <PhoneLine>{t("supplierStatement.balance", locale)} {rands(l.balance_cents)}</PhoneLine>
                      </Td>
                      <Td laptop label={t("supplierStatement.dueBy", locale)} className="whitespace-nowrap text-sand-500">
                        {l.due_date ? shortDate(l.due_date, locale) : ""}
                      </Td>
                      <Td figure label={t("supplierStatement.charged", locale)} className="text-right tabular-nums text-sand-900">
                        {l.debit_cents ? rands(l.debit_cents) : ""}
                      </Td>
                      <Td figure label={t("supplierStatement.paid", locale)} className="text-right tabular-nums text-sand-900">
                        {l.credit_cents ? <><span aria-hidden className="lg:hidden">−</span>{rands(l.credit_cents)}</> : ""}
                      </Td>
                      <Td laptop label={t("supplierStatement.balance", locale)} className="text-right font-medium tabular-nums text-sand-900">
                        {rands(l.balance_cents)}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>

            <Sum className="mt-4 ml-auto border-t border-sand-200 pt-3 sm:max-w-sm">
              <SumRow label={t("supplierStatement.opening", locale)}>{rands(totals.openingCents)}</SumRow>
              <SumRow label={t("supplierStatement.billed", locale)}>{rands(totals.billedCents)}</SumRow>
              <SumRow label={t("supplierStatement.paidOff", locale)}>{lessRands(totals.paidCents)}</SumRow>
              <SumRow total label={t("supplierStatement.closing", locale)}>{rands(totals.closingCents)}</SumRow>
            </Sum>
            <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:grow">
              <DownloadLink href={stmtPdf} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                <DownloadIcon className="text-lg" /> {t("supplierStatement.pdf", locale)}
              </DownloadLink>
              <DownloadLink href={stmtCsv} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                <DownloadIcon className="text-lg" /> {t("supplierStatement.csv", locale)}
              </DownloadLink>
            </div>
          </>
        )}
      </Card>

      {/* The remittance. Its own card, because it is a document that goes OUT to somebody
          who will act on it, not a view of the account. */}
      <Card data-span="full">
        <CardHeader
          action={
            <DialogForm
            trigger={t("supplierStatement.otherDate", locale)}
            triggerVariant="secondary"
            triggerSize="sm"
            title={t("supplierStatement.remitDate", locale)}
            description={t("supplierStatement.remitDateHint", locale)}
            closeLabel={t("ui.close", locale)}
            size="md"
          >
            <form method="get">
              <input type="hidden" name="from" value={from} />
              <input type="hidden" name="to" value={to} />
              <DialogFields columns={1}>
                <TextField id="remit_date" name="paid" type="date" label={t("supplierStatement.remitDate", locale)} defaultValue={chosenPaid ?? ""} required />
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <Button type="submit" variant="primary">{t("supplierStatement.show", locale)}</Button>
              </DialogActions>
            </form>
            </DialogForm>
          }
        >
          <CardTitle>
            <span className="inline-flex items-center gap-1.5">{t("supplierStatement.remitTitle", locale)} <InfoTip>{t("supplierStatement.remitLead", locale)}</InfoTip></span>
          </CardTitle>
        </CardHeader>

        {/* The days this supplier was actually paid, straight off the statement's own payment
            lines. Another date is always one button away: a partner may want an advice for a
            run that falls outside the window they happen to be looking at. */}
        {payDays.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("supplierStatement.remitNoneInPeriod", locale)}</p>
        ) : (
          <PeriodChips
            label={t("supplierStatement.remitDate", locale)}
            items={payDays.map((d) => ({ key: d, href: `/suppliers/${supplier.id}?${qs}&paid=${d}`, label: shortDate(d, locale), active: d === chosenPaid }))}
          />
        )}

        {chosenPaid ? (
          remittance.length === 0 ? (
            <p className="mt-3 text-sm text-sand-500">{t("supplierStatement.remitEmpty", locale)}</p>
          ) : (
            <div className="mt-3">
              <Table stacked className="lg:min-w-[34rem]">
                <Thead>
                  <Tr className="text-left text-sand-500">
                    <Th className="font-medium">{t("supplierStatement.theirInvoice", locale)}</Th>
                    <Th className="font-medium">{t("supplierStatement.dated", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.exVat", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.vat", locale)}</Th>
                    <Th className="text-right font-medium">{t("supplierStatement.total", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {remittance.map((r) => (
                    <Tr key={r.expense_id}>
                      <Td label={t("supplierStatement.theirInvoice", locale)}>
                        <span className="text-sand-900">{r.reference ?? r.description ?? t("supplierStatement.rowBill", locale)}</span>
                        {r.reference && r.description ? (
                          <span className="block text-xs text-sand-500">{r.description}</span>
                        ) : null}
                        <PhoneLine>
                          {keepWords([shortDate(r.expense_date, locale), r.vat_cents > 0 ? `${t("supplierStatement.vat", locale)} ${rands(r.vat_cents)}` : null].filter(Boolean).join(" · "))}
                        </PhoneLine>
                      </Td>
                      <Td laptop label={t("supplierStatement.dated", locale)} className="whitespace-nowrap text-sand-600">
                        {shortDate(r.expense_date, locale)}
                      </Td>
                      <Td laptop label={t("supplierStatement.exVat", locale)} className="text-right tabular-nums text-sand-800">{rands(r.amount_cents)}</Td>
                      <Td laptop label={t("supplierStatement.vat", locale)} className="text-right tabular-nums text-sand-800">{rands(r.vat_cents)}</Td>
                      <Td figure label={t("supplierStatement.total", locale)} className="text-right font-medium tabular-nums text-sand-900">
                        {rands(r.total_cents)}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-sand-200 pt-3">
                <p className="text-sm text-sand-700">
                  {remit.bills === 1
                    ? t("supplierStatement.remitOne", locale)
                    : t("supplierStatement.remitMany", locale).replace("{n}", String(remit.bills))}{" "}
                  <span className="font-semibold tabular-nums text-sand-900">{rands(remit.totalCents)}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <DownloadLink href={remitPdf} className={buttonVariants({ variant: "primary", size: "sm" })} labels={downloadLabels(locale)}>
                    <DownloadIcon className="text-lg" /> {t("supplierStatement.remitPdf", locale)}
                  </DownloadLink>
                  <DownloadLink href={remitCsv} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                    <DownloadIcon className="text-lg" /> {t("supplierStatement.csv", locale)}
                  </DownloadLink>
                </div>
              </div>
            </div>
          )
        ) : null}
      </Card>
    </PageContainer>
  );
}
