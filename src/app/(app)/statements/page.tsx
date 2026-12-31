import Link from "next/link";
import { Table, Thead, Tbody, Tr, Th, Td, PhoneLine } from "@/components/ui/table";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { readPartnerStatement } from "@/lib/statement-read";
import {
  withRunningBalance, statementTotals, statementLabel, defaultStatementPeriod,
  AGEING_BUCKETS, EMPTY_AGEING, type StatementRow, type Ageing,
} from "@/lib/statement";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { AllClear, GetStarted } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DownloadIcon } from "@/components/ui/icons";
import { StatementCustomer } from "./picker";
import { SendStatement } from "@/components/statements/send-statement";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { isoDateOrNull, supplierStatementPeriods } from "@/lib/supplier-statement";
import { OwedNow } from "@/components/books/owed-now";
import { ChangeDates } from "@/components/books/change-dates";
import { dateWords } from "@/components/books/date-words";
import { Sum, SumRow } from "@/components/ui/sum";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";

type Party = { key: string; label: string; farm_id: string | null; client_id: string | null };

/**
 * A statement of account: what this customer owes, and how it got there.
 *
 * The arithmetic is entirely in SQL (`app.partner_statement`, `app.partner_ageing`), so
 * this page, the PDF and the CSV cannot disagree, and neither can drift from what the
 * database would say. AutoVault assembles the same document in a 544-line API route and
 * gets six things wrong, every one of them a consequence of reconstructing a ledger from
 * whatever rows happen to be there rather than reading it.
 *
 * The one that matters most is the opening balance. AutoVault filters by date and starts
 * the running balance at zero, so a March statement shows nothing owed from February and
 * the closing figure is not what the customer owes, it is what they were billed in
 * March. The first row here is `Balance brought forward` for exactly that reason.
 */
export default async function StatementsPage({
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

  const supabase = await createClient();
  // Default to the last 90 days rather than the calendar month: a farm invoice on 30-day
  // terms issued last month is the whole point of the screen, and a month-to-date window
  // opens on an empty table for most of every month.
  const period = defaultStatementPeriod();
  // A hand-edited or truncated date falls back to the default rather than reaching the
  // statement query, which refuses it (and reads now fail loudly).
  const from = isoDateOrNull(sp.from) ?? period.from;
  const to = isoDateOrNull(sp.to) ?? period.to;

  // Everyone this partner has ever billed, farms they are linked to and clients in their
  // own book. Both, in one list, because a partner does not think of them as two kinds.
  const partyResults = await Promise.all([
    supabase
      .from("workshop_links")
      .select("farm_id, farms(id, name)")
      .eq("workshop_id", workshop.id)
      .eq("status", "active")
      .is("deleted_at", null),
    supabase
      .from("partner_clients")
      .select("id, name, farm_id")
      .eq("workshop_id", workshop.id)
      .is("deleted_at", null)
      .order("name"),
  ]);
  mustAll(partyResults, "statements:parties");
  const [{ data: linkData }, { data: clientData }] = partyResults;

  const farmParties: Party[] = [];
  for (const l of (linkData ?? []) as {
    farm_id: string;
    farms: { id: string; name: string } | { id: string; name: string }[] | null;
  }[]) {
    // PostgREST types an embedded relation as an array; it is one row here.
    const f = Array.isArray(l.farms) ? l.farms[0] : l.farms;
    if (f) farmParties.push({ key: `farm:${f.id}`, label: f.name, farm_id: f.id, client_id: null });
  }
  // A client-book row that has been LINKED to a farm is that farm, the documents are
  // addressed to the farm, not to the client record. Listing both put the same customer
  // in the picker twice, and choosing the second one showed R0 owed by somebody who owes
  // you money. Found by opening the page, not by reading it.
  const clientParties: Party[] = ((clientData ?? []) as { id: string; name: string; farm_id: string | null }[])
    .filter((c) => c.farm_id == null)
    .map((c) => ({ key: `client:${c.id}`, label: c.name, farm_id: null, client_id: c.id }));

  const parties: Party[] = [...farmParties, ...clientParties].sort((a, b) => a.label.localeCompare(b.label));

  // Default to whoever owes the most rather than whoever is first alphabetically. Opening
  // on a customer with a zero balance makes the whole screen look broken.
  let selected: Party | null = parties.find((p) => p.key === sp.party) ?? null;
  if (!selected && parties.length > 0) {
    const owed = await Promise.all(
      parties.map(async (p) => {
        const data = must(
          await supabase.rpc("partner_ageing", {
            p_workshop: workshop.id, p_farm: p.farm_id, p_client: p.client_id,
          }),
          "statements:default-party",
        );
        return { p, cents: ((data ?? []) as Ageing[])[0]?.total_cents ?? 0 };
      }),
    );
    owed.sort((a, b) => b.cents - a.cents);
    selected = owed[0].p;
  }

  let rows: StatementRow[] = [];
  let ageing: Ageing = EMPTY_AGEING;
  if (selected) {
    const statementResults = await Promise.all([
      readPartnerStatement(supabase, {
        p_workshop: workshop.id,
        p_farm: selected.farm_id,
        p_client: selected.client_id,
        p_from: from,
        p_to: to,
      }),
      supabase.rpc("partner_ageing", {
        p_workshop: workshop.id,
        p_farm: selected.farm_id,
        p_client: selected.client_id,
      }),
    ]);
    // A failed read here showed R0 owed and an empty ledger for somebody who owes money.
    mustAll(statementResults, "statements:ledger");
    const [{ data: stmt }, { data: aged }] = statementResults;
    rows = (stmt ?? []) as StatementRow[];
    const agedRows = (aged ?? []) as Ageing[];
    ageing = agedRows[0] ?? EMPTY_AGEING;
  }

  // Their billing address, so "send" is one tap rather than a lookup.
  let recipientEmail = "";
  if (selected) {
    // Only a prefill: without it the address is typed, so a failure is reported and skipped.
    const whoResult = selected.farm_id
      ? await supabase.from("farms").select("billing_email").eq("id", selected.farm_id).maybeSingle()
      : await supabase.from("partner_clients").select("email").eq("id", selected.client_id!).maybeSingle();
    const who = soft<{ billing_email?: string | null; email?: string | null } | null>(whoResult, "statements:recipient-email");
    const w = (who ?? {}) as { billing_email?: string | null; email?: string | null };
    recipientEmail = w.billing_email ?? w.email ?? "";
  }

  const lines = withRunningBalance(rows);
  const totals = statementTotals(rows);
  const csvHref = selected
    ? `/api/statements/csv?party=${encodeURIComponent(selected.key)}&from=${from}&to=${to}&as=xlsx`
    : "#";
  const pdfHref = selected
    ? `/api/statements/pdf?party=${encodeURIComponent(selected.key)}&from=${from}&to=${to}`
    : "#";

  return (
    <PageContainer>
      <PageHeader
        title={t("statement.title", locale)}
        lead={t("statement.tagline", locale)}
        infoKey="statements"
        locale={locale}
        // The last step of the monthly-account workflow. Without it a customer who pays off a statement could be emailed
        // six invoices and no statement. The two files stand under the statement itself.
        actions={selected ? (
          // Its own form for each customer: one half filled in for the last customer must never go to this one.
          <SendStatement key={selected.key} party={selected.key} from={from} to={to} defaultEmail={recipientEmail} locale={locale} />
        ) : undefined}
      />

      {parties.length === 0 ? (
        <GetStarted
          title={t("statement.noneTitle", locale)}
          hint={t("statement.noneBody", locale)}
          action={
            <Link href="/contractor/clients" className={buttonVariants({ variant: "primary" })}>
              {t("statement.addClient", locale)}
            </Link>
          }
        />
      ) : (
        <>
          {/* Whose account, what they owe and how old it is: the question. The list under it is the answer. */}
          <OwedNow
            label={t("statement.owedNow", locale)}
            hint={t("statement.ageingHint", locale)}
            totalCents={ageing.total_cents}
            ages={AGEING_BUCKETS.map((b) => ({ key: b.key, label: t(`statement.age.${b.key}`, locale), cents: ageing[b.field], late: b.key !== "current" }))}
            none={t("statement.nothingOwed", locale)}
          >
            <StatementCustomer parties={parties} selected={selected?.key ?? ""} label={t("statement.customer", locale)} />
          </OwedNow>

          <Card data-span="full">
            <CardHeader
              action={
                <ChangeDates
                  path="/statements" keep={selected ? { party: selected.key } : undefined} from={from} to={to}
                  quick={supplierStatementPeriods().map((p) => ({ ...p, label: t(`supplierStatement.period.${p.key}`, locale) }))}
                  words={dateWords(locale)}
                />
              }
            >
              <CardTitle>{t("statement.ledgerTitle", locale)}</CardTitle>
              <p className="mt-1 text-sm text-ink-muted">
                {keepWords(t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale)))}
              </p>
            </CardHeader>

            {lines.length === 0 ? (
              <AllClear title={t("statement.emptyTitle", locale)} hint={t("statement.emptyBody", locale)} />
            ) : (
              <>
                  <Table stacked className="lg:min-w-[36rem]">
                    <Thead>
                      <Tr className="text-left text-sand-500">
                        <Th className="font-medium">{t("statement.date", locale)}</Th>
                        <Th className="font-medium">{t("statement.what", locale)}</Th>
                        <Th className="text-right font-medium">{t("statement.charged", locale)}</Th>
                        <Th className="text-right font-medium">{t("statement.paidOff", locale)}</Th>
                        <Th className="text-right font-medium">{t("statement.balance", locale)}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {lines.map((l, i) => (
                        <Tr key={`${l.kind}-${l.document_id ?? i}`}>
                          <Td laptop label={t("statement.date", locale)} className="whitespace-nowrap text-sand-600">{shortDate(l.entry_date, locale)}</Td>
                          <Td lead label={t("statement.what", locale)}>
                            <span className="text-sand-900">{statementLabel(l, locale)}</span>
                            {l.reference ? (
                              l.document_id ? (
                                <Link
                                  href={`/documents/${l.document_id}`}
                                  className="focus-ring ml-2 rounded text-brand-ink underline-offset-2 hover:underline"
                                >
                                  {l.reference}
                                </Link>
                              ) : (
                                <span className="ml-2 text-sand-500">{l.reference}</span>
                              )
                            ) : null}
                            <PhoneLine>{shortDate(l.entry_date, locale)} · {t("statement.balance", locale)} {rands(l.balance_cents)}</PhoneLine>
                          </Td>
                          <Td figure label={t("statement.charged", locale)} className="text-right tabular-nums text-sand-900">
                            {l.debit_cents ? rands(l.debit_cents) : ""}
                          </Td>
                          <Td figure label={t("statement.paidOff", locale)} className="text-right tabular-nums text-sand-900">
                            {l.credit_cents ? <><span aria-hidden className="lg:hidden">−</span>{rands(l.credit_cents)}</> : ""}
                          </Td>
                          <Td laptop label={t("statement.balance", locale)} className="text-right font-medium tabular-nums text-sand-900">
                            {rands(l.balance_cents)}
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>

                <Sum className="mt-4 ml-auto border-t border-sand-200 pt-3 sm:max-w-sm">
                  <SumRow label={t("statement.opening", locale)}>{rands(totals.openingCents)}</SumRow>
                  <SumRow label={t("statement.invoiced", locale)}>{rands(totals.invoicedCents)}</SumRow>
                  {totals.creditedCents > 0 ? <SumRow label={t("statement.credited", locale)}>{lessRands(totals.creditedCents)}</SumRow> : null}
                  <SumRow label={t("statement.received", locale)}>{lessRands(totals.paidCents)}</SumRow>
                  {totals.writtenOffCents > 0 ? <SumRow label={t("statement.writtenOff", locale)}>{lessRands(totals.writtenOffCents)}</SumRow> : null}
                  <SumRow total label={t("statement.closing", locale)}>{rands(totals.closingCents)}</SumRow>
                </Sum>
                <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:grow">
                  <DownloadLink href={pdfHref} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                    <DownloadIcon className="text-lg" /> {t("statement.pdf", locale)}
                  </DownloadLink>
                  <DownloadLink href={csvHref} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                    <DownloadIcon className="text-lg" /> {t("statement.csv", locale)}
                  </DownloadLink>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </PageContainer>
  );
}
