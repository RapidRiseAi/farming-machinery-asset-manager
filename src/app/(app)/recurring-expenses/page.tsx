import { errorMessage } from "@/lib/errors";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import {
  isDue,
  isLive,
  scheduleTotalCents,
  annualisedExCents,
  SCHEDULE_ERROR_KEYS,
  type ExpenseSchedule,
} from "@/lib/recurring-expenses";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ExpenseScheduleForm } from "@/components/recurring-expenses/schedule-form";
import { must } from "@/lib/supabase/must";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { Stat, StatGrid } from "@/components/ui/stat";
import { ReceiptIcon } from "@/components/ui/icons";

export const dynamic = "force-dynamic";

/**
 * Standing costs (G19), the cost-side mirror of `/recurring`.
 *
 * The failure this screen exists to prevent is not paying the wrong amount, it is not
 * RECORDING the payment. Rent that goes off by debit order and is never captured leaves a
 * partner reading a profit figure that is too high, an input-VAT claim that is too small
 * and a creditors list that is too short, and nothing anywhere says so, because the row
 * that would have said it was never written. So the list leads with what is about to go
 * out, not with what exists.
 */
export default async function RecurringExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect("/expenses");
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
  // The due list and the committed total come from this: a failed read is the error screen,
  // not "nothing about to go out".
  const data = must(
    await supabase
      .from("recurring_expenses")
      .select("*")
      .is("deleted_at", null)
      .order("next_due_date"),
    "recurring-expenses:list",
  );

  const schedules = (data ?? []) as ExpenseSchedule[];
  const due = schedules.filter((s) => isDue(s));
  // What goes off tonight first, then by date, and what no longer runs last.
  const place = (s: ExpenseSchedule) => (isDue(s) ? 0 : isLive(s) ? 1 : 2);
  const shown = [...schedules].sort((a, b) => place(a) - place(b) || a.next_due_date.localeCompare(b.next_due_date));

  // What the partner has committed to over a year, across everything still running. The
  // number that makes somebody open a schedule they have not looked at since they set it
  // up, a monthly figure never does.
  const committedExCents = schedules.filter((s) => isLive(s)).reduce((sum, s) => sum + annualisedExCents(s), 0);
  const dueTotalCents = due.reduce((sum, s) => sum + scheduleTotalCents(s), 0);

  const errorKey = sp.error ? SCHEDULE_ERROR_KEYS[sp.error] : undefined;
  const form = <ExpenseScheduleForm locale={locale} vatRegistered={workshop.vat_registered !== false} />;

  return (
    <PageContainer>
      <PageHeader title={t("recexp.title", locale)} lead={t("recexp.lead", locale)} actions={schedules.length > 0 ? form : undefined} />

      <Flash tone="error" message={errorKey ? t(errorKey, locale) : errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.deleted ? t("recexp.deletedFlash", locale) : undefined} />

      {schedules.length === 0 ? (
        <GetStarted icon={<ReceiptIcon />} title={t("recexp.emptyTitle", locale)} hint={t("recexp.emptyBody", locale)} action={form} />
      ) : (
        <>
          <StatGrid columns={2}>
            <Stat size="md" label={t("recexp.tonight", locale)} value={rands(dueTotalCents)} tone={due.length > 0 ? "due" : "default"} />
            <Stat size="md" label={t("recurring.aYear", locale)} value={rands(committedExCents)} />
          </StatGrid>
          <RowList>
            {shown.map((s) => {
              const live = isLive(s);
              return (
                <LinkRow
                  key={s.id}
                  href={`/recurring-expenses/${s.id}`}
                  title={s.name}
                  figure={rands(scheduleTotalCents(s))}
                  figureNote={t(`cadence.${s.cadence}`, locale)}
                  sub={s.supplier_name}
                  badges={
                    <>
                      {isDue(s) ? <Badge tone="warning">{t("recexp.dueBadge", locale)}</Badge> : null}
                      {s.auto_paid ? <Badge tone="info">{t("recexp.autoPaidBadge", locale)}</Badge> : null}
                      {!live ? <Badge tone="neutral">{t("recexp.pausedBadge", locale)}</Badge> : null}
                    </>
                  }
                  meta={[
                    t(`expenseCategory.${s.category}`, locale),
                    live ? `${t("recexp.nextOn", locale)} ${shortDate(s.next_due_date, locale)}` : t("recexp.stopped", locale),
                  ].join(" · ")}
                />
              );
            })}
          </RowList>
        </>
      )}
    </PageContainer>
  );
}
