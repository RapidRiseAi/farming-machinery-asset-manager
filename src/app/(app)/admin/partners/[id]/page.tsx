import { notFound } from "next/navigation";

import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { t } from "@/lib/i18n";
import { dateTime, num, shortDate, todayLocal } from "@/lib/format";
import { rands } from "@/lib/money";
import { isUuid } from "@/lib/ids";
import { captureError } from "@/lib/observability";
import { customerMoney, shownNumber, type DocKind, type DocStatus } from "@/lib/partner-docs";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, DOC_LOOK, StatusBadge, look, type StatusLook } from "@/components/ui/badge";
import { Fact, FactList } from "@/components/ui/facts";
import { Flash } from "@/components/ui/flash";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { ShowMore } from "@/components/ui/show-more";
import { Stat, StatGrid } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { PartnerMenu, productName, productPriceLabel } from "../partner-menu";

export const dynamic = "force-dynamic";

type Shop = {
  id: string; name: string; trading_name: string | null; kind: string; plan: string; area: string | null;
  vat_number: string | null; created_at: string; partner_approved_at: string | null; is_test: boolean;
};
type Doc = {
  id: string; kind: DocKind; status: DocStatus; number: string; bill_to_name: string | null;
  issue_date: string; total_cents: number; amount_paid_cents: number;
};
type Link = { farm_id: string; status: string; access_until: string | null; see_costs: boolean; see_all_vehicles: boolean };
type LinkState = "linkConnected" | "linkPending" | "linkEnded";

const LINK_LOOK: Record<LinkState, StatusLook> = {
  linkConnected: { tone: "ok", shape: "dot" },
  linkPending: { tone: "info", shape: "clock" },
  linkEnded: { tone: "neutral", shape: "dash" },
};

/** Active until its last day is over, whatever the row still says: the same rule as the partner network page. */
const linkState = (l: Link): LinkState =>
  l.status === "pending" ? "linkPending" : l.status === "active" && (l.access_until == null || Date.parse(l.access_until) > Date.now()) ? "linkConnected" : "linkEnded";

/**
 * View as this partner (9 December 2026): a partner business's own picture, read only, for
 * Rapid Rise. Farms have support mode; a partner business does not, so this page shows what
 * the partner works with (its people, the businesses it is linked to, its client book, its
 * documents and money) without changing anything of theirs. Opening it is recorded under the
 * admin's name (public.log_admin_partner_view, 20261209260000), as entering a farm is. Its
 * product and its approval, which are Rapid Rise's own, change from the menu.
 */
export default async function AdminPartnerViewPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const { id } = await params;
  const sp = await searchParams;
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

  // Every row and not a first few hundred: what is owed is added up from them.
  const results = await Promise.all([
    supabase.from("users").select("id, name, active").eq("workshop_id", id).is("deleted_at", null).order("name"),
    supabase.from("workshop_links").select("farm_id, status, access_until, see_costs, see_all_vehicles").eq("workshop_id", id).is("deleted_at", null),
    readAll(() => supabase.from("partner_clients").select("id, name, trading_name, farm_id").eq("workshop_id", id).is("deleted_at", null).order("name")),
    readAll(() => supabase.from("partner_documents")
      .select("id, kind, status, number, bill_to_name, issue_date, total_cents, amount_paid_cents")
      .eq("workshop_id", id).is("deleted_at", null).order("issue_date", { ascending: false })),
    supabase.rpc("admin_people_signins"),
  ]);
  mustAll(results, "admin-partner-view:reads");
  const people = (results[0].data as { id: string; name: string; active: boolean }[] | null) ?? [];
  const links = (results[1].data as Link[] | null) ?? [];
  const clients = (results[2].data as { id: string; name: string; trading_name: string | null; farm_id: string | null }[] | null) ?? [];
  const docs = (results[3].data as Doc[] | null) ?? [];
  const signIns = ((results[4].data as { workshop_id: string | null; people: number; signed_in_7d: number; last_sign_in: string | null }[] | null) ?? [])
    .find((r) => r.workshop_id === id) ?? null;

  const named = await readByIds<{ id: string; name: string }>(links.map((l) => l.farm_id), (ids) => supabase.from("farms").select("id, name").in("id", ids));
  mustAll([named], "admin-partner-view:farms");
  const farmNames = new Map((named.data ?? []).map((f) => [f.id, f.name]));

  const order: LinkState[] = ["linkConnected", "linkPending", "linkEnded"];
  const businesses = links
    .map((l) => ({ ...l, state: linkState(l), name: farmNames.get(l.farm_id) ?? l.farm_id.slice(0, 8) }))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name));
  const money = customerMoney(docs);
  const quotesOpen = docs.filter((d) => d.kind === "quote" && d.status === "sent").length;
  // The month as it is here: by the server's clock it began two hours late.
  const thisMonth = todayLocal().slice(0, 7);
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
        badge={shop.is_test ? <Badge>{t("adminHome.testBadge", locale)}</Badge> : undefined}
        meta={[t(`partnerKind.${shop.kind}`, locale), shop.area].filter(Boolean).join(" · ")}
        menu={<PartnerMenu id={shop.id} name={name} plan={shop.plan} approved={shop.partner_approved_at != null} here />}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      <StatGrid columns={4}>
        <Stat label={t("adminPartnerView.owedToThem", locale)} value={rands(money.owedCents)} />
        <Stat label={t("adminPartnerView.billedThisMonth", locale)} value={rands(billedThisMonth)} />
        <Stat label={t("adminPartnerView.quotesOpen", locale)} value={num(quotesOpen)} />
        <Stat label={t("adminPartnerView.clients", locale)} value={num(clients.length)} />
      </StatGrid>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.business", locale)}</CardTitle></CardHeader>
        <FactList>
          <Fact label={t("adminPartnerView.plan", locale)} value={productName(shop.plan)} hint={productPriceLabel(shop.plan)} />
          <Fact label={t("adminPartnerView.since", locale)} value={shortDate(shop.created_at, locale)} />
          <Fact
            label={t("adminPartnerView.approved", locale)}
            value={shop.partner_approved_at ? shortDate(shop.partner_approved_at, locale) : t("adminPartnerView.notApproved", locale)}
            muted={!shop.partner_approved_at}
          />
          <Fact label={t("adminPartnerView.vat", locale)} value={shop.vat_number ?? t("customFields.noValue", locale)} muted={!shop.vat_number} />
          <Fact
            label={t("adminPartnerView.people", locale)}
            value={people.map((p) => p.name + (p.active ? "" : ` (${t("adminPartnerView.off", locale)})`)).join(", ") || t("customFields.noValue", locale)}
            muted={people.length === 0}
          />
          {/* Sign-ins are counted for real accounts only. */}
          {signIns ? (
            <Fact
              label={t("adminPartnerView.signedIn", locale)}
              value={signIns.last_sign_in
                ? t("adminPartnerView.signedInOf", locale).replace("{n}", num(signIns.signed_in_7d)).replace("{total}", num(signIns.people))
                : t("adminPartnerView.signedInNone", locale)}
              hint={signIns.last_sign_in ? t("adminPartnerView.lastSignIn", locale).replace("{when}", dateTime(signIns.last_sign_in, locale)) : undefined}
            />
          ) : null}
        </FactList>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.linkedTitle", locale)}</CardTitle></CardHeader>
        {businesses.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminPartnerView.linkedNone", locale)}</p>
        ) : (
          <RowList bleed>
            {businesses.map((l) => (
              <LinkRow
                key={l.farm_id}
                href={`/admin/farms/${l.farm_id}`}
                title={l.name}
                sub={[l.see_all_vehicles ? t("adminPartnerView.allVehicles", locale) : null, l.see_costs ? t("adminPartnerView.seesCosts", locale) : null].filter(Boolean).join(" · ") || undefined}
                meta={l.access_until ? t("adminPartnerView.until", locale).replace("{when}", dateTime(l.access_until, locale)) : l.state === "linkConnected" ? t("adminPartnerView.noEnd", locale) : undefined}
                badges={<StatusBadge {...LINK_LOOK[l.state]} label={t(`adminPartnerView.${l.state}`, locale)} />}
              />
            ))}
          </RowList>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.docsTitle", locale)}</CardTitle></CardHeader>
        {docs.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminPartnerView.docsNone", locale)}</p>
        ) : (
          <RowList bleed>
            {docs.slice(0, 10).map((d) => (
              <LinkRow
                key={d.id}
                title={d.bill_to_name ?? shownNumber(d.number, t("doc.unnumberedShort", locale))}
                sub={`${shownNumber(d.number, t("doc.unnumberedShort", locale))} · ${shortDate(d.issue_date, locale)}`}
                figure={rands(d.total_cents)}
                badges={<StatusBadge {...look(DOC_LOOK, d.status)} label={t(`docStatus.${d.status}`, locale)} />}
              />
            ))}
          </RowList>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminPartnerView.clientsTitle", locale)}</CardTitle></CardHeader>
        {clients.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminPartnerView.clientsNone", locale)}</p>
        ) : (
          <ShowMore
            more={clients.length > 5}
            label={t("adminPartnerView.showAllClients", locale).replace("{n}", num(clients.length))}
            region={t("adminPartnerView.clientsTitle", locale)}
            className="-mx-4 divide-y divide-edge-soft border-t border-edge-soft sm:-mx-5"
          >
            {clients.map((c) => (
              <LinkRow
                key={c.id}
                title={c.name}
                sub={c.trading_name && c.trading_name !== c.name ? c.trading_name : undefined}
                badges={c.farm_id ? <Badge tone="brand">{t("adminPartnerView.onFleetwise", locale)}</Badge> : null}
              />
            ))}
          </ShowMore>
        )}
      </Card>
    </PageContainer>
  );
}
