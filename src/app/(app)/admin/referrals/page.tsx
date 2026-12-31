import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";
import { rands } from "@/lib/money";
import type { ReferralStatus } from "@/lib/referrals";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

type Code = { code: string; clicks: number; farm_id: string | null; workshop_id: string | null };
type Referral = {
  id: string; code: string; referrer_farm_id: string | null; referrer_workshop_id: string | null;
  referred_farm_id: string; status: ReferralStatus; void_reason: string | null; signed_up_at: string;
  rewarded_at: string | null; is_test: boolean;
};
type Credit = { referral_id: string; invoice_id: string | null; applied_cents: number | null };

const STATUS_KEY: Record<ReferralStatus, string> = {
  signed_up: "adminReferrals.statusSignedUp",
  rewarded: "adminReferrals.statusRewarded",
  void: "adminReferrals.statusVoid",
};
const STATUS_TONE: Record<ReferralStatus, "neutral" | "ok" | "warning"> = {
  signed_up: "neutral",
  rewarded: "ok",
  void: "warning",
};

/**
 * Referrals (20261210100000), for Rapid Rise: every link opened, every business that signed up
 * through one, whether it paid, and where each 10% reward went. The referrer sees only that
 * someone joined; Rapid Rise sees who. Test accounts are left out unless asked for.
 */
export default async function AdminReferralsPage({ searchParams }: { searchParams: Promise<{ test?: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const withTest = (await searchParams).test === "1";
  const supabase = await createClient();

  const results = await Promise.all([
    supabase.from("referral_codes").select("code, clicks, farm_id, workshop_id").limit(5000),
    supabase
      .from("referrals")
      .select("id, code, referrer_farm_id, referrer_workshop_id, referred_farm_id, status, void_reason, signed_up_at, rewarded_at, is_test")
      .order("signed_up_at", { ascending: false })
      .limit(1000),
    supabase.from("referral_credits").select("referral_id, invoice_id, applied_cents").limit(5000),
  ]);
  mustAll(results, "admin-referrals:reads");
  const codes = (results[0].data ?? []) as Code[];
  const all = (results[1].data ?? []) as Referral[];
  const credits = (results[2].data ?? []) as Credit[];
  const rows = all.filter((r) => withTest || !r.is_test);

  // Names and bill numbers, read by id.
  const farmIds = [...new Set(rows.flatMap((r) => [r.referrer_farm_id, r.referred_farm_id]).filter((x): x is string => !!x))];
  const shopIds = [...new Set(rows.map((r) => r.referrer_workshop_id).filter((x): x is string => !!x))];
  const invoiceIds = [...new Set(credits.map((c) => c.invoice_id).filter((x): x is string => !!x))];
  const names = await Promise.all([
    farmIds.length ? supabase.from("farms").select("id, name").in("id", farmIds) : Promise.resolve({ data: [], error: null }),
    shopIds.length ? supabase.from("workshops").select("id, name, trading_name").in("id", shopIds) : Promise.resolve({ data: [], error: null }),
    invoiceIds.length ? supabase.from("billing_invoices").select("id, invoice_ref").in("id", invoiceIds) : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll(names, "admin-referrals:names");
  const farmName = new Map(((names[0].data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]));
  const shopName = new Map(
    ((names[1].data ?? []) as { id: string; name: string; trading_name: string | null }[]).map((w) => [w.id, w.trading_name || w.name]),
  );
  const invoiceRef = new Map(((names[2].data ?? []) as { id: string; invoice_ref: string }[]).map((i) => [i.id, i.invoice_ref]));
  const creditOf = new Map(credits.map((c) => [c.referral_id, c]));

  const opened = codes.reduce((s, c) => s + (c.clicks ?? 0), 0);
  const joined = rows.filter((r) => r.status !== "void").length;
  const paid = rows.filter((r) => r.status === "rewarded").length;
  const voided = rows.filter((r) => r.status === "void").length;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminReferrals.title", locale)}
        lead={t("adminReferrals.lead", locale)}
        actions={
          <Link href={withTest ? "/admin/referrals" : "/admin/referrals?test=1"} className={buttonVariants({ variant: "secondary" })}>
            {t(withTest ? "adminReferrals.hideTest" : "adminReferrals.showTest", locale)}
          </Link>
        }
      />

      <StatGrid columns={4}>
        <Stat size="md" label={t("adminReferrals.statLinks", locale)} value={num(codes.length)} delta={`${t("adminReferrals.statOpened", locale)}: ${num(opened)}`} />
        <Stat size="md" label={t("adminReferrals.statJoined", locale)} value={num(joined)} />
        <Stat size="md" label={t("adminReferrals.statPaid", locale)} value={num(paid)} tone={paid > 0 ? "ok" : "default"} />
        <Stat size="md" label={t("adminReferrals.statVoid", locale)} value={num(voided)} />
      </StatGrid>

      <Card flush>
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-sand-600 sm:p-5">{t("adminReferrals.none", locale)}</p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminReferrals.colReferrer", locale)}</Th>
                <Th>{t("adminReferrals.colNew", locale)}</Th>
                <Th>{t("adminReferrals.colStatus", locale)}</Th>
                <Th>{t("adminReferrals.colReward", locale)}</Th>
                <Th className="text-right">{t("adminReferrals.colWhen", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {rows.map((r) => {
                const credit = creditOf.get(r.id);
                const referrer = r.referrer_farm_id
                  ? farmName.get(r.referrer_farm_id)
                  : r.referrer_workshop_id
                    ? shopName.get(r.referrer_workshop_id)
                    : null;
                return (
                  <Tr key={r.id}>
                    <Td label={t("adminReferrals.colReferrer", locale)} className="font-medium">
                      {referrer ?? "-"}
                      <span className="block text-xs font-normal text-sand-500">{r.code}</span>
                    </Td>
                    <Td label={t("adminReferrals.colNew", locale)}>
                      {farmName.get(r.referred_farm_id) ?? "-"}
                      {r.is_test ? <Badge className="ml-2">{t("adminReferrals.test", locale)}</Badge> : null}
                    </Td>
                    <Td label={t("adminReferrals.colStatus", locale)}>
                      <Badge tone={STATUS_TONE[r.status]}>{t(STATUS_KEY[r.status], locale)}</Badge>
                      {r.void_reason ? <span className="block text-xs text-sand-500">{r.void_reason}</span> : null}
                    </Td>
                    <Td label={t("adminReferrals.colReward", locale)} className="text-sand-700">
                      {credit
                        ? credit.invoice_id
                          ? t("adminReferrals.rewardUsed", locale)
                              .replace("{amount}", rands(credit.applied_cents ?? 0))
                              .replace("{invoice}", invoiceRef.get(credit.invoice_id) ?? "-")
                          : t("adminReferrals.rewardWaiting", locale)
                        : "-"}
                    </Td>
                    <Td label={t("adminReferrals.colWhen", locale)} className="text-right text-sand-600">{dateTime(r.signed_up_at, locale)}</Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        )}
      </Card>
    </PageContainer>
  );
}
