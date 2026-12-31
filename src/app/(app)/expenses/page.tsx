import Link from "next/link";
import { redirect } from "next/navigation";
import { Table, Thead, Tbody, Tr, Th, Td, PhoneLine } from "@/components/ui/table";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { readByIds } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { expenseTotalCents, EXPENSE_CATEGORIES, type Expense } from "@/lib/expenses";
import type { SupplierOption } from "@/lib/suppliers";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted, FilteredEmpty } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TrashIcon, CheckIcon, DocumentsIcon, ReceiptIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { ExpenseForm, type EditedExpense } from "@/components/expenses/expense-form";
import { ReceiptUpload } from "@/components/expenses/receipt-upload";
import { signedReceiptUrls, claimNeedsProof } from "@/lib/receipt-media";
import { markExpensePaid, deleteExpense, removeReceipt } from "./actions";
import { errorMessage } from "@/lib/errors";
import { buttonVariants } from "@/components/ui/button";
import { menuItemClass } from "@/components/ui/menu-item";
import { sanitiseFilterTerm } from "@/lib/search-filter";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";

/** The newest expenses listed that match the filters; the figures cover every one. */
const LIST_ROWS = 200;

type ExpensePosition = {
  expenses: number;
  spent_cents: number;
  claimable_vat_cents: number;
  unpaid: number;
  unpaid_cents: number;
  unsupported: number;
  unsupported_vat_cents: number;
};

/** The one row of `partner_expense_position`, as numbers (bigint arrives as a number or a
 *  string), all zero when there is nothing yet. A failed read stops the page instead. */
function expensePosition(data: unknown): ExpensePosition {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  const n = (k: keyof ExpensePosition) => Number(row?.[k] ?? 0) || 0;
  return {
    expenses: n("expenses"),
    spent_cents: n("spent_cents"),
    claimable_vat_cents: n("claimable_vat_cents"),
    unpaid: n("unpaid"),
    unpaid_cents: n("unpaid_cents"),
    unsupported: n("unsupported"),
    unsupported_vat_cents: n("unsupported_vat_cents"),
  };
}

/**
 * What the partner bought (G6).
 *
 * Turnover is not profit, and output VAT is not a VAT return. Until this screen existed
 * the product could tell a workshop exactly what it had billed and nothing whatsoever
 * about what it had spent, so "did this month make money?" and "what do I owe SARS?"
 * were both unanswerable, and the answer to both lived in a spreadsheet somewhere else.
 *
 * The list is deliberately ordered by the SUPPLIER's invoice date rather than by capture
 * date, because that is the date a VAT period is built from and a partner catching up on
 * a shoebox of receipts needs to see them fall into the right months.
 */
export default async function ExpensesPage({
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

  // == Filters ==
  // Two questions a partner actually asks of this list: "what have I not paid yet / what
  // is missing its tax invoice", and "what did I spend on X". Both are plain URL params,
  // validated here, so an unknown value shows everything rather than nothing. They are
  // applied by the database: filtered in the page they only ever looked through the newest
  // rows, and an older unpaid bill was simply not there.
  // The search too: it looks through every purchase, by supplier, invoice number or what it was.
  const term = sanitiseFilterTerm(sp.q ?? "");
  const SHOW = ["unpaid", "noproof"] as const;
  const show = (SHOW as readonly string[]).includes(sp.show ?? "") ? sp.show : undefined;
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(sp.category ?? "") ? sp.category : undefined;

  const supabase = await createClient();
  const listQuery = () => {
    let q = supabase.from("partner_expenses").select("*").is("deleted_at", null);
    if (show === "unpaid") q = q.is("paid_on", null);
    // claimNeedsProof, asked of the database.
    if (show === "noproof") q = q.eq("vat_claimable", true).gt("vat_cents", 0).is("receipt_path", null);
    if (category) q = q.eq("category", category);
    if (term) q = q.or(`supplier_name.ilike.%${term}%,reference.ilike.%${term}%,description.ilike.%${term}%`);
    return q.order("expense_date", { ascending: false }).order("id").limit(LIST_ROWS);
  };
  const results = await Promise.all([
    listQuery(),
    // The book, for the capture form's picker. Inactive suppliers are left out: they are
    // the ones this workshop has stopped buying from, and offering them is how a dormant
    // record quietly comes back to life. Their history is untouched either way.
    supabase
      .from("suppliers")
      .select("id, name")
      .is("deleted_at", null)
      .eq("active", true)
      .order("name", { ascending: true }),
    // The figures above the list come from EVERY expense, not from the rows listed
    // (20261013090000): summed over the newest 200, an unpaid bill older than those fell
    // out of "still owed".
    supabase.rpc("partner_expense_position", { p_workshop: workshop.id }),
  ]);
  mustAll(results, "expenses:page");
  const [{ data }, { data: supplierData }, { data: positionData }] = results;

  // `supplier_id` (0481) and `purchase_order_id` (0475) are on the row but not on the
  // shared `Expense` type, which several other screens read, widened here rather than
  // there so this page can render the two links without changing what they see.
  type ExpenseRow = Expense & { supplier_id: string | null; purchase_order_id: string | null; bank_line_id: string | null };
  const expenses = (data ?? []) as ExpenseRow[];
  const capped = expenses.length >= LIST_ROWS;
  const suppliers = (supplierData ?? []) as SupplierOption[];
  const position = expensePosition(positionData);

  // Orders, so an expense converted from one can say which: only the orders the listed
  // rows name, rather than every order the workshop ever placed.
  const orderIds = expenses.map((e) => e.purchase_order_id).filter((v): v is string => !!v);
  // Must, not soft: a missing order would print "(no reference)", which would be false.
  const orderData = must(await readByIds(orderIds, (chunk) => supabase
    .from("purchase_orders")
    .select("id, reference, order_date")
    .in("id", chunk)
    .is("deleted_at", null)), "expenses:orders");
  const orders = new Map(
    ((orderData ?? []) as { id: string; reference: string | null; order_date: string }[]).map((o) => [o.id, o])
  );

  // One round trip for the whole page rather than a signed URL per row.
  const receiptUrls = await signedReceiptUrls(supabase, expenses.map((e) => e.receipt_path));

  const search = new URLSearchParams(
    Object.entries({ show, category, q: sp.q?.trim() }).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  const filterGroups = [
    {
      paramName: "show",
      label: t("filters.status", locale),
      current: show,
      options: [
        { value: "", label: t("filters.all", locale) },
        { value: "unpaid", label: t("expenses.filterUnpaid", locale), count: position.unpaid },
        { value: "noproof", label: t("expenses.filterNoProof", locale), count: position.unsupported },
      ],
    },
    {
      paramName: "category",
      label: t("expenses.category", locale),
      current: category,
      options: [
        { value: "", label: t("filters.all", locale) },
        ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: t(`expenseCategory.${c}`, locale) })),
      ],
    },
  ];
  const filtered = filterState("/expenses", search, filterGroups, { searchParam: "q" });

  const vatRegistered = workshop.vat_registered !== false;
  /** What the edit form needs of a row, and nothing else goes to the phone. */
  const editable = (e: ExpenseRow): EditedExpense => ({
    id: e.id, supplier_id: e.supplier_id, supplier_name: e.supplier_name, supplier_vat_number: e.supplier_vat_number,
    reference: e.reference, category: e.category, description: e.description, expense_date: e.expense_date, paid_on: e.paid_on,
    amount_cents: e.amount_cents, vat_rate_bps: e.vat_rate_bps, vat_cents: e.vat_cents, vat_claimable: e.vat_claimable,
    from_bank: !!e.bank_line_id,
  });
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  return (
    <PageContainer>
      <PageHeader
        title={t("expenses.title", locale)}
        lead={t("expenses.lead", locale)}
        infoKey="expenses"
        locale={locale}
        actions={<ExpenseForm locale={locale} vatRegistered={vatRegistered} suppliers={suppliers} />}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.attached ? t("expenses.receiptAttachedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.deleted ? t("expenses.deletedFlash", locale) : undefined} />

      {/* What is still owed to suppliers first: it is the figure that turns into a payment
          this week. What was spent and what can be claimed follow, with how much of that
          claim has no paper behind it: an amount, because "three rows have a warning
          triangle" and "R2 400 has no invoice" are read very differently. The two that can
          be worked on open their own rows. */}
      {position.expenses > 0 ? (
        <StatGrid columns={3}>
          <Stat
            size="md"
            label={t("expenses.statUnpaid", locale)}
            value={rands(position.unpaid_cents)}
            delta={`${position.unpaid} ${t("expenses.statUnpaidHint", locale)}`}
            tone={position.unpaid_cents > 0 ? "due" : "default"}
            href={position.unpaid > 0 ? "/expenses?show=unpaid" : undefined}
          />
          <Stat size="md" label={t("expenses.statSpent", locale)} value={rands(position.spent_cents)} />
          <Stat
            size="md" label={t("expenses.statVat", locale)} value={rands(position.claimable_vat_cents)}
            delta={
              position.unsupported_vat_cents > 0
                ? <span className="font-medium text-status-due">{t("expenses.statVatNoProof", locale).replace("{x}", rands(position.unsupported_vat_cents))}</span>
                : t("expenses.statVatHint", locale)
            }
            href={position.unsupported > 0 ? "/expenses?show=noproof" : undefined}
          />
        </StatGrid>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("expenses.listTitle", locale)}</CardTitle>
        </CardHeader>

        {/* Nothing captured at all, rather than nothing matching the filters (they are applied
            by the database, so an empty filtered list is still a list). */}
        {expenses.length === 0 && !filtered.active ? (
          <GetStarted title={t("expenses.emptyTitle", locale)} hint={t("expenses.emptyBody", locale)} />
        ) : (
          <div className="flex flex-col gap-3">
            <FilterBar
              path="/expenses"
              search={search}
              groups={filterGroups}
              filtersLabel={t("filters.filters", locale)}
              clearLabel={t("filters.clear", locale)}
              rememberKey="expenses"
              searchField={{ label: t("expenses.search", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("expenses.searchHint", locale) }}
            />
            {expenses.length === 0 ? (
              <FilteredEmpty
                filtered={filtered.active}
                clearHref={filtered.clearHref}
                title={t("empty.noMatchTitle", locale)}
                hint={t("empty.noMatchHint", locale)}
                clearLabel={t("empty.clearFilters", locale)}
              >
                <GetStarted title={t("expenses.emptyTitle", locale)} hint={t("expenses.emptyBody", locale)} />
              </FilteredEmpty>
            ) : (
              <Table stacked className="lg:min-w-[40rem]">
                <Thead>
                  <Tr className="text-left text-sand-500">
                    <Th className="font-medium">{t("expenses.colDate", locale)}</Th>
                    <Th className="font-medium">{t("expenses.colSupplier", locale)}</Th>
                    <Th className="font-medium">{t("expenses.colCategory", locale)}</Th>
                    <Th className="text-right font-medium">{t("expenses.colTotal", locale)}</Th>
                    <Th className="font-medium">{t("expenses.colPaid", locale)}</Th>
                    <Th className="font-medium">{t("expenses.colProof", locale)}</Th>
                    <Th><span className="sr-only">{t("common.actions", locale)}</span></Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {expenses.map((e) => {
                    const total = rands(expenseTotalCents(e));
                    const order = e.purchase_order_id ? orders.get(e.purchase_order_id) : undefined;
                    const states = [
                      e.paid_on ? null : <Badge key="unpaid" tone="warning">{t("expenses.filterUnpaid", locale)}</Badge>,
                      claimNeedsProof(e) ? <Badge key="proof" tone="neutral">{t("expenses.receiptMissing", locale)}</Badge> : null,
                    ].filter(Boolean);
                    return (
                      <Tr key={e.id}>
                        <Td laptop label={t("expenses.colDate", locale)} className="whitespace-nowrap text-ink-muted">{shortDate(e.expense_date, locale)}</Td>
                        <Td lead label={t("expenses.colSupplier", locale)}>
                          <span className="text-ink">{e.supplier_name}</span>
                          {/* Which order it settles is said here; the order itself is one tap away in the row's menu. */}
                          {e.reference || e.description || order ? (
                            <span className="block break-words text-xs font-normal text-ink-muted">
                              {keepWords([e.reference, e.description, order ? `${t("supplier.fromOrder", locale)} ${order.reference ?? shortDate(order.order_date, locale)}` : null].filter(Boolean).join(" · "))}
                            </span>
                          ) : null}
                          <PhoneLine>{shortDate(e.expense_date, locale)} · {t(`expenseCategory.${e.category}`, locale)}</PhoneLine>
                          {states.length > 0 ? <span className="mt-1.5 flex flex-wrap gap-1.5 lg:hidden">{states}</span> : null}
                        </Td>
                        <Td laptop label={t("expenses.colCategory", locale)}>{t(`expenseCategory.${e.category}`, locale)}</Td>
                        {/* The total is what left the bank; the VAT inside it is the detail
                            under it, not a column of its own. */}
                        <Td figure label={t("expenses.colTotal", locale)} className="text-right tabular-nums">
                          <span className="font-semibold text-sand-900">{total}</span>
                          {e.vat_cents > 0 ? (
                            <span className="block text-xs font-normal leading-4 text-sand-500 lg:whitespace-nowrap">
                              {rands(e.vat_cents)} {t("expenses.splitVat", locale)}
                              {/* A partner who cannot claim it needs to see WHY it is not in
                                  the return, or the total will look wrong every quarter. */}
                              {!e.vat_claimable ? ` · ${t("expenses.notClaimable", locale)}` : ""}
                            </span>
                          ) : null}
                        </Td>
                        <Td laptop label={t("expenses.colPaid", locale)} className="whitespace-nowrap">
                          {e.paid_on ? (
                            <span className="text-ink-muted">{shortDate(e.paid_on, locale)}</span>
                          ) : (
                            <Badge tone="warning">{t("expenses.filterUnpaid", locale)}</Badge>
                          )}
                        </Td>
                        <Td laptop label={t("expenses.colProof", locale)} className="whitespace-nowrap">
                          {e.receipt_path ? (
                            <a
                              href={receiptUrls.get(e.receipt_path) ?? "#"}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                            >
                              {t("expenses.receiptView", locale)}
                            </a>
                          ) : claimNeedsProof(e) ? (
                            <span className="text-xs text-status-warn">{t("expenses.receiptMissing", locale)}</span>
                          ) : (
                            <span className="text-sand-400">-</span>
                          )}
                        </Td>
                        <Td corner className="text-right">
                          <ActionMenu
                            title={`${e.supplier_name} · ${total}`}
                            label={t("common.actions", locale)}
                            closeLabel={closeLabel}
                          >
                            {!e.paid_on ? (
                              <form action={markExpensePaid}>
                                <input type="hidden" name="expense_id" value={e.id} />
                                <SubmitButton look="menuItem" leftIcon={<CheckIcon />}>{t("expenses.markPaid", locale)}</SubmitButton>
                              </form>
                            ) : null}
                            <ExpenseForm locale={locale} vatRegistered={vatRegistered} suppliers={suppliers} expense={editable(e)} />
                            {order ? (
                              <Link href={`/orders/${order.id}`} className={menuItemClass()}><DocumentsIcon className="shrink-0" /> {t("expenses.openOrder", locale)}</Link>
                            ) : null}
                            {e.receipt_path && receiptUrls.get(e.receipt_path) ? (
                              <a href={receiptUrls.get(e.receipt_path)} target="_blank" rel="noopener noreferrer" className={menuItemClass()}>
                                <ReceiptIcon className="shrink-0" /> {t("expenses.receiptOpen", locale)}
                              </a>
                            ) : null}
                            {e.receipt_path ? (
                              <ConfirmDialog
                                action={removeReceipt}
                                triggerLook="menuItem" triggerIcon={<TrashIcon />}
                                triggerLabel={t("expenses.receiptRemove", locale)}
                                title={t("expenses.receiptRemoveTitle", locale)}
                                intro={e.supplier_name}
                                consequences={[t("expenses.receiptRemoveConsequence", locale)]}
                                confirmLabel={t("expenses.receiptRemove", locale)}
                                cancelLabel={cancelLabel}
                                closeLabel={closeLabel}
                              >
                                <input type="hidden" name="expense_id" value={e.id} />
                              </ConfirmDialog>
                            ) : (
                              <ReceiptUpload expenseId={e.id} workshopId={workshop.id} locale={locale} compact look="menuItem" />
                            )}
                            <ConfirmDialog
                              action={deleteExpense}
                              triggerLook="menuItem"
                              triggerLabel={t("common.remove", locale)}
                              triggerIcon={<TrashIcon />}
                              title={t("expenses.deleteTitle", locale)}
                              intro={`${e.supplier_name} · ${total}`}
                              consequences={[t("expenses.deleteConsequence", locale)]}
                              confirmLabel={t("common.remove", locale)}
                              cancelLabel={cancelLabel}
                              closeLabel={closeLabel}
                            >
                              <input type="hidden" name="expense_id" value={e.id} />
                            </ConfirmDialog>
                          </ActionMenu>
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            )}
            {capped ? (
              <p className="text-sm text-sand-500">{t("expenses.listCapped", locale).replace("{n}", String(LIST_ROWS))}</p>
            ) : null}
          </div>
        )}
      </Card>
    </PageContainer>
  );
}
