import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { enumLabel, num } from "@/lib/format";
import { rands } from "@/lib/money";
import { loadEconomics } from "@/lib/admin/economics-load";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/**
 * Customers and margin (10 December 2026): monthly recurring revenue, sign-up to paid, and for
 * each customer what was billed and paid this month against what it cost Rapid Rise directly.
 * The arithmetic is lib/admin/economics.ts; thinnest margin first, so a customer who costs more
 * than they pay is at the top.
 */
export default async function AdminEconomicsPage({ searchParams }: { searchParams: Promise<{ test?: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const withTest = (await searchParams).test === "1";
  const supabase = await createClient();
  const e = await loadEconomics(supabase, new Date(), withTest);

  const billed = e.rows.reduce((s, r) => s + r.billedThisMonthCents, 0);
  const cost = e.rows.reduce((s, r) => s + r.directCostCents, 0);
  const rate = e.trialsEnded ? Math.round((e.trialsPaid / e.trialsEnded) * 100) : null;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminEconomics.title", locale)}
        lead={t("adminEconomics.lead", locale)}
        actions={
          <Link href={withTest ? "/admin/economics" : "/admin/economics?test=1"} className={buttonVariants({ variant: "secondary" })}>
            {t(withTest ? "adminHome.hideTest" : "adminHome.showTest", locale)}
          </Link>
        }
      />

      <StatGrid columns={3}>
        <Stat size="md" label={t("adminEconomics.statMrr", locale)} value={rands(e.mrrCents)}
          delta={t("adminHome.mrrPaying", locale).replace("{n}", num(e.payingCustomers))} />
        <Stat size="md" label={t("adminEconomics.statTrial", locale)} value={rate == null ? "-" : `${rate}%`}
          delta={t("adminHome.trialToPaidOf", locale).replace("{paid}", num(e.trialsPaid)).replace("{ended}", num(e.trialsEnded))} />
        <Stat size="md" label={t("adminEconomics.statMargin", locale)} value={rands(billed - cost)} tone={billed - cost < 0 ? "overdue" : "default"}
          delta={t("adminEconomics.billedLessCost", locale).replace("{billed}", rands(billed)).replace("{cost}", rands(cost))} />
      </StatGrid>

      <Card flush>
        {e.rows.length === 0 ? (
          <p className="p-4 text-sm text-sand-600 sm:p-5">{t("adminEconomics.none", locale)}</p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminEconomics.colCustomer", locale)}</Th>
                <Th className="text-right">{t("adminEconomics.colMrr", locale)}</Th>
                <Th className="text-right">{t("adminEconomics.colBilled", locale)}</Th>
                <Th className="text-right">{t("adminEconomics.colPaid", locale)}</Th>
                <Th className="text-right">{t("adminEconomics.colCost", locale)}</Th>
                <Th className="text-right">{t("adminEconomics.colMargin", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {e.rows.map((r) => (
                <Tr key={r.farmId}>
                  <Td label={t("adminEconomics.colCustomer", locale)} className="font-medium">
                    <Link href={`/admin/farms/${r.farmId}`} className="focus-ring rounded hover:underline">{r.name}</Link>
                    {r.isTest ? <Badge className="ml-2">Test</Badge> : null}
                    {r.status ? <span className="block text-xs font-normal text-sand-500">{enumLabel("billingSubStatus", r.status, locale)}</span> : null}
                  </Td>
                  <Td label={t("adminEconomics.colMrr", locale)} className="text-right tabular-nums">{rands(r.mrrCents)}</Td>
                  <Td label={t("adminEconomics.colBilled", locale)} className="text-right tabular-nums">{rands(r.billedThisMonthCents)}</Td>
                  <Td label={t("adminEconomics.colPaid", locale)} className="text-right tabular-nums">{rands(r.paidThisMonthCents)}</Td>
                  <Td label={t("adminEconomics.colCost", locale)} className="text-right tabular-nums">{rands(r.directCostCents)}</Td>
                  <Td label={t("adminEconomics.colMargin", locale)} className={`text-right tabular-nums font-medium ${r.marginCents < 0 ? "text-status-overdue" : ""}`}>{rands(r.marginCents)}</Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </Card>
      <p className="text-xs text-sand-500">{t("adminEconomics.note", locale)}</p>
    </PageContainer>
  );
}
