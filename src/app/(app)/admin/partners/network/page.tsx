import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { num, shortDate } from "@/lib/format";
import { partnerNetwork, type NetDoc, type NetFarm, type NetLink, type NetWorkshop } from "@/lib/admin/partner-network";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { ShowMore } from "@/components/ui/show-more";
import { Stat, StatGrid } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/**
 * The partner network (10 December 2026): every partner with the businesses it works for on
 * FLEETWISE, how much it does through the app, and the businesses with no partner yet (the
 * ones a partner introduction could help). lib/admin/partner-network.ts does the counting.
 */
export default async function AdminPartnerNetworkPage({ searchParams }: { searchParams: Promise<{ test?: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const withTest = (await searchParams).test === "1";
  const supabase = await createClient();
  const now = new Date();
  const since = new Date(now.getTime() - 90 * 86_400_000).toISOString();

  const results = await Promise.all([
    readAll<NetLink>(() =>
      supabase.from("workshop_links").select("id, workshop_id, farm_id, status, access_until, created_at").is("deleted_at", null).order("created_at"),
    ),
    readAll<NetWorkshop>(() => supabase.from("workshops").select("id, name, trading_name, is_test").is("deleted_at", null).order("name")),
    readAll<NetFarm>(() => supabase.from("farms").select("id, name, is_test, status").is("deleted_at", null).order("name")),
    readAll<NetDoc>(() =>
      supabase.from("partner_documents").select("id, workshop_id, created_at").neq("status", "draft").is("deleted_at", null).gte("created_at", since).order("created_at"),
    ),
  ]);
  mustAll(results, "admin-partner-network:reads");
  const n = partnerNetwork({
    links: (results[0].data ?? []) as NetLink[],
    workshops: (results[1].data ?? []) as NetWorkshop[],
    farms: (results[2].data ?? []) as NetFarm[],
    docs: (results[3].data ?? []) as NetDoc[],
    now,
    includeTest: withTest,
  });

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminNetwork.title", locale)}
        lead={t("adminNetwork.lead", locale)}
        back={{ href: "/admin/partners", label: t("nav.adminPartners", locale) }}
        actions={
          <Link href={withTest ? "/admin/partners/network" : "/admin/partners/network?test=1"} className={buttonVariants({ variant: "secondary" })}>
            {t(withTest ? "adminHome.hideTest" : "adminHome.showTest", locale)}
          </Link>
        }
      />

      <StatGrid columns={4}>
        <Stat size="md" label={t("adminNetwork.statLinks", locale)} value={num(n.activeLinks)}
          delta={n.pendingLinks ? t("adminNetwork.pending", locale).replace("{n}", num(n.pendingLinks)) : undefined} />
        <Stat size="md" label={t("adminNetwork.statPartners", locale)} value={num(n.partnersConnected)}
          delta={t("adminNetwork.ofPartners", locale).replace("{n}", num(n.partners.length))} />
        <Stat size="md" label={t("adminNetwork.statFarms", locale)} value={num(n.farmsConnected)} />
        <Stat size="md" label={t("adminNetwork.statWithout", locale)} value={num(n.farmsWithout.length)} tone={n.farmsWithout.length ? "due" : "ok"} />
      </StatGrid>

      <Card>
        <CardHeader><CardTitle>{t("adminNetwork.partnersTitle", locale)}</CardTitle></CardHeader>
        {n.partners.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminNetwork.none", locale)}</p>
        ) : (
          <RowList bleed>
            {n.partners.map((p) => (
              <LinkRow
                key={p.id}
                href={`/admin/partners/${p.id}`}
                title={p.name}
                sub={p.farms.map((f) => f.name + (f.pending
                  ? ` (${t("adminNetwork.pendingOne", locale)})`
                  : f.accessUntil ? ` (${t("adminNetwork.until", locale).replace("{when}", shortDate(f.accessUntil, locale))})` : "")).join(", ") || t("adminNetwork.noFarms", locale)}
                figure={p.docs90d === 1 ? t("adminNetwork.docOne", locale) : t("adminNetwork.docsCount", locale).replace("{n}", num(p.docs90d))}
                figureNote={t("adminNetwork.docs90", locale)}
                badges={p.isTest ? <Badge>{t("adminHome.testBadge", locale)}</Badge> : null}
              />
            ))}
          </RowList>
        )}
      </Card>

      {n.farmsWithout.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("adminNetwork.withoutTitle", locale)}</CardTitle></CardHeader>
          <p className="mb-3 text-sm text-ink-muted">{t("adminNetwork.withoutHint", locale)}</p>
          <ShowMore
            more={n.farmsWithout.length > 5}
            label={t("adminNetwork.showAll", locale).replace("{n}", num(n.farmsWithout.length))}
            region={t("adminNetwork.withoutTitle", locale)}
            className="-mx-4 divide-y divide-edge-soft border-t border-edge-soft sm:-mx-5"
          >
            {n.farmsWithout.map((f) => <LinkRow key={f.id} href={`/admin/farms/${f.id}`} title={f.name} />)}
          </ShowMore>
        </Card>
      ) : null}
    </PageContainer>
  );
}
