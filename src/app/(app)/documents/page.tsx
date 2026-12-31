import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { redirect } from "next/navigation";
import { currentWorkshop, homePathFor, currentFarmId, requireProfileHere } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate, todayLocal, countLabel } from "@/lib/format";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { awaitsCustomer, invoiceOwedCents, type DocKind, type DocStatus, isUnnumbered, isNote } from "@/lib/partner-docs";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { DocStatus as DocStatusBadge } from "@/components/ui/status";
import { Flash } from "@/components/ui/flash";
import { AllClear, FilteredEmpty, GetStarted } from "@/components/ui/empty-state";
import { filterState } from "@/components/ui/filter-state";
import { buttonVariants } from "@/components/ui/button";
import { FilterBar, type FilterGroup } from "@/components/ui/filter-bar";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { NewDocument } from "@/components/partner/new-document";
import { UploadDocument } from "@/components/partner/upload-document";
import { must, mustAll } from "@/lib/supabase/must";
import { homeMoney, type HomeDoc } from "@/lib/contractor-home";
import { groupNotes } from "@/lib/invoice-notes-read";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { wordsFound } from "@/lib/search-words";
import { PAGE_SIZE, pageNumber } from "@/lib/paging";
import { Pager } from "@/components/ui/pager";
import { Badge } from "@/components/ui/badge";
import { num } from "@/lib/num";

/** i18n key suffix per document kind, one map beats a ternary that forgets a kind. */
const KIND_KEY: Record<DocKind, string> = {
  quote: "Quote", invoice: "Invoice", credit_note: "Credit", debit_note: "Debit",
};
const KINDS = Object.keys(KIND_KEY) as DocKind[];
/** The statuses the filter offers; anything else in the URL is ignored. "late" is an unpaid invoice past its day. */
const FILTER_STATUSES = ["draft", "sent", "late", "accepted", "part_paid", "paid", "declined"] as const;

/**
 * Quotes and invoices, one route, two audiences (F14c/F14d).
 *
 * A PARTNER sees what they have issued, across every farm they serve: first what waits for them (a draft, an accepted
 * quote never invoiced), then what waits for the customer, the late ones first. A FARMER sees what has been sent to
 * them, with the ones waiting on a decision first. Neither list is filtered in the query by who is asking:
 * `app.partner_doc_visible` (0381) already decides that, which is why two contractors on the same farm never see each
 * other's pricing.
 *
 * The figures on top are of everything, whatever is searched or filtered under them (31 Dec 2026, open request 48).
 * They were summed over the newest 200 rows that matched, so "Still owed" changed with the filter and an older unpaid
 * invoice was simply not in it.
 *
 * Operators never reach this screen, the same policy excludes them, and the nav does not
 * offer it.
 */

type Row = HomeDoc & {
  subject: string | null;
  issue_date: string;
  workshop_id: string;
  machine_id: string | null;
};

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; status?: string; q?: string; page?: string; error?: string; deleted?: string }>;
}) {
  const profile = await requireProfileHere();
  if (profile.role === "operator") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const sp = await searchParams;
  const isPartner = profile.role === "workshop";
  const isFarmSide = profile.role === "owner" || profile.role === "manager";

  const supabase = await createClient();
  const { plan } = await currentWorkshop(profile);
  const canBuild = isPartner && plan != null && workshopPlanAllows(plan, "build_documents");

  // A farm user is scoped to the site they are currently looking at (F7); a partner is
  // scoped by RLS to the farms they are linked to, which is the whole point of their view.
  const farmId = isPartner ? null : await currentFarmId(profile);
  if (!isPartner && !farmId) redirect(homePathFor(profile.role));

  // The outstanding total and the "needs you" list are summed from this: a failed read is
  // the error screen, not R0 outstanding.
  const rows = must(await readAll<Row>(() => {
    const mine = supabase
      .from("partner_documents")
      .select("id, kind, status, number, subject, issue_date, due_date, total_cents, amount_paid_cents, farm_id, partner_client_id, workshop_id, machine_id, bill_to_name, corrects_document_id, quote_id, work_request_id")
      .is("deleted_at", null)
      .order("issue_date", { ascending: false });
    return farmId ? mine.eq("farm_id", farmId) : mine;
  }), "documents:list") ?? [];
  const notes = groupNotes(rows.filter((r): r is Row & { corrects_document_id: string } => isNote(r.kind) && r.corrects_document_id != null));

  // Names for the other side of each document, in chunks: a busy workshop's list names hundreds of vehicles.
  // A document for a client-book or one-time customer has no farm: those are left out, or the
  // .in() below asks Postgres for a null uuid, which it refuses.
  const farmIds = [...new Set(rows.map((r) => r.farm_id).filter(Boolean))] as string[];
  const shopIds = [...new Set(rows.map((r) => r.workshop_id))];
  const machineIds = [...new Set(rows.map((r) => r.machine_id).filter(Boolean))] as string[];

  const nameResults = await Promise.all([
    readByIds<{ id: string; name: string }>(farmIds, (chunk) => supabase.from("farms").select("id, name").in("id", chunk)),
    readByIds<{ id: string; name: string; trading_name: string | null }>(shopIds, (chunk) => supabase.from("workshops").select("id, name, trading_name").in("id", chunk)),
    readByIds<{ id: string; name: string }>(machineIds, (chunk) => supabase.from("machines").select("id, name").in("id", chunk)),
  ]);
  mustAll(nameResults, "documents:list-names");
  const [farmsRes, shopsRes, machinesRes] = nameResults;
  const farmName = new Map((farmsRes.data ?? []).map((x) => [x.id, x.name]));
  const shopName = new Map((shopsRes.data ?? []).map((w) => [w.id, w.trading_name || w.name]));
  const machineName = new Map((machinesRes.data ?? []).map((m) => [m.id, m.name]));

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

  // One set of rules with the contractor's first page, so "Still owed", "Overdue" and what was never invoiced are the
  // same everywhere. Credit notes come off what is owed.
  const money = homeMoney(rows, todayLocal());
  const late = new Set(money.late.map((r) => r.id));
  const toInvoice = new Set(isPartner ? money.toInvoice.map((r) => r.id) : []);

  const kind = KINDS.find((k) => k === sp.kind);
  const status = FILTER_STATUSES.find((v) => v === sp.status);
  // Who it is for. A client-book customer or a walk-in has no farm, and showed no name at
  // all, so a partner's list read as invoices to nobody.
  const otherSide = (r: Row) => (isPartner ? (r.farm_id ? farmName.get(r.farm_id) : undefined) ?? r.bill_to_name : shopName.get(r.workshop_id)) ?? null;
  const vehicle = (r: Row) => (r.machine_id ? machineName.get(r.machine_id) ?? null : null);
  const found = rows.filter((r) =>
    (!kind || r.kind === kind)
    && (!status || (status === "late" ? late.has(r.id) : r.status === status))
    && wordsFound(sp.q, [isUnnumbered(r.number) ? null : r.number, t(`doc.kind${KIND_KEY[r.kind]}`, locale), otherSide(r), vehicle(r), r.subject]));

  // The rows that wait on somebody: the partner's own move, then the customer's, the late ones first and the latest of
  // those on top. For the farm there is one such list: a price to say yes to, a bill to pay.
  const yours = found.filter((r) => (isPartner ? r.status === "draft" || toInvoice.has(r.id) : awaitsCustomer(r)));
  const theirs = isPartner
    ? found.filter(awaitsCustomer).sort((a, b) => Number(late.has(b.id)) - Number(late.has(a.id)) || (late.has(a.id) ? (a.due_date ?? "").localeCompare(b.due_date ?? "") : 0))
    : [];
  const rest = found.filter((r) => !yours.includes(r) && !theirs.includes(r));
  const page = pageNumber(sp.page);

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
        label: v === "late" ? t("ui.statusOverdue", locale) : t(`docStatus.${v}`, locale),
      })),
    },
  ];
  const search = new URLSearchParams(
    Object.entries({ kind, status, q: sp.q?.trim() }).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  const listAt = (n: number) => {
    const at = new URLSearchParams(search);
    if (n > 1) at.set("page", String(n));
    return at.size > 0 ? `/documents?${at}` : "/documents";
  };
  const shownRest = rest.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  if (page > 1 && shownRest.length === 0) redirect(listAt(1));
  const filtered = filterState("/documents", search, filters, { searchParam: "q", pageParam: "page" });
  // A row opened from a filtered list carries the list back with it, so the detail
  // page's back link returns to the same filters (backHref accepts same-origin paths only).
  const here = listAt(page);
  const fromList = here !== "/documents" ? `?from=${encodeURIComponent(here)}` : "";

  function DocRow({ r }: { r: Row }) {
    // An invoice still being paid says what is left of it. A paid one said "R0,00"; it says what it came to.
    const amount = r.kind === "invoice" && r.status !== "paid" ? invoiceOwedCents(r, notes.get(r.id)) : r.total_cents;
    return (
      <LinkRow
        href={`/documents/${r.id}${fromList}`}
        // A draft has no number yet: its badge says so, the title does not have to.
        title={isUnnumbered(r.number) ? t(`doc.kind${KIND_KEY[r.kind]}`, locale) : `${t(`doc.kind${KIND_KEY[r.kind]}`, locale)} ${r.number}`}
        figure={rands(amount)}
        sub={[otherSide(r), vehicle(r), r.subject].filter(Boolean).join(" · ")}
        badges={late.has(r.id) ? <Badge tone="danger">{t("ui.statusOverdue", locale)}</Badge> : <DocStatusBadge value={r.status} locale={locale} />}
        meta={[
          toInvoice.has(r.id) ? t("contractor.notInvoiced", locale) : null,
          shortDate(r.issue_date, locale),
          r.kind === "invoice" && r.amount_paid_cents > 0 && r.status !== "paid" ? `${t("doc.paidSoFar", locale)} ${rands(r.amount_paid_cents)}` : null,
          // How long a quote stands matters while it waits; how long an invoice may wait, until it is paid.
          r.due_date && (r.kind === "quote" ? r.status === "draft" || r.status === "sent" : r.status !== "paid") ? `${t(r.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)} ${shortDate(r.due_date, locale)}` : null,
        ].filter(Boolean).join(" · ")}
      />
    );
  }
  const docList = (list: Row[]) => <RowList>{list.map((r) => <DocRow key={r.id} r={r} />)}</RowList>;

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
              {/* New first on a phone, where the first action takes the whole row (28 Dec 2026: Attach came first
                  and New sat under it); rightmost on a wide screen, the one filled primary at the end. */}
              {isPartner ? <div className="sm:order-last [&>*]:w-full sm:[&>*]:w-auto"><NewDocument locale={locale} canBuild={canBuild} /></div> : null}
              <UploadDocument locale={locale} actorId={profile.id} parties={parties} isPartner={isPartner} farmId={farmId} />
            </>
          ) : undefined
        }
      />

      <Flash tone="error" message={sp.error === "upgrade" ? t("doc.upgradeNeeded", locale) : errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.deleted ? t("doc.draftDeleted", locale) : undefined} />

      {/* Nothing to add up or to search before the first one. */}
      {rows.length > 0 ? <>
      {/* Money tiles at the md size: "R1 500 000,00" is one unbreakable token (U+00A0
          between the groups), and at the large size two of them do not fit a 360px row. */}
      <StatGrid columns={isPartner ? 3 : 2}>
        <Stat
          size="md" label={t("doc.outstanding", locale)} value={rands(money.owedCents)} tone={money.owedCents > 0 ? "due" : "ok"}
          delta={money.lateCents > 0 ? <span className="font-medium text-status-overdue">{t("doc.ofItLate", locale).replace("{amount}", rands(money.lateCents))}</span> : undefined}
          href={money.lateCents > 0 ? "/documents?status=late" : undefined}
        />
        <Stat
          size="md" label={t("doc.awaitingDecision", locale)} value={rands(money.waitingCents)}
          delta={money.waiting.length > 0 ? countLabel(money.waiting.length, "contractor.quotesOne", "contractor.quotesMany", locale) : undefined}
          href={money.waiting.length > 0 ? "/documents?kind=quote&status=sent" : undefined}
        />
        {isPartner ? <Stat size="md" label={t("doc.drafts", locale)} value={num(money.drafts.length)} href={money.drafts.length > 0 ? "/documents?status=draft" : undefined} /> : null}
      </StatGrid>

      <FilterBar
        path="/documents"
        search={search}
        groups={filters}
        filtersLabel={t("filters.filters", locale)}
        clearLabel={t("filters.clearAll", locale)}
        rememberKey="documents"
        searchField={{ label: t("doc.searchLabel", locale), clearLabel: t("common.clearSearch", locale), placeholder: t(isPartner ? "doc.searchHintPartner" : "doc.searchHintFarm", locale) }}
      />
      </> : null}

      {found.length === 0 ? (
        // A filter that matches nothing is not an empty account: say so, with a way back.
        <FilteredEmpty
          filtered={filtered.active}
          clearHref={filtered.clearHref}
          title={t("empty.noMatchTitle", locale)}
          hint={t("empty.noMatchHint", locale)}
          clearLabel={t("empty.clearFilters", locale)}
        >
          {isPartner ? (
            <GetStarted
              title={t("doc.emptyPartnerTitle", locale)}
              hint={t(parties.length > 0 ? (canBuild ? "doc.emptyPartnerBody" : "doc.emptyPartnerAttach") : canBuild ? "doc.emptyPartnerWrite" : "doc.emptyPartnerWait", locale)}
            />
          ) : (
            <AllClear title={t("doc.emptyFarmTitle", locale)} hint={t("doc.emptyFarmBody", locale)} />
          )}
        </FilteredEmpty>
      ) : (
        <div className="flex flex-col gap-6">
          {page === 1 && yours.length > 0 ? (
            <section className="flex flex-col gap-2">
              <ListHeading count={yours.length}>{t(isPartner ? "work.turn.contractorYours" : "doc.needsYouFarm", locale)}</ListHeading>
              {docList(yours)}
            </section>
          ) : null}
          {page === 1 && theirs.length > 0 ? (
            <section className="flex flex-col gap-2">
              <ListHeading count={theirs.length}>{t("work.turn.customer", locale)}</ListHeading>
              {docList(theirs)}
            </section>
          ) : null}
          {rest.length > 0 ? (
            <section className="flex flex-col gap-2">
              {/* Only when there is something above it to be "else" than (28 Dec 2026). */}
              {yours.length + theirs.length > 0 ? <ListHeading count={rest.length}>{t("doc.everythingElse", locale)}</ListHeading> : null}
              {docList(shownRest)}
              <Pager
                page={page} hasOlder={rest.length > page * PAGE_SIZE} href={listAt}
                label={t("ui.pages", locale)} newerLabel={t("ui.pageNewer", locale)} olderLabel={t("ui.pageOlder", locale)}
              />
            </section>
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
