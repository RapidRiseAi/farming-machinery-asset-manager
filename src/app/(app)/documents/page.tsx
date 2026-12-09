import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, homePathFor, currentFarmId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { awaitsCustomer, balanceDueCents, isNote, ledgerSign, type DocKind, type DocStatus } from "@/lib/partner-docs";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { AllClear, FilteredEmpty, GetStarted } from "@/components/ui/empty-state";
import { filterState } from "@/components/ui/filter-state";
import { buttonVariants } from "@/components/ui/button";
import { FilterBar, type FilterGroup } from "@/components/ui/filter-bar";
import { NewDocument } from "@/components/partner/new-document";
import { UploadDocument } from "@/components/partner/upload-document";
import { must, mustAll } from "@/lib/supabase/must";

/** i18n key suffix per document kind, one map beats a ternary that forgets a kind. */
const KIND_KEY: Record<DocKind, string> = {
  quote: "Quote", invoice: "Invoice", credit_note: "Credit", debit_note: "Debit",
};
const KINDS = Object.keys(KIND_KEY) as DocKind[];
/** The statuses the filter offers; anything else in the URL is ignored, not queried. */
const FILTER_STATUSES: DocStatus[] = ["draft", "sent", "accepted", "part_paid", "paid", "declined"];

/**
 * Quotes and invoices, one route, two audiences (F14c/F14d).
 *
 * A PARTNER sees what they have issued, across every farm they serve, with what is still
 * a draft and what is still unpaid at the top. A FARMER sees what has been sent to them,
 * with the ones waiting on a decision first. Neither list is filtered in the query by who
 * is asking: `app.partner_doc_visible` (0381) already decides that, which is why two
 * contractors on the same farm never see each other's pricing.
 *
 * Operators never reach this screen, the same policy excludes them, and the nav does not
 * offer it.
 */

type Row = {
  id: string;
  kind: DocKind;
  status: DocStatus;
  number: string;
  subject: string | null;
  issue_date: string;
  due_date: string | null;
  total_cents: number;
  amount_paid_cents: number;
  farm_id: string | null;
  workshop_id: string;
  machine_id: string | null;
  bill_to_name: string | null;
};

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; status?: string; error?: string; deleted?: string }>;
}) {
  const profile = await requireProfile();
  if (profile.role === "operator") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const sp = await searchParams;
  const isPartner = profile.role === "workshop";
  const isFarmSide = profile.role === "owner" || profile.role === "manager";

  const supabase = await createClient();
  const { plan } = await currentWorkshop(profile);
  const canBuild = isPartner && plan != null && workshopPlanAllows(plan, "build_documents");

  let query = supabase
    .from("partner_documents")
    .select("id, kind, status, number, subject, issue_date, due_date, total_cents, amount_paid_cents, farm_id, workshop_id, machine_id, bill_to_name")
    .is("deleted_at", null)
    .order("issue_date", { ascending: false })
    .limit(200);

  // A farm user is scoped to the site they are currently looking at (F7); a partner is
  // scoped by RLS to the farms they are linked to, which is the whole point of their view.
  const farmId = isPartner ? null : await currentFarmId(profile);
  if (farmId) query = query.eq("farm_id", farmId);
  // Every kind the filter offers is honoured. Only quote and invoice used to reach the
  // query, so choosing "Credit note" showed the whole list under a chip saying otherwise.
  // An unknown value is dropped rather than sent to Postgres, where it would fail the
  // enum cast and empty the list.
  const kind = KINDS.find((k) => k === sp.kind);
  const status = FILTER_STATUSES.find((v) => v === sp.status);
  if (kind) query = query.eq("kind", kind);
  if (status) query = query.eq("status", status);

  // The outstanding total and the "needs you" list are summed from this: a failed read is
  // the error screen, not R0 outstanding.
  const data = must(await query, "documents:list");
  const rows = (data ?? []) as Row[];

  // Names for the other side of each document.
  // A document for a client-book or one-time customer has no farm: leave those out, or the
  // .in() below asks Postgres for a null uuid, which it refuses.
  const farmIds = [...new Set(rows.map((r) => r.farm_id).filter(Boolean))] as string[];
  const shopIds = [...new Set(rows.map((r) => r.workshop_id))];
  const machineIds = [...new Set(rows.map((r) => r.machine_id).filter(Boolean))] as string[];

  const nameResults = await Promise.all([
    farmIds.length ? supabase.from("farms").select("id, name").in("id", farmIds) : Promise.resolve({ data: [], error: null }),
    shopIds.length ? supabase.from("workshops").select("id, name, trading_name").in("id", shopIds) : Promise.resolve({ data: [], error: null }),
    machineIds.length ? supabase.from("machines").select("id, name").in("id", machineIds) : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll(nameResults, "documents:list-names");
  const [farmsRes, shopsRes, machinesRes] = nameResults;
  const farmName = new Map((farmsRes.data ?? []).map((f: { id: string; name: string }) => [f.id, f.name]));
  const shopName = new Map(
    (shopsRes.data ?? []).map((w: { id: string; name: string; trading_name?: string | null }) => [w.id, w.trading_name || w.name]),
  );
  const machineName = new Map((machinesRes.data ?? []).map((m: { id: string; name: string }) => [m.id, m.name]));

  // Who the "attach a document I made elsewhere" dialog can name on the other side: for a
  // partner, the farms linked to them; for a farm, the contractors linked to the farm.
  // A failed read would offer nobody to attach a document to, as if nothing were linked.
  const linkData = must(
    await supabase
      .from("workshop_links")
      .select("farm_id, workshop_id, farms(id, name), workshops(id, name, trading_name)")
      .eq("status", "active")
      .is("deleted_at", null),
    "documents:upload-parties",
  );
  // PostgREST types an embedded relation as an array even when the FK makes it at most
  // one row, so normalise both sides before use.
  const links = ((linkData ?? []) as unknown as {
    farm_id: string;
    workshop_id: string;
    farms: { id: string; name: string } | { id: string; name: string }[] | null;
    workshops: { id: string; name: string; trading_name: string | null } | { id: string; name: string; trading_name: string | null }[] | null;
  }[]).map((l) => ({
    farm_id: l.farm_id,
    workshop_id: l.workshop_id,
    farms: Array.isArray(l.farms) ? (l.farms[0] ?? null) : l.farms,
    workshops: Array.isArray(l.workshops) ? (l.workshops[0] ?? null) : l.workshops,
  }));
  const parties = isPartner
    ? [...new Map(links.filter((l) => l.farms).map((l) => [l.farms!.id, { id: l.farms!.id, name: l.farms!.name }])).values()]
    : [
        ...new Map(
          links
            .filter((l) => l.workshops && (!farmId || l.farm_id === farmId))
            .map((l) => [l.workshops!.id, { id: l.workshops!.id, name: l.workshops!.trading_name || l.workshops!.name }]),
        ).values(),
      ];

  // What is actually outstanding, in money rather than in counts. Credit notes come OFF
  // it, a credit issued but not yet reflected here would have the partner chasing money
  // they have already given back.
  const openInvoices = rows.filter((r) => r.kind === "invoice" && ["sent", "part_paid"].includes(r.status));
  const noted = rows
    .filter((r) => isNote(r.kind) && !["draft", "void"].includes(r.status))
    .reduce((sum, r) => sum + ledgerSign(r.kind) * r.total_cents, 0);
  const outstanding = Math.max(0, openInvoices.reduce((sum, r) => sum + balanceDueCents(r), 0) + noted);
  const openQuotes = rows.filter((r) => r.kind === "quote" && r.status === "sent");
  const quoted = openQuotes.reduce((sum, r) => sum + r.total_cents, 0);
  const drafts = rows.filter((r) => r.status === "draft");

  // The rows that are waiting on somebody: the farmer's decision, or the farmer's money.
  const needsAttention = rows.filter((r) => (isPartner ? r.status === "draft" || awaitsCustomer(r) : awaitsCustomer(r)));
  const rest = rows.filter((r) => !needsAttention.includes(r));

  const filters: FilterGroup[] = [
    {
      paramName: "kind",
      label: t("doc.filterKind", locale),
      current: kind,
      options: [
        { value: "quote", label: t("doc.kindQuote", locale) },
        { value: "invoice", label: t("doc.kindInvoice", locale) },
        { value: "credit_note", label: t("doc.kindCredit", locale) },
        { value: "debit_note", label: t("doc.kindDebit", locale) },
      ],
    },
    {
      paramName: "status",
      label: t("doc.filterStatus", locale),
      current: status,
      options: FILTER_STATUSES.map((v) => ({
        value: v,
        label: t(`docStatus.${v}`, locale),
      })),
    },
  ];
  const search = new URLSearchParams(
    Object.entries(sp).filter(([, v]) => typeof v === "string" && v !== "") as [string, string][],
  ).toString();
  const filtered = filterState("/documents", search, filters);
  // A row opened from a filtered list carries the list back with it, so the detail
  // page's back link returns to the same filters (backHref accepts same-origin paths only).
  const listQuery = new URLSearchParams({ ...(kind ? { kind } : {}), ...(status ? { status } : {}) }).toString();
  const fromList = listQuery ? `?from=${encodeURIComponent(`/documents?${listQuery}`)}` : "";

  function DocRow({ r }: { r: Row }) {
    // Who it is for. A client-book customer or a walk-in has no farm, and showed no name at
    // all, so a partner's list read as invoices to nobody.
    const other = isPartner ? (r.farm_id ? farmName.get(r.farm_id) : undefined) ?? r.bill_to_name ?? undefined : shopName.get(r.workshop_id);
    const due = r.kind === "invoice" ? balanceDueCents(r) : r.total_cents;
    return (
      <li>
        <Link
          href={`/documents/${r.id}${fromList}`}
          className="focus-ring flex flex-col gap-1.5 rounded-xl border border-sand-200 bg-surface p-3 hover:border-brand-300 hover:bg-brand-tint/40"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={r.kind === "invoice" ? "brand" : "neutral"}>
              {t(`doc.kind${KIND_KEY[r.kind]}`, locale)}
            </Badge>
            <span className="font-mono text-sm font-medium tabular-nums text-sand-700">{r.number}</span>
            <DocStatusBadge value={r.status} locale={locale} />
            <span className="ml-auto text-base font-semibold tabular-nums text-sand-900">{rands(due)}</span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-sand-600">
            {other ? <span className="font-medium text-sand-800">{other}</span> : null}
            {r.machine_id && machineName.get(r.machine_id) ? <span>· {machineName.get(r.machine_id)}</span> : null}
            {r.subject ? <span className="min-w-0 truncate">· {r.subject}</span> : null}
          </div>
          <p className="text-xs text-sand-500">
            {shortDate(r.issue_date, locale)}
            {r.kind === "invoice" && r.amount_paid_cents > 0 && r.status !== "paid"
              ? ` · ${t("doc.paidSoFar", locale)} ${rands(r.amount_paid_cents)}`
              : null}
            {r.due_date ? ` · ${t(r.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)} ${shortDate(r.due_date, locale)}` : null}
          </p>
        </Link>
      </li>
    );
  }

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("doc.title", locale)}
        lead={t(isPartner ? "doc.leadPartner" : "doc.leadFarm", locale)}
        infoKey={isPartner ? "documentsPartner" : "documents"}
        locale={locale}
        actions={
          isPartner || isFarmSide ? (
            <>
              {/* The secondary way in sits before the one filled primary, so New stays
                  rightmost on a wide screen. */}
              <UploadDocument locale={locale} actorId={profile.id} parties={parties} isPartner={isPartner} farmId={farmId} />
              {isPartner ? <NewDocument locale={locale} canBuild={canBuild} /> : null}
            </>
          ) : undefined
        }
      />

      <Flash tone="error" message={sp.error === "upgrade" ? t("doc.upgradeNeeded", locale) : errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.deleted ? t("doc.draftDeleted", locale) : undefined} />

      {/* Money tiles at the md size: "R1 500 000,00" is one unbreakable token (U+00A0
          between the groups), and at the large size two of them do not fit a 360px row. */}
      <StatGrid columns={isPartner ? 3 : 2}>
        <Stat size="md" label={t("doc.outstanding", locale)} value={rands(outstanding)} tone={outstanding > 0 ? "due" : "ok"} />
        <Stat size="md" label={t("doc.awaitingDecision", locale)} value={rands(quoted)} />
        {isPartner ? <Stat size="md" label={t("doc.drafts", locale)} value={drafts.length} /> : null}
      </StatGrid>

      <FilterBar
        path="/documents"
        search={search}
        groups={filters}
        filtersLabel={t("filters.filters", locale)}
        clearLabel={t("filters.clearAll", locale)}
        rememberKey="documents"
      />

      {rows.length === 0 ? (
        // A filter that matches nothing is not an empty account: say so, with a way back.
        <FilteredEmpty
          filtered={filtered.active}
          clearHref={filtered.clearHref}
          title={t("empty.noMatchTitle", locale)}
          hint={t("empty.noMatchHint", locale)}
          clearLabel={t("empty.clearFilters", locale)}
        >
          {isPartner ? (
            <GetStarted title={t("doc.emptyPartnerTitle", locale)} hint={t("doc.emptyPartnerBody", locale)} />
          ) : (
            <AllClear title={t("doc.emptyFarmTitle", locale)} hint={t("doc.emptyFarmBody", locale)} />
          )}
        </FilteredEmpty>
      ) : (
        <div className="flex flex-col gap-4">
          {needsAttention.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{t(isPartner ? "doc.needsYouPartner" : "doc.needsYouFarm", locale)}</CardTitle>
              </CardHeader>
              <ul className="flex flex-col gap-2">
                {needsAttention.map((r) => (
                  <DocRow key={r.id} r={r} />
                ))}
              </ul>
            </Card>
          ) : null}

          {rest.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>{t("doc.everythingElse", locale)}</CardTitle></CardHeader>
              <ul className="flex flex-col gap-2">
                {rest.map((r) => (
                  <DocRow key={r.id} r={r} />
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      )}

      {isPartner && !canBuild ? (
        <Card>
          <CardHeader><CardTitle>{t("doc.upgradeTitle", locale)}</CardTitle></CardHeader>
          <p className="text-sm text-sand-600">{t("doc.upgradeBody", locale)}</p>
          <p className="mt-2 text-sm text-sand-500">{t("doc.upgradeKeep", locale)}</p>
          <Link href="/contractor/settings" className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-3`}>
            {t("partnerSettings.title", locale)}
          </Link>
        </Card>
      ) : null}
    </PageContainer>
  );
}
