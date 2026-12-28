import {
  requireProfile, currentWorkshop, currentFarmId,
  checkEntitlement, checkWorkshopEntitlement, effectiveFarmRole,
} from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { readJournalSummary, type JournalSummary } from "@/lib/accounting-read";
import { must, soft } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate, num } from "@/lib/format";
import { moneyPeriods } from "@/lib/money-report";
import {
  accountName, chartFor,
  isJournalLayout, type JournalScope, type JournalLayout,
} from "@/lib/accounting";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AllClear } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Disclosure } from "@/components/ui/disclosure";
import { PeriodChips } from "@/components/books/period-chips";
import { DownloadIcon } from "@/components/ui/icons";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { LinkRow, RowList } from "@/components/ui/link-row";

export const dynamic = "force-dynamic";

/**
 * Hand the books to an accountant (FR-17.2).
 *
 * One route, two audiences, the same shape as /documents. A partner gets the journal
 * over what they invoiced, were paid and bought; a farm gets the journal over its cost
 * ledger. Which one you are is decided by your role, not by a query parameter.
 *
 * The screen leads with what is IN the file rather than a download button, because the
 * person pressing it is about to email it to somebody who will bill them for the
 * confusion. So: the totals, the per-account movement, and the whole chart of accounts
 * laid out before anything is downloaded.
 *
 * It also says, in words, that the file is a GENERIC journal and not a Sage or Xero
 * one, see the finding recorded at the top of src/lib/accounting.ts. Nobody should
 * discover that at their accountant's desk.
 */
export default async function AccountingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const sp = await searchParams;

  const scope: JournalScope = profile.role === "workshop" ? "partner" : "farm";
  const layout: JournalLayout = isJournalLayout(sp.layout) ? sp.layout : "dc";

  // Gated BEFORE any query runs, so a denied user never causes the books to be read.
  // The partner side is the `books` product (0492); the farm side is Professional+
  // (0251), the same rung the rest of the reporting sits on.
  if (scope === "partner") {
    const gate = await checkWorkshopEntitlement("financials", profile);
    if (!gate.allowed) {
      return (
        <PageContainer size="narrow">
          <UpgradeNotice feature="financials" requiredPlan={gate.requiredPlan} currentPlan={gate.plan} locale={locale} />
        </PageContainer>
      );
    }
  } else {
    const gate = await checkEntitlement("advanced_reports", profile);
    if (!gate.allowed) {
      // Only the selected farm's owner can change its plan, so only they see Billing.
      const deniedFarmId = await currentFarmId(profile);
      const deniedRole = deniedFarmId ? await effectiveFarmRole(deniedFarmId, profile) : null;
      return (
        <PageContainer size="narrow">
          <UpgradeNotice
            feature="advanced_reports"
            requiredPlan={gate.requiredPlan}
            currentPlan={gate.plan}
            locale={locale}
            canUpgrade={deniedRole === "owner"}
          />
        </PageContainer>
      );
    }
  }

  // Calendar periods, like /money: "give my accountant last month" is a calendar
  // question. The VAT screen's SARS cycles belong on the VAT screen.
  const periods = moneyPeriods();
  const chosen = periods.find((p) => p.from === sp.from && p.to === sp.to);
  const from = chosen?.from ?? periods[1].from;
  const to = chosen?.to ?? periods[1].to;

  const supabase = await createClient();
  // The totals and the per-account summary, summed in the database (20261119140000): the
  // page used to read every line of the period (up to 100,000) to show a dozen numbers.
  let summary: JournalSummary = {
    totals: { debit: 0, credit: 0, entries: 0, lines: 0, unbalanced: [], unbalancedCount: 0 },
    accounts: [],
  };
  let subjectName: string | null = null;

  if (scope === "partner") {
    const { workshop } = await currentWorkshop(profile);
    if (workshop) {
      subjectName = workshop.trading_name ?? workshop.name ?? null;
      summary = must(
        await readJournalSummary(supabase, { scope: "partner", workshopId: workshop.id, from, to }),
        "accounting:partner-journal",
      ) ?? summary;
    }
  } else {
    const farmId = await currentFarmId(profile);
    if (farmId) {
      const [journal, farmResult] = await Promise.all([
        readJournalSummary(supabase, { scope: "farm", farmId, from, to }),
        supabase.from("farms").select("name").eq("id", farmId).maybeSingle(),
      ]);
      summary = must(journal, "accounting:farm-journal") ?? summary;
      // Soft: only the name in the lead, which falls back to the generic lead.
      const farm = soft(farmResult, "accounting:farm-name");
      subjectName = (farm as { name: string } | null)?.name ?? null;
    }
  }

  const totals = summary.totals;
  const accounts = summary.accounts;
  const q = `scope=${scope}&from=${from}&to=${to}`;
  const chart = chartFor(scope);

  return (
    <PageContainer>
      <PageHeader
        title={t("accounting.title", locale)}
        leadAs="text"
        lead={
          subjectName
            ? t("accounting.leadFor", locale).replace("{name}", subjectName)
            : t("accounting.lead", locale)
        }
        meta={t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale))}
        infoKey="accounting"
        locale={locale}
      />

      <PeriodChips
        label={t("accounting.periodTitle", locale)}
        items={periods.map((p) => ({
          key: p.key,
          href: `/accounting?from=${p.from}&to=${p.to}&layout=${layout}`,
          label: t(`money.period.${p.key}`, locale),
          active: p.from === from && p.to === to,
        }))}
      />

      {/* The finding, said before anything is downloaded rather than after. Its title
          says it in one line; the why and the how are there to open, not a card of
          prose in front of the figures on every visit. */}
      <Disclosure summary={t("accounting.genericTitle", locale)}>
        <p className="text-sm text-sand-600">{t("accounting.genericBody", locale)}</p>
        <p className="mt-2 text-sm text-sand-600">{t("accounting.genericHow", locale)}</p>
      </Disclosure>

      {totals.lines === 0 ? (
        <AllClear title={t("accounting.emptyTitle", locale)} hint={t("accounting.emptyHint", locale)} />
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>{t("accounting.totalsTitle", locale)}</CardTitle></CardHeader>
            <StatGrid columns={4}>
              <Stat size="md" label={t("accounting.totalDebit", locale)} value={rands(totals.debit)} />
              <Stat size="md" label={t("accounting.totalCredit", locale)} value={rands(totals.credit)} />
              <Stat size="md" label={t("accounting.entries", locale)} value={num(totals.entries)} />
              <Stat size="md" label={t("accounting.lines", locale)} value={num(totals.lines)} />
            </StatGrid>
            {/* Should never fire. It is here because the moment it does, the person
                about to email this to an accountant is the person who needs to know. */}
            {totals.unbalanced.length > 0 ? (
              <p className="mt-3 rounded-lg border border-status-overdue/40 bg-status-overdue/10 px-3 py-2 text-sm text-sand-800">
                {t("accounting.unbalanced", locale).replace("{count}", String(totals.unbalancedCount))}
              </p>
            ) : (
              <p className="mt-3 rounded-lg bg-sand-50 px-3 py-2 text-sm text-sand-600">
                {t("accounting.balanced", locale)}
              </p>
            )}
            <p className="mt-2 text-sm text-sand-600">{t("accounting.basisNote", locale)}</p>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("accounting.byAccountTitle", locale)}</CardTitle></CardHeader>
            <RowList bleed className="lg:hidden">
              {accounts.flatMap((a) => ([["accounting.colDebit", a.debit], ["accounting.colCredit", a.credit]] as const)
                .filter(([, cents]) => cents)
                .map(([side, cents]) => (
                  <LinkRow key={`${a.key}:${side}`} title={accountName(a.key, locale)} sub={a.code} figure={rands(cents)} figureNote={t(side, locale)} />
                )))}
            </RowList>
            <div className="max-lg:hidden">
              <Table>
                <Thead>
                  <Tr>
                    <Th>{t("accounting.colAccountCode", locale)}</Th>
                    <Th>{t("accounting.colAccount", locale)}</Th>
                    <Th className="text-right">{t("accounting.colDebit", locale)}</Th>
                    <Th className="text-right">{t("accounting.colCredit", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {accounts.map((a) => (
                    <Tr key={a.key}>
                      <Td label={t("accounting.colAccountCode", locale)} className="tabular-nums text-ink-muted">{a.code}</Td>
                      <Td label={t("accounting.colAccount", locale)}>{accountName(a.key, locale)}</Td>
                      <Td label={t("accounting.colDebit", locale)} className="text-right tabular-nums">{a.debit ? rands(a.debit) : ""}</Td>
                      <Td label={t("accounting.colCredit", locale)} className="text-right tabular-nums">{a.credit ? rands(a.credit) : ""}</Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>
          </Card>
        </>
      )}

      <Card>
        <CardHeader><CardTitle>{t("accounting.downloadTitle", locale)}</CardTitle></CardHeader>
        <p className="text-sm text-sand-600">{t("accounting.layoutBody", locale)}</p>
        <div className="mt-3 grid gap-2 sm:flex sm:flex-wrap">
          <DownloadLink
            href={`/api/accounting/journal.csv?${q}&layout=dc`}
            className={buttonVariants({ variant: "primary", size: "sm" })}
            labels={downloadLabels(locale)}
          >
            <DownloadIcon /> {t("accounting.downloadDc", locale)}
          </DownloadLink>
          <DownloadLink
            href={`/api/accounting/journal.csv?${q}&layout=signed`}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
            labels={downloadLabels(locale)}
          >
            <DownloadIcon /> {t("accounting.downloadSigned", locale)}
          </DownloadLink>
          <DownloadLink
            href={`/api/accounting/chart.csv?scope=${scope}`}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
            labels={downloadLabels(locale)}
          >
            <DownloadIcon /> {t("accounting.downloadChart", locale)}
          </DownloadLink>
        </div>
      </Card>

      {/* For whoever sets up the import at the other end, once. A disclosure, not a
          twenty-row table at the foot of every visit. */}
      <Disclosure summary={t("accounting.chartTitle", locale)} meta={String(chart.length)}>
        <p className="mb-3 text-sm text-sand-600">{t("accounting.chartBody", locale)}</p>
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("accounting.colAccountCode", locale)}</Th>
                <Th>{t("accounting.colAccount", locale)}</Th>
                <Th>{t("accounting.colAccountType", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {chart.map((a) => (
                <Tr key={a.key}>
                  <Td label={t("accounting.colAccountCode", locale)} className="tabular-nums text-sand-500">{a.code}</Td>
                  <Td lead label={t("accounting.colAccount", locale)}>{accountName(a.key, locale)}</Td>
                  <Td label={t("accounting.colAccountType", locale)}>
                    <Badge tone="neutral">{t(`accounting.kind.${a.kind}`, locale)}</Badge>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
      </Disclosure>
    </PageContainer>
  );
}
