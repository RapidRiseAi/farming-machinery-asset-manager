import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { num, shortDate } from "@/lib/format";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted, NoMatches } from "@/components/ui/empty-state";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState, hrefWithParams, type FilterGroup } from "@/components/ui/filter-state";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { OrderStatus } from "@/components/ui/status";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DialogForm } from "@/components/ui/dialog-form";
import { PlusIcon } from "@/components/ui/icons";
import { OrderForm } from "@/components/orders/order-form";
import { poErrorMessage } from "@/components/orders/po-error";
import type { SupplierOption } from "@/lib/suppliers";
import {
  receivedSummary, isOpen, isLate, formatQty, nextOrderNumber, orderInvoiced, type PurchaseOrder, type PurchaseOrderLine,
} from "@/lib/purchase-orders";

export const dynamic = "force-dynamic";

/** The newest orders listed; every open order and every one waiting for an invoice is
 *  listed as well, however old. */
const LIST_ROWS = 200;

/** The three questions of the figures above the list; each one is also a filter of it. */
const SHOWS = ["open", "late", "invoice"] as const;
type Show = (typeof SHOWS)[number];

/**
 * What is on order (G16).
 *
 * `partner_expenses` records a purchase the day the supplier's invoice arrives. That is
 * right for the books and useless on the floor: between phoning the supplier and the
 * invoice turning up, this product held no record at all of what was coming, what it was
 * going to cost, or what arrived short. This screen is that record.
 *
 * Ordered newest first, because the question being asked is almost always about something
 * recent. The three figures at the top are the ones a workshop actually worries about: how
 * much is committed but not yet delivered, what is late, and what has arrived and not been
 * invoiced yet, the last one being where money goes missing, because an invoice nobody is
 * expecting is an invoice nobody checks. Each opens its own orders (30 Dec 2026).
 */
export default async function OrdersPage({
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

  const supabase = await createClient();
  // The newest orders for the record, plus EVERY order still with the supplier or waiting
  // for its invoice, however old: the three figures above the list are summed from these,
  // and an order that fell off the bottom of a capped list used to fall out of them too.
  // Converting the invoice closes a fully received order, so that second set stays short.
  const results = await Promise.all([
    supabase
      .from("purchase_orders")
      .select("*")
      .is("deleted_at", null)
      .order("order_date", { ascending: false })
      .order("id")
      .limit(LIST_ROWS),
    readAll(() => supabase
      .from("purchase_orders")
      .select("*")
      .is("deleted_at", null)
      .in("status", ["sent", "part_received", "received"])),
    // Who the workshop buys from, for the new order.
    supabase.from("suppliers").select("id, name").is("deleted_at", null).eq("active", true).order("name"),
  ]);
  mustAll(results, "orders:list");
  const [{ data }, { data: activeData }, { data: supplierData }] = results;
  const recent = (data ?? []) as PurchaseOrder[];
  const capped = recent.length >= LIST_ROWS;
  const orders = [...new Map([...recent, ...((activeData ?? []) as PurchaseOrder[])].map((o) => [o.id, o])).values()]
    .sort((a, b) => b.order_date.localeCompare(a.order_date) || a.id.localeCompare(b.id));

  // The lines of every order on the page and what the supplier has billed of it, a hundred
  // orders a request (an id list in the URL is refused once it is long enough). RLS scopes
  // both reads to this workshop, so the `in` list cannot widen anything.
  type Line = Pick<PurchaseOrderLine, "qty_ordered" | "qty_received" | "unit_price_cents">;
  const ids = orders.map((o) => o.id);
  const [lineRows, billRows] = await Promise.all([
    readByIds(ids, (chunk) => supabase
      .from("purchase_order_lines")
      .select("id, purchase_order_id, qty_ordered, qty_received, unit_price_cents")
      .in("purchase_order_id", chunk)
      .is("deleted_at", null)),
    readByIds(ids, (chunk) => supabase
      .from("partner_expenses")
      .select("purchase_order_id, amount_cents")
      .in("purchase_order_id", chunk)
      .is("deleted_at", null)),
  ]);
  const byOrder = <T extends { purchase_order_id: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const r of rows) map.set(r.purchase_order_id, [...(map.get(r.purchase_order_id) ?? []), r]);
    return map;
  };
  const linesOf = byOrder((must(lineRows, "orders:lines") ?? []) as (Line & { purchase_order_id: string })[]);
  const billsOf = byOrder((must(billRows, "orders:invoiced") ?? []) as { purchase_order_id: string; amount_cents: number }[]);

  const rows = orders.map((order) => {
    const lines = linesOf.get(order.id) ?? [];
    return { order, arrived: receivedSummary(lines), billed: orderInvoiced(order, lines, billsOf.get(order.id) ?? []), late: isLate(order) };
  });
  type Row = (typeof rows)[number];
  const is: Record<Show, (r: Row) => boolean> = {
    open: (r) => isOpen(r.order.status),
    late: (r) => r.late,
    // With the supplier or here already, and not all of it billed yet.
    invoice: (r) => (isOpen(r.order.status) || r.order.status === "received") && !r.billed.complete,
  };
  const held = { open: rows.filter(is.open), late: rows.filter(is.late), invoice: rows.filter(is.invoice) };
  const onOrderCents = held.open.reduce((sum, r) => sum + r.order.total_cents, 0);
  // What is still to be billed, VAT in like the figure beside it.
  const toInvoiceCents = held.invoice.reduce((sum, r) => {
    const left = r.billed.compared ? Math.max(0, r.billed.leftCents) : r.order.subtotal_cents;
    return sum + left + Math.round((left * r.order.vat_rate_bps) / 10000);
  }, 0);

  const show = SHOWS.find((v) => v === sp.show);
  const q = (sp.q ?? "").trim().toLowerCase();
  const listed = rows.filter((r) => (!show || is[show](r)) && (!q || `${r.order.reference ?? ""} ${r.order.supplier_name}`.toLowerCase().includes(q)));

  const filters: FilterGroup[] = [{
    paramName: "show",
    label: t("po.filterShow", locale),
    current: show,
    options: SHOWS.map((v) => ({ value: v, label: t(`po.show.${v}`, locale), count: held[v].length })),
  }];
  const search = new URLSearchParams(Object.entries(sp).filter(([, v]) => typeof v === "string" && v !== "") as [string, string][]).toString();
  const filtered = filterState("/orders", search, filters, { searchParam: "q" });
  const only = (v: Show) => (held[v].length > 0 ? hrefWithParams("/orders", "", { show: v }) : undefined);

  // Drawn once: in the header when there are orders, as the empty list's only action when there are none. Two copies
  // would give the page two sets of the same field ids.
  const newOrder = (
    <DialogForm
      trigger={t("po.newTitle", locale)}
      triggerIcon={<PlusIcon />}
      title={t("po.newTitle", locale)}
      description={t("po.newHint", locale)}
      closeLabel={t("ui.close", locale)}
    >
      <OrderForm locale={locale} suppliers={(supplierData ?? []) as SupplierOption[]} nextNumber={nextOrderNumber(recent.map((o) => o.reference))} />
    </DialogForm>
  );

  return (
    <PageContainer>
      <PageHeader
        title={t("po.title", locale)}
        lead={t("po.lead", locale)}
        infoKey="orders"
        locale={locale}
        actions={orders.length > 0 ? newOrder : undefined}
      />

      <Flash tone="error" message={poErrorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.deleted ? t("po.deletedFlash", locale) : undefined} />

      {orders.length === 0 ? (
        <GetStarted title={t("po.emptyTitle", locale)} hint={t("po.emptyBody", locale)} action={newOrder} />
      ) : (
        <>
          <StatGrid columns={3}>
            <Stat
              size="md" label={t("po.statOnOrder", locale)} value={rands(onOrderCents)} href={only("open")}
              delta={`${num(held.open.length, 0)} ${t("po.statOnOrderHint", locale)}`}
            />
            <Stat
              size="md" label={t("po.statLate", locale)} value={num(held.late.length, 0)} href={only("late")}
              delta={t("po.statLateHint", locale)} tone={held.late.length > 0 ? "overdue" : "default"}
            />
            <Stat
              size="md" label={t("po.statToInvoice", locale)} value={rands(toInvoiceCents)} href={only("invoice")}
              delta={`${num(held.invoice.length, 0)} ${t("po.statToInvoiceHint", locale)}`} tone={held.invoice.length > 0 ? "due" : "default"}
            />
          </StatGrid>

          <FilterBar
            path="/orders"
            search={search}
            groups={filters}
            filtersLabel={t("filters.filters", locale)}
            clearLabel={t("filters.clearAll", locale)}
            rememberKey="orders"
            searchField={{ label: t("po.search", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("po.searchHint", locale) }}
          />

          {listed.length === 0 ? (
            <NoMatches
              clearHref={filtered.clearHref}
              title={t("empty.noMatchTitle", locale)}
              hint={t("empty.noMatchHint", locale)}
              clearLabel={t("empty.clearFilters", locale)}
            />
          ) : (
            <RowList>
              {listed.map(({ order: o, arrived, billed, late }) => (
                <LinkRow
                  key={o.id}
                  href={`/orders/${o.id}`}
                  title={o.reference ?? o.supplier_name}
                  figure={o.total_cents > 0 ? rands(o.total_cents) : undefined}
                  sub={o.reference ? o.supplier_name : undefined}
                  badges={
                    <>
                      <OrderStatus value={o.status} locale={locale} />
                      {late ? <Badge tone="danger">{t("po.late", locale)}</Badge> : null}
                      {o.status === "received" && !billed.complete ? <Badge tone="warning">{t("po.notInvoicedYet", locale)}</Badge> : null}
                    </>
                  }
                  meta={[
                    isOpen(o.status) && o.expected_date ? `${t("po.expected", locale)} ${shortDate(o.expected_date, locale)}` : shortDate(o.order_date, locale),
                    arrived.ordered === 0 ? t("po.noLines", locale)
                      : o.status === "part_received" ? t("po.arrivedOf", locale).replace("{a}", formatQty(arrived.received)).replace("{b}", formatQty(arrived.ordered))
                      : null,
                  ].filter(Boolean).join(" · ")}
                />
              ))}
            </RowList>
          )}
          {capped ? <p className="text-sm text-ink-muted">{t("po.listCapped", locale).replace("{n}", num(LIST_ROWS, 0))}</p> : null}
        </>
      )}
    </PageContainer>
  );
}
