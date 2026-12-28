import Link from "next/link";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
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
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AllClear, GetStarted } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DownloadIcon } from "@/components/ui/icons";
import { StatementPicker } from "./picker";
import { SendStatement } from "@/components/statements/send-statement";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { isoDateOrNull } from "@/lib/supplier-statement";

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
    ? `/api/statements/csv?party=${encodeURIComponent(selected.key)}&from=${from}&to=${to}`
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
        actions={selected ? (
          <>
            {/* The last step of the monthly-account workflow. Without it a customer who
                pays off a statement could be emailed six invoices and no statement. First on a phone,
                where the first button takes the whole row; the two files share the next one. */}
            <div className="sm:order-last [&>*]:w-full sm:[&>*]:w-auto">
              <SendStatement
                party={selected.key}
                from={from}
                to={to}
                defaultEmail={recipientEmail}
                locale={locale}
              />
            </div>
            <DownloadLink href={pdfHref} className={buttonVariants({ variant: "secondary" })} labels={downloadLabels(locale)}>
              <DownloadIcon className="text-lg" /> {t("statement.pdf", locale)}
            </DownloadLink>
            <DownloadLink href={csvHref} className={buttonVariants({ variant: "secondary" })} labels={downloadLabels(locale)}>
              <DownloadIcon className="text-lg" /> {t("statement.csv", locale)}
            </DownloadLink>
          </>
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
          <StatementPicker parties={parties} selected={selected?.key ?? ""} from={from} to={to} locale={locale} />

          {/* Ageing first: "how much is late" is the question, and the ledger is the answer. */}
          <Card>
            <CardHeader>
              <CardTitle>{t("statement.owedNow", locale)}</CardTitle>
            </CardHeader>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
              <Stat
                size="md"
                label={t("statement.totalOwed", locale)}
                value={rands(ageing.total_cents)}
                tone={ageing.total_cents > 0 ? "brand" : "default"}
              />
              {AGEING_BUCKETS.map((b) => {
                const cents = ageing[b.field];
                return (
                  <Stat
                    key={b.key}
                    size="md"
                    label={t(`statement.age.${b.key}`, locale)}
                    value={rands(cents)}
                    tone={cents > 0 && b.key !== "current" ? "due" : "default"}
                  />
                );
              })}
            </div>
            <p className="mt-2 text-sm text-sand-500">{t("statement.ageingHint", locale)}</p>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {selected?.label}
                <Badge tone="neutral" wrap className="ml-2 align-middle">
                  {t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale))}
                </Badge>
              </CardTitle>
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
                          <Td label={t("statement.date", locale)} className="whitespace-nowrap text-sand-600">{shortDate(l.entry_date, locale)}</Td>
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
                          </Td>
                          <Td label={t("statement.charged", locale)} className="text-right tabular-nums text-sand-900">
                            {l.debit_cents ? rands(l.debit_cents) : ""}
                          </Td>
                          <Td label={t("statement.paidOff", locale)} className="text-right tabular-nums text-sand-900">
                            {l.credit_cents ? rands(l.credit_cents) : ""}
                          </Td>
                          <Td label={t("statement.balance", locale)} className="text-right font-medium tabular-nums text-sand-900">
                            {rands(l.balance_cents)}
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>

                <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 border-t border-sand-200 pt-3 text-sm sm:max-w-sm">
                  <dt className="text-sand-600">{t("statement.opening", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-900">{rands(totals.openingCents)}</dd>
                  <dt className="text-sand-600">{t("statement.invoiced", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-900">{rands(totals.invoicedCents)}</dd>
                  {totals.creditedCents > 0 ? (
                    <>
                      <dt className="text-sand-600">{t("statement.credited", locale)}</dt>
                      <dd className="text-right tabular-nums text-sand-900">{lessRands(totals.creditedCents)}</dd>
                    </>
                  ) : null}
                  <dt className="text-sand-600">{t("statement.received", locale)}</dt>
                  <dd className="text-right tabular-nums text-sand-900">{lessRands(totals.paidCents)}</dd>
                  {totals.writtenOffCents > 0 ? (
                    <>
                      <dt className="text-sand-600">{t("statement.writtenOff", locale)}</dt>
                      <dd className="text-right tabular-nums text-sand-900">{lessRands(totals.writtenOffCents)}</dd>
                    </>
                  ) : null}
                  <dt className="pt-1 font-semibold text-sand-900">{t("statement.closing", locale)}</dt>
                  <dd className="pt-1 text-right font-semibold tabular-nums text-sand-900">
                    {rands(totals.closingCents)}
                  </dd>
                </dl>
              </>
            )}
          </Card>
        </>
      )}
    </PageContainer>
  );
}
