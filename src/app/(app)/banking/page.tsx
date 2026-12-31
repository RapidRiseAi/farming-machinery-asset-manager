import Link from "next/link";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate, num, whenText, countLabel } from "@/lib/format";
import { suggestInvoiceMatches, suggestExpenseMatches, type BankLineLike, type InvoiceCandidate, type ExpenseCandidate, likelySupplier, payeeName, isBankFee } from "@/lib/banking";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Flash } from "@/components/ui/flash";
import { buttonVariants } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Disclosure } from "@/components/ui/disclosure";
import { AllClear, GetStarted, NoMatches } from "@/components/ui/empty-state";
import { BankLineRow, type BankLineView, type SuggestionView, lineTitle } from "@/components/banking/line-row";
import { errorMessage } from "@/lib/errors";
import { notesByInvoice } from "@/lib/invoice-notes";
import { invoiceOwedCents } from "@/lib/partner-docs";
import { must, mustAll } from "@/lib/supabase/must";
import { readByIds } from "@/lib/supabase/read-all";
import { figureBox } from "@/lib/typed-number";
import { type ExpenseCategory } from "@/lib/expenses";
import { type SupplierOption } from "@/lib/suppliers";
import { ChooseInvoice, type OpenInvoice } from "@/components/banking/choose-invoice";
import { RecordPurchase, type PurchaseStart } from "@/components/banking/record-purchase";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { ListHeading, RowList } from "@/components/ui/link-row";

export const dynamic = "force-dynamic";

/** How much statement history the screen works with. Reconciliation is a recent-weeks job;
 *  pulling a whole year of lines into one page would make it slow at exactly the moment a
 *  partner is trying to get through a backlog. */
const LINE_LIMIT = 300;
const CANDIDATE_LIMIT = 400;

type LineRow = BankLineView & { import_id: string | null };

/**
 * Reconciling the bank (G15).
 *
 * Customers pay by EFT and that happens entirely outside this product, so until now the only
 * way an invoice became "paid" was a partner reading internet banking on one screen and
 * typing into another. The cost of that is not the minutes, it is that it does not get
 * done, and every number downstream (the ageing, the debtors list, a statement that will be
 * argued about with a customer) is only as true as the typing.
 *
 * The screen is ordered by what is actually in the way: what has not been dealt with comes
 * first, worst first is meaningless here so it is newest first, and everything already
 * reconciled is pushed to the bottom where it can be checked but not waded through.
 */
export default async function BankingPage({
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

  // Everything the page needs, fetched together. RLS scopes all of it to this workshop, so
  // none of them carry a workshop filter, a missing filter here would be a bug in a query,
  // not a hole, because the policies decide.
  const results = await Promise.all([
    supabase
      .from("bank_lines")
      .select("id, txn_date, description, reference, amount_cents, status, matched_at, matched_document_id, matched_expense_id, import_id")
      .is("deleted_at", null)
      .order("txn_date", { ascending: false })
      .order("row_no", { ascending: true })
      .limit(LINE_LIMIT),
    supabase
      .from("bank_statement_imports")
      .select("id, file_name, account_label, rows_in_file, rows_added, imported_at")
      .is("deleted_at", null)
      .order("imported_at", { ascending: false })
      .limit(3),
    supabase
      .from("partner_documents")
      .select("id, number, bill_to_name, issue_date, due_date, total_cents, amount_paid_cents")
      .eq("kind", "invoice")
      .in("status", ["sent", "part_paid"])
      .is("deleted_at", null)
      .order("issue_date", { ascending: false })
      .limit(CANDIDATE_LIMIT),
    supabase
      .from("partner_expenses")
      .select("id, supplier_name, reference, expense_date, amount_cents, vat_cents")
      .is("paid_on", null)
      .is("deleted_at", null)
      .order("expense_date", { ascending: false })
      .limit(CANDIDATE_LIMIT),
    // What "Record as a purchase" opens with: who is in the book, and what the last purchase from each was.
    supabase.from("suppliers").select("id, name").is("deleted_at", null).eq("active", true).order("name", { ascending: true }),
    supabase
      .from("partner_expenses")
      .select("supplier_id, supplier_name, category, vat_rate_bps, vat_claimable")
      .is("deleted_at", null)
      .order("expense_date", { ascending: false })
      .limit(CANDIDATE_LIMIT),
  ]);
  // A read that failed said "No statement loaded yet", to somebody who had loaded one.
  mustAll(results, "banking:page");
  const [linesRes, importsRes, invoiceRes, expenseRes, supplierRes, boughtRes] = results;

  const lines = (linesRes.data ?? []) as LineRow[];
  const imports = (importsRes.data ?? []) as {
    id: string; file_name: string | null; account_label: string | null;
    rows_in_file: number; rows_added: number; imported_at: string;
  }[];
  const openInvoices = (invoiceRes.data ?? []) as Omit<InvoiceCandidate, "owed_cents">[];
  const notes = await notesByInvoice(supabase, openInvoices.map((i) => i.id));
  const invoices: InvoiceCandidate[] = openInvoices.map((i) => ({
    ...i, owed_cents: invoiceOwedCents({ kind: "invoice", status: "sent", total_cents: i.total_cents, amount_paid_cents: i.amount_paid_cents }, notes.get(i.id)),
  }));
  const expenses = (expenseRes.data ?? []) as ExpenseCandidate[];

  // What came in and what went out are two jobs, and a line is looked for by its name, its reference or its amount.
  const show = sp.show === "in" || sp.show === "out" ? sp.show : undefined;
  const term = (sp.q ?? "").trim().toLowerCase();
  const figure = term.replace(/[\s,.r-]/g, "");
  const wanted = (l: LineRow) =>
    (!show || (show === "in") === l.amount_cents > 0) &&
    (!term ||
      `${l.description ?? ""} ${l.reference ?? ""}`.toLowerCase().includes(term) ||
      (/^\d{2,}$/.test(figure) && String(Math.abs(l.amount_cents)).includes(figure)));
  const open = lines.filter((l) => l.status === "unmatched");
  const unmatched = open.filter(wanted);
  const matched = lines.filter((l) => l.status === "matched" && wanted(l));
  const aside = lines.filter((l) => l.status === "ignored" && wanted(l));

  const comeIn = open.filter((l) => l.amount_cents > 0);
  const goneOut = open.filter((l) => l.amount_cents < 0);
  const sumOf = (some: LineRow[]) => some.reduce((sum, l) => sum + Math.abs(l.amount_cents), 0);

  const search = new URLSearchParams(Object.entries({ show, q: sp.q?.trim() }).filter((e): e is [string, string] => !!e[1])).toString();
  const filterGroups = [{
    paramName: "show",
    label: t("bank.filterMoney", locale),
    current: show,
    options: [
      { value: "", label: t("filters.all", locale) },
      { value: "in", label: t("bank.totalIn", locale), count: comeIn.length },
      { value: "out", label: t("bank.totalOut", locale), count: goneOut.length },
    ],
  }];
  const filtered = filterState("/banking", search, filterGroups, { searchParam: "q" });

  // What a matched line settled, so the reconciled list reads as sentences rather than ids.
  // Fetched from the documents/expenses themselves because a fully paid invoice is no longer
  // in the candidate list above, and it is the settled ones that end up here.
  const docIds = matched.map((l) => l.matched_document_id).filter((v): v is string => !!v);
  const expIds = matched.map((l) => l.matched_expense_id).filter((v): v is string => !!v);
  const [matchedDocs, matchedExps] = await Promise.all([
    readByIds(docIds, (chunk) => supabase.from("partner_documents").select("id, number, bill_to_name").in("id", chunk)),
    readByIds(expIds, (chunk) => supabase.from("partner_expenses").select("id, supplier_name, reference").in("id", chunk)),
  ]);
  const settled = new Map<string, { label: string; href: string; open: string }>();
  for (const d of (must(matchedDocs, "banking:matched-documents") ?? []) as { id: string; number: string; bill_to_name: string | null }[]) {
    settled.set(d.id, { label: [d.number, d.bill_to_name].filter(Boolean).join(" · "), href: `/documents/${d.id}`, open: t("bank.openInvoice", locale) });
  }
  for (const e of (must(matchedExps, "banking:matched-purchases") ?? []) as { id: string; supplier_name: string; reference: string | null }[]) {
    settled.set(e.id, {
      label: [e.supplier_name, e.reference].filter(Boolean).join(" · "),
      href: `/expenses?q=${encodeURIComponent(e.reference ?? e.supplier_name)}`, open: t("bank.openPurchase", locale),
    });
  }

  // The lists every line's pop-up picks from: made once, so the page carries them once.
  const vatRegistered = workshop.vat_registered !== false;
  const openInvoiceList: OpenInvoice[] = invoices
    .filter((i) => i.owed_cents > 0)
    .map((i) => ({ id: i.id, label: [i.number, i.bill_to_name].filter(Boolean).join(" · "), owedCents: i.owed_cents }));
  const mostOwed = Math.max(0, ...openInvoiceList.map((i) => i.owedCents));
  const suppliers = (supplierRes.data ?? []) as SupplierOption[];
  type Bought = { supplier_id: string | null; supplier_name: string; category: ExpenseCategory; vat_rate_bps: number; vat_claimable: boolean };
  const bought = new Map<string, Bought>();
  for (const b of (boughtRes.data ?? []) as Bought[]) if (!bought.has(b.supplier_name.trim().toLowerCase())) bought.set(b.supplier_name.trim().toLowerCase(), b);
  const knownNames = [...suppliers, ...[...bought.values()].map((b) => ({ id: b.supplier_id, name: b.supplier_name }))];

  /** A payment out as the purchase it probably was: the supplier the line names, booked as their last one was. */
  const purchaseStart = (line: LineRow): PurchaseStart => {
    const who = likelySupplier(line, knownNames);
    const last = who ? bought.get(who.name.trim().toLowerCase()) : undefined;
    return {
      supplier: who ?? { id: null, name: payeeName(line.description) },
      category: last?.category ?? (isBankFee(line.description) ? "bank_fees" : "other"),
      percent: figureBox((last?.vat_rate_bps ?? (vatRegistered ? 1500 : 0)) / 100),
      claimable: last?.vat_claimable ?? true,
      reference: /inv|fak/i.test(line.reference ?? "") ? line.reference! : "",
    };
  };
  /** What a line that looks like nothing in the books probably is: a purchase, or a payment on an invoice picked by hand. */
  const insteadFor = (line: LineRow, menu: boolean) => {
    const cents = Math.abs(line.amount_cents);
    const title = lineTitle(line, locale);
    if (line.amount_cents < 0) {
      return (
        <RecordPurchase
          line={{ id: line.id, cents }} start={purchaseStart(line)} suppliers={suppliers} vatRegistered={vatRegistered}
          title={title} menu={menu} locale={locale}
        />
      );
    }
    if (mostOwed >= cents) return <ChooseInvoice lineId={line.id} cents={cents} title={title} invoices={openInvoiceList} menu={menu} locale={locale} />;
    return menu ? null : <p className="text-sm text-ink-muted">{t("bank.noSuggestionsIn", locale)}</p>;
  };

  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const expenseById = new Map(expenses.map((e) => [e.id, e]));

  /** Rank the candidates for one line, then dress them in what the partner will recognise.
   *  The ranking itself lives in `lib/banking.ts` so the same code answers on the server and
   *  in any future preview, a suggestion that differed between the two would be the worst
   *  kind of bug, because it would look like the button did something else than it said. */
  const viewsFor = (line: LineRow): SuggestionView[] => {
    const like: BankLineLike = {
      id: line.id,
      txn_date: line.txn_date,
      description: line.description,
      reference: line.reference,
      amount_cents: line.amount_cents,
    };
    if (line.amount_cents > 0) {
      return suggestInvoiceMatches(like, invoices).map((sg) => {
        const inv = invoiceById.get(sg.targetId);
        return {
          ...sg,
          targetKind: "invoice" as const,
          label: inv ? `${inv.number}${inv.bill_to_name ? ` · ${inv.bill_to_name}` : ""}` : sg.targetId,
          sub: inv
            ? `${t("bank.issued", locale)} ${shortDate(inv.issue_date, locale)} · ${t("bank.owing", locale)} ${rands(sg.outstandingCents)}`
            : null,
        };
      });
    }
    return suggestExpenseMatches(like, expenses).map((sg) => {
      const ex = expenseById.get(sg.targetId);
      return {
        ...sg,
        targetKind: "expense" as const,
        label: ex ? `${ex.supplier_name}${ex.reference ? ` · ${ex.reference}` : ""}` : sg.targetId,
        sub: ex
          ? `${t("bank.dated", locale)} ${shortDate(ex.expense_date, locale)} · ${rands(sg.outstandingCents)}`
          : null,
      };
    });
  };

  const last = imports[0];
  const knownErrors = new Set([
    "not_found", "wrong_direction", "not_an_invoice", "already_settled", "more_than_owed",
  ]);

  return (
    <PageContainer>
      {/* A Link styled as a button, not a <button> inside a <Link>: an interactive element
          nested in another is invalid HTML and announced twice by a screen reader. */}
      <PageHeader
        title={t("bank.title", locale)}
        lead={t("bank.lead", locale)}
        actions={
          <Link href="/banking/import" className={buttonVariants({ variant: "primary" })}>
            {t("bank.loadStatement", locale)}
          </Link>
        }
      />

      <Flash
        tone="error"
        message={sp.error ? (knownErrors.has(sp.error) ? t(`bank.err.${sp.error}`, locale) : errorMessage(sp.error, locale)) : undefined}
      />
      <Flash
        inline
        tone="success"
        message={
          sp.imported
            ? t("bank.importedFlash", locale)
                .replace("{n}", sp.imported)
                .replace("{seen}", sp.seen ?? sp.imported)
            : undefined
        }
      />
      <Flash tone="success" message={sp.matched ? t("bank.matchedFlash", locale) : undefined} />
      <Flash tone="info" message={sp.already ? t("bank.alreadyFlash", locale) : undefined} />
      <Flash tone="success" message={sp.undone ? t("bank.undoneFlash", locale) : undefined} />
      <Flash tone="success" message={sp.aside ? t("bank.asideFlash", locale) : undefined} />
      <Flash tone="success" message={sp.restored ? t("bank.restoredFlash", locale) : undefined} />
      <Flash tone="success" message={sp.removed ? t("bank.removedFlash", locale) : undefined} />

      {lines.length === 0 ? (
        <GetStarted title={t("bank.emptyTitle", locale)} hint={t("bank.emptyBody", locale)} />
      ) : (
        <>
          <StatGrid columns={2}>
            <Stat
              size="md" label={t("bank.statOpenIn", locale)} value={rands(sumOf(comeIn))}
              delta={countLabel(comeIn.length, "bank.paymentOne", "bank.paymentMany", locale)} href={comeIn.length > 0 ? "/banking?show=in" : undefined}
            />
            <Stat
              size="md" label={t("bank.statOpenOut", locale)} value={rands(sumOf(goneOut))}
              delta={countLabel(goneOut.length, "bank.paymentOne", "bank.paymentMany", locale)} href={goneOut.length > 0 ? "/banking?show=out" : undefined}
            />
          </StatGrid>

          <FilterBar
            path="/banking" search={search} groups={filterGroups} filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clearAll", locale)}
            searchField={{ label: t("bank.search", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("bank.searchHint", locale) }}
          />

          <section aria-labelledby="bank-open" className="flex flex-col gap-3">
            <ListHeading id="bank-open" count={unmatched.length}>{t("bank.openTitle", locale)}</ListHeading>
            {unmatched.length > 0 ? (
              <RowList>
                {unmatched.map((line) => {
                  const suggestions = viewsFor(line);
                  return (
                    <BankLineRow
                      key={line.id} locale={locale} line={line} suggestions={suggestions}
                      {...(suggestions.length > 0 ? { insteadInMenu: insteadFor(line, true) } : { instead: insteadFor(line, false) })}
                    />
                  );
                })}
              </RowList>
            ) : filtered.active && open.length > 0 ? (
              <NoMatches title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearHref={filtered.clearHref} clearLabel={t("empty.clearFilters", locale)} />
            ) : (
              <AllClear title={t("bank.allClearTitle", locale)} hint={t("bank.allClearBody", locale)} />
            )}
          </section>

          {/* Set aside and done are history to look back at, not work to do, so each is a
              disclosure with its count. Done in particular grows by every line matched. */}
          {aside.length > 0 ? (
            <Disclosure summary={t("bank.asideTitle", locale)} meta={num(aside.length)}>
              <p className="mb-3 text-sm text-ink-muted">{t("bank.setAsideNote", locale)}</p>
              <RowList bleed>{aside.map((line) => <BankLineRow key={line.id} locale={locale} line={line} />)}</RowList>
            </Disclosure>
          ) : null}

          {matched.length > 0 ? (
            <Disclosure summary={t("bank.doneTitle", locale)} meta={num(matched.length)}>
              <RowList bleed>
                {matched.map((line) => (
                  <BankLineRow
                    key={line.id} locale={locale} line={line}
                    matched={settled.get(line.matched_document_id ?? line.matched_expense_id ?? "") ?? null}
                  />
                ))}
              </RowList>
            </Disclosure>
          ) : null}

          {/* When the last statement came in: looked at once in a while, so it stands last. */}
          <p className="text-sm text-ink-muted">
            {[
              last
                ? t("bank.lastImport", locale)
                    .replace("{what}", () => last.account_label || last.file_name || t("bank.aStatement", locale))
                    .replace("{when}", whenText(last.imported_at, locale))
                    .replace("{added}", String(last.rows_added))
                    .replace("{seen}", String(last.rows_in_file))
                : null,
              lines.length >= LINE_LIMIT ? t("bank.newestOnly", locale).replace("{n}", num(LINE_LIMIT)) : null,
            ].filter(Boolean).join(" ")}
          </p>
        </>
      )}
    </PageContainer>
  );
}
