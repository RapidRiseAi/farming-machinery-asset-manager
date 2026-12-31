import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { supplierPositions, EMPTY_POSITION, type Supplier } from "@/lib/suppliers";
import { Card } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { num } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted } from "@/components/ui/empty-state";
import { Field, TextField, TextareaField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { PlusIcon } from "@/components/ui/icons";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { createSupplier } from "./actions";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { supplierError, supplierTerms } from "./supplier-menu";

export const dynamic = "force-dynamic";

/**
 * The supplier book (G18).
 *
 * Before this screen a supplier was a string typed onto an invoice, which meant three
 * things at once: the payables ageing split one business across every spelling of its name,
 * an account number or a payment term had nowhere to live, and a typo created a creditor
 * that would sit on the report for ever because nothing would ever be captured against that
 * spelling again.
 *
 * The list leads with what is OWED rather than with what has been spent. "Who do I owe, and
 * how much" is the question a supplier list gets opened for; total spend is a year-end
 * question and lives on /money.
 */
export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  // Suppliers belong to a workshop, not a farm, a farm reading its contractor's supplier
  // list and terms would be reading the margin behind every quote it is given (F16).
  if (profile.role !== "workshop") redirect("/documents");
  const locale = profile.lang;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  // Running the books here is the `books` product (0492). Denied BEFORE any query runs,
  // so a partner without it never causes the data to be read, let alone rendered.
  const gate = await checkWorkshopEntitlement("financials", profile);
  if (!gate.allowed) {
    return (
      <PageContainer>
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
  const results = await Promise.all([
    supabase
      .from("suppliers")
      .select("*")
      .is("deleted_at", null)
      .order("active", { ascending: false })
      .order("name", { ascending: true }),
    // Only the four columns the rollup needs, every page of them: what is owed to a
    // supplier is summed from all of their invoices, not the first thousand. RLS scopes
    // both queries to this workshop, so neither carries a workshop filter of its own.
    readAll(() => supabase
      .from("partner_expenses")
      .select("supplier_id, amount_cents, vat_cents, paid_on")
      .is("deleted_at", null)),
  ]);
  // What is owed is summed from these: a failed read is the error screen, not R0 owed.
  mustAll(results, "suppliers:list");
  const [{ data: supplierData }, { data: expenseData }] = results;

  const suppliers = (supplierData ?? []) as Supplier[];
  const expenses = (expenseData ?? []) as {
    supplier_id: string | null;
    amount_cents: number;
    vat_cents: number;
    paid_on: string | null;
  }[];

  const positions = supplierPositions(expenses);
  const owedTotal = suppliers.reduce((s, r) => s + (positions.get(r.id)?.owed_cents ?? 0), 0);

  // Invoices still filed under a typed name because nobody has created that supplier. Shown
  // as a count rather than hidden: those are exactly the rows that will keep fragmenting the
  // ageing until somebody files them, and 0481 deliberately will not invent them.
  const unfiledCount = expenses.filter((e) => !e.supplier_id).length;

  const activeCount = suppliers.filter((s) => s.active).length;

  return (
    <PageContainer>
      <PageHeader
        title={t("supplier.title", locale)}
        lead={t("supplier.lead", locale)}
        actions={
          /* Add one. Name is the only thing insisted on; everything else is what the
             workshop happens to know today, and demanding a VAT number to file a supplier
             is how a screen stops being used.

             It was a card of nine fields sitting permanently between the totals and the
             list, so the page opened on a blank form rather than on the suppliers. */
          <DialogForm
            trigger={t("supplier.addTitle", locale)}
            triggerIcon={<PlusIcon />}
            title={t("supplier.addTitle", locale)}
            closeLabel={closeLabel}
          >
            <form action={createSupplier}>
              <DialogFields>
                <TextField name="name" label={t("supplier.name", locale)} required />
                <TextField name="contact_person" label={t("supplier.contact", locale)} hint={t("supplier.contactHint", locale)} />
                <TextField name="phone" type="tel" label={t("supplier.phone", locale)} />
                <TextField name="email" type="email" label={t("supplier.email", locale)} />
                <TextField name="vat_number" label={t("supplier.vatNumber", locale)} hint={t("supplier.vatNumberHint", locale)} />
                <TextField name="account_number" label={t("supplier.accountNumber", locale)} hint={t("supplier.accountNumberHint", locale)} />
                <Field label={t("supplier.terms", locale)} htmlFor="new_terms" hint={t("supplier.termsHint", locale)}>
                  <Input id="new_terms" name="payment_terms_days" inputMode="numeric" />
                </Field>
                <TextField name="address" label={t("supplier.address", locale)} />
                <div className="sm:col-span-2">
                  <TextareaField name="notes" label={t("supplier.notes", locale)} rows={2} />
                </div>
              </DialogFields>
              <DialogActions cancelLabel={cancelLabel}>
                <SubmitButton>{t("supplier.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        }
      />

      <Flash
        tone="error"
        message={supplierError(sp.error, locale)}
      />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.deleted ? t("supplier.deletedFlash", locale) : undefined} />

      {suppliers.length > 0 ? (
        // What is owed leads. The unfiled count is a to-do, so it shows only while there
        // is something to file; a permanent "0" tile was a third of the row saying nothing.
        <StatGrid columns={unfiledCount > 0 ? 3 : 2}>
          <Stat
            label={t("supplier.statOwed", locale)}
            value={rands(owedTotal)}
            tone={owedTotal > 0 ? "due" : "default"}
            size="md"
          />
          <Stat label={t("supplier.statCount", locale)} value={num(activeCount, 0)} size="md" />
          {unfiledCount > 0 ? (
            <Stat
              label={t("supplier.statUnfiled", locale)}
              value={num(unfiledCount, 0)}
              tone="due"
              size="md"
              delta={t("supplier.statUnfiledHint", locale)}
            />
          ) : null}
        </StatGrid>
      ) : null}

      {suppliers.length === 0 ? (
        <Card>
          <GetStarted title={t("supplier.emptyTitle", locale)} hint={t("supplier.emptyBody", locale)} />
        </Card>
      ) : (
        <section className="flex flex-col gap-3">
          <ListHeading count={suppliers.length}>{t("supplier.listTitle", locale)}</ListHeading>
          <RowList>
            {suppliers.map((row) => {
              const pos = positions.get(row.id) ?? EMPTY_POSITION;
              const invoices = pos.invoices === 1 ? t("supplier.invoicesOne", locale) : t("supplier.invoicesMany", locale).replace("{n}", num(pos.invoices, 0));
              return (
                <LinkRow
                  key={row.id}
                  href={`/suppliers/${row.id}`}
                  title={row.name}
                  figure={pos.owed_cents > 0 ? rands(pos.owed_cents) : undefined}
                  sub={[row.contact_person, row.phone].filter(Boolean).join(" · ") || row.email || undefined}
                  badges={row.active ? undefined : <Badge tone="neutral">{t("supplier.inactive", locale)}</Badge>}
                  meta={[
                    pos.owed_cents > 0 ? null : t("supplier.nothingOwed", locale),
                    pos.invoices > 0 ? `${invoices}, ${rands(pos.spent_cents)}` : null,
                    ...supplierTerms(row, locale).slice(0, 1),
                  ].filter(Boolean).join(" · ")}
                />
              );
            })}
          </RowList>
        </section>
      )}

      {unfiledCount > 0 ? (
        <p className="text-sm text-sand-600">{t("supplier.unfiledNote", locale)}</p>
      ) : null}
    </PageContainer>
  );
}
