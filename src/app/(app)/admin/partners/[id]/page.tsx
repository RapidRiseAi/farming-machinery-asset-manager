import Link from "next/link";
import { notFound } from "next/navigation";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { dateTime, num, shortDate } from "@/lib/format";
import { rands } from "@/lib/money";
import { isUuid } from "@/lib/ids";
import { captureError } from "@/lib/observability";
import { customerMoney, shownNumber, type DocKind, type DocStatus } from "@/lib/partner-docs";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Fact, FactList } from "@/components/ui/facts";
import { Stat, StatGrid } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

type Shop = {
  id: string; name: string; trading_name: string | null; kind: string; plan: string; area: string | null;
  vat_number: string | null; created_at: string; partner_approved_at: string | null; is_test: boolean;
};
type Doc = {
  id: string; kind: DocKind; status: DocStatus; number: string; bill_to_name: string | null;
  issue_date: string; total_cents: number; amount_paid_cents: number;
};

/**
 * View as this partner (9 December 2026): a partner business's own picture, read only, for
 * Rapid Rise. Farms have support mode; a partner business does not, so this page shows what
 * the partner works with (its people, the businesses it is linked to, its client book, its
 * documents and money) without changing anything. Opening it is recorded under the admin's
 * name (public.log_admin_partner_view, 20261209260000), as entering a farm is.
 */
export default async function AdminPartnerViewPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();

  const shop = must(
    await supabase
      .from("workshops")
      .select("id, name, trading_name, kind, plan, area, vat_number, created_at, partner_approved_at, is_test")
      .eq("id", id)
      .maybeSingle(),
    "admin-partner-view:shop",
  ) as Shop | null;
  if (!shop) notFound();

  // Recorded before anything of theirs is shown. A failed record is reported, not hidden.
  const logged = await supabase.rpc("log_admin_partner_view", { p_workshop: id });
  if (logged.error) captureError(logged.error, { where: "admin-partner-view:log" });

  const results = await Promise.all([
    supabase.from("users").select("id, name, active").eq("workshop_id", id).is("deleted_at", null).order("name"),
    supabase.from("workshop_links").select("farm_id, status, access_until, see_costs, see_all_vehicles").eq("workshop_id", id).is("deleted_at", null),
    supabase.from("partner_clients").select("id, name, trading_name, farm_id").eq("workshop_id", id).is("deleted_at", null).order("name").limit(200),
    supabase.from("partner_documents")
      .select("id, kind, status, number, bill_to_name, issue_date, total_cents, amount_paid_cents")
      .eq("workshop_id", id).is("deleted_at", null).order("issue_date", { ascending: false }).limit(500),
    supabase.rpc("admin_people_signins"),
  ]);
  mustAll(results, "admin-partner-view:reads");
  const people = (results[0].data as { id: string; name: string; active: boolean }[] | null) ?? [];
  const links = (results[1].data as { farm_id: string; status: string; access_until: string | null; see_costs: boolean; see_all_vehicles: boolean }[] | null) ?? [];
  const clients = (results[2].data as { id: string; name: string; trading_name: string | null; farm_id: string | null }[] | null) ?? [];
  const docs = (results[3].data as Doc[] | null) ?? [];
  const signIns = ((results[4].data as { workshop_id: string | null; people: number; signed_in_7d: number; last_sign_in: string | null }[] | null) ?? [])
    .find((r) => r.workshop_id === id) ?? null;

  const farmIds = links.map((l) => l.farm_id);
  const farmNames = farmIds.length
    ? new Map((((await supabase.from("farms").select("id, name").in("id", farmIds)).data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]))
    : new Map<string, string>();

  const money = customerMoney(docs);
  const quotesOpen = docs.filter((d) => d.kind === "quote" && d.status === "sent").length;
  const thisMonth = new Date().toISOString().slice(0, 7);
  const billedThisMonth = docs
    .filter((d) => d.kind === "invoice" && d.status !== "draft" && d.status !== "void" && d.issue_date.startsWith(thisMonth))
    .reduce((s, d) => s + d.total_cents, 0);
  const name = shop.trading_name || shop.name;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={name}
        lead={t("adminPartnerView.lead", locale)}
        back={{ href: "/admin/partners", label: t("nav.adminPartners", locale) }}
        meta={shop.is_test ? "Test" : undefined}
      />

      <StatGrid columns={4}>
        <Stat label={t("adminPartnerView.owedToThem", locale)} value={rands(money.owedCents)} />
        <Stat label={t("adminPartnerView.billedThisMonth", locale)} value={rands(billedThisMonth)} />
        <Stat label={t("adminPartnerView.quotesOpen", locale)} value={num(quotesOpen)} />
        <Stat label={t("adminPartnerView.clients", locale)} value={num(clients.length)} />
        <Stat
          label={t("adminPartnerView.signedIn", locale)}
          value={signIns ? `${num(signIns.signed_in_7d)} / ${num(signIns.people)}` : "-"}
          delta={signIns?.last_sign_in ? t("adminHome.lastAt", locale).replace("{when}", dateTime(signIns.last_sign_in, locale)) : undefined}
        />
      </StatGrid>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.business", locale)}</CardTitle></CardHeader>
        <FactList>
          <Fact label={t("adminPartnerView.plan", locale)} value={shop.plan} />
          <Fact label={t("adminPartnerView.area", locale)} value={shop.area ?? "-"} muted={!shop.area} />
          <Fact label={t("adminPartnerView.vat", locale)} value={shop.vat_number ?? "-"} muted={!shop.vat_number} />
          <Fact label={t("adminPartnerView.since", locale)} value={shortDate(shop.created_at.slice(0, 10), locale)} />
          <Fact
            label={t("adminPartnerView.approved", locale)}
            value={shop.partner_approved_at ? shortDate(shop.partner_approved_at.slice(0, 10), locale) : t("adminPartnerView.notApproved", locale)}
            muted={!shop.partner_approved_at}
          />
          <Fact label={t("adminPartnerView.people", locale)} value={people.map((p) => p.name + (p.active ? "" : " (off)")).join(", ") || "-"} />
        </FactList>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.linkedTitle", locale)}</CardTitle></CardHeader>
        {links.length === 0 ? (
          <p className="text-sm text-sand-600">{t("adminPartnerView.none", locale)}</p>
        ) : (
          <ul className="divide-y divide-sand-200 text-sm">
            {links.map((l) => (
              <li key={l.farm_id} className="flex flex-wrap items-center gap-2 py-2">
                <Link href={`/admin/farms/${l.farm_id}`} className="font-medium text-brand-ink hover:underline">{farmNames.get(l.farm_id) ?? l.farm_id.slice(0, 8)}</Link>
                <Badge tone={l.status === "active" ? "ok" : "neutral"}>{l.status}</Badge>
                {l.see_costs ? <Badge tone="info">{t("adminPartnerView.seesCosts", locale)}</Badge> : null}
                <span className="ml-auto text-xs text-sand-500">
                  {l.access_until ? t("adminPartnerView.until", locale).replace("{when}", dateTime(l.access_until, locale)) : t("adminPartnerView.noEnd", locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.clientsTitle", locale)}</CardTitle></CardHeader>
        {clients.length === 0 ? (
          <p className="text-sm text-sand-600">{t("adminPartnerView.none", locale)}</p>
        ) : (
          <p className="text-sm text-sand-700">
            {clients.map((c) => (c.trading_name && c.trading_name !== c.name ? `${c.name} (${c.trading_name})` : c.name)).join(", ")}
          </p>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.docsTitle", locale)}</CardTitle></CardHeader>
        {docs.length === 0 ? (
          <p className="text-sm text-sand-600">{t("adminPartnerView.none", locale)}</p>
        ) : (
          <ul className="divide-y divide-sand-200 text-sm">
            {docs.slice(0, 20).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-mono text-sand-700">{shownNumber(d.number, t("doc.unnumberedShort", locale))}</span>
                <Badge tone="neutral">{t(`docStatus.${d.status}`, locale)}</Badge>
                <span className="text-sand-700">{d.bill_to_name ?? "-"}</span>
                <span className="ml-auto tabular-nums text-sand-900">{rands(d.total_cents)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}
