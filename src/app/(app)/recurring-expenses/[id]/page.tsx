import { errorMessage } from "@/lib/errors";
import { notFound, redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate, vatPercent } from "@/lib/format";
import { type Expense } from "@/lib/expenses";
import { advanceByCadence, isLive, scheduleTotalCents, annualisedExCents, SCHEDULE_ERROR_KEYS, type ExpenseSchedule } from "@/lib/recurring-expenses";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { Fact, FactList } from "@/components/ui/facts";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TrashIcon, PauseIcon, PlayIcon } from "@/components/ui/icons";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { toggleExpenseSchedule, runExpenseScheduleNow, deleteExpenseSchedule } from "../actions";
import { must } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";
import { ActionMenu } from "@/components/ui/action-menu";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { Sum, SumRow } from "@/components/ui/sum";
import { ExpenseScheduleForm } from "@/components/recurring-expenses/schedule-form";

export const dynamic = "force-dynamic";

/** One standing cost: what it pays, who it pays, and when it next goes out. */
export default async function ExpenseSchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect("/expenses");
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  const supabase = await createClient();
  const data = must(
    await supabase
      .from("recurring_expenses")
      .select("*")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "recurring-expenses:detail",
  );
  const schedule = data as ExpenseSchedule | null;
  if (!schedule) notFound();

  // What this schedule has actually produced. The proof that it is working, and the first
  // place to look when a partner thinks it is not. Only the most recent one is recorded
  // (`last_expense_id`), the generated rows are ordinary expenses with no back-pointer,
  // deliberately, so nothing downstream has to know this feature exists.
  // A failed read is the error screen, not a schedule that looks as if it never captured.
  const lastData = schedule.last_expense_id
    ? must(
        await supabase
          .from("partner_expenses")
          .select("id, supplier_name, expense_date, paid_on, amount_cents, vat_cents")
          .eq("id", schedule.last_expense_id)
          .is("deleted_at", null)
          .maybeSingle(),
        "recurring-expenses:last-captured",
      )
    : null;
  const last = lastData as Pick<Expense, "id" | "supplier_name" | "expense_date" | "paid_on" | "amount_cents" | "vat_cents"> | null;

  const live = isLive(schedule);
  const totalCents = scheduleTotalCents(schedule);
  const errorKey = sp.error ? SCHEDULE_ERROR_KEYS[sp.error] : undefined;

  const scheduleId = <input type="hidden" name="schedule_id" value={schedule.id} />;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  return (
    <PageContainer>
      <PageHeader
        title={schedule.name}
        back={{ href: backHref(sp.from, "/recurring-expenses"), label: t("recexp.title", locale) }}
        badge={
          !live ? <Badge tone="warning">{t("recexp.pausedBadge", locale)}</Badge>
          : schedule.auto_paid ? <Badge tone="info">{t("recexp.autoPaidBadge", locale)}</Badge>
          : undefined
        }
        meta={[schedule.supplier_name, t(`cadence.${schedule.cadence}`, locale)].filter(Boolean).join(" · ")}
        menu={
          <ActionMenu title={schedule.name} label={t("nav.more", locale)} closeLabel={closeLabel}>
            <form action={toggleExpenseSchedule}>
              {scheduleId}
              <input type="hidden" name="active" value={schedule.active ? "0" : "1"} />
              <SubmitButton look="menuItem" leftIcon={schedule.active ? <PauseIcon /> : <PlayIcon />}>{t(schedule.active ? "recexp.pause" : "recexp.resume", locale)}</SubmitButton>
            </form>
            <ConfirmDialog
              action={deleteExpenseSchedule}
              triggerLook="menuItem"
              triggerLabel={t("common.remove", locale)}
              triggerIcon={<TrashIcon />}
              title={t("recexp.deleteTitle", locale)}
              intro={schedule.name}
              consequences={[t("recexp.deleteConsequence", locale), t("recexp.deleteKeepsHistory", locale)]}
              confirmLabel={t("common.remove", locale)}
              cancelLabel={cancelLabel}
              closeLabel={closeLabel}
            >
              {scheduleId}
            </ConfirmDialog>
          </ActionMenu>
        }
        actions={
          <ConfirmDialog
            action={runExpenseScheduleNow}
            triggerLabel={t("recexp.captureNow", locale)}
            triggerVariant="primary"
            tone="brand"
            title={t("recexp.captureNowTitle", locale)}
            intro={t("recexp.captureNowBody", locale)}
            facts={[
              { label: t("recexp.eachTime", locale), value: rands(totalCents) },
              { label: t("recexp.supplier", locale), value: schedule.supplier_name },
            ]}
            consequences={[
              schedule.auto_paid ? t("recexp.captureNowPaid", locale) : t("recexp.captureNowOwing", locale),
              t("recexp.captureNowIdempotent", locale),
            ]}
            confirmLabel={t("recexp.captureNow", locale)}
            cancelLabel={cancelLabel}
            closeLabel={closeLabel}
          >
            {scheduleId}
          </ConfirmDialog>
        }
      />

      <Flash tone="error" message={errorKey ? t(errorKey, locale) : errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.captured ? t("recexp.capturedFlash", locale) : undefined} />
      <Flash tone="info" message={sp.nothing ? t("recexp.nothingFlash", locale) : undefined} />

      <Card>
        <CardHeader><CardTitle>{t("recexp.whatItCosts", locale)}</CardTitle></CardHeader>
        <Sum>
          {schedule.vat_cents > 0 ? (
            <>
              <SumRow label={t("recexp.exVat", locale)}>{rands(schedule.amount_cents)}</SumRow>
              <SumRow label={`${t("recexp.vat", locale)} (${vatPercent(schedule.vat_rate_bps)})`}>{rands(schedule.vat_cents)}</SumRow>
            </>
          ) : null}
          <SumRow total={schedule.vat_cents > 0} strong label={t("recexp.eachTime", locale)}>{rands(totalCents)}</SumRow>
          {/* The same commitment read the other way round. R4 500 a month is easy to leave
              alone; R54 000 a year is what makes somebody check it is still the right
              amount. */}
          <SumRow label={t("recurring.aYear", locale)}>{rands(annualisedExCents(schedule))}</SumRow>
        </Sum>
        {!schedule.vat_claimable && schedule.vat_cents > 0 ? (
          <p className="mt-3 text-sm text-ink-muted">{t("recexp.notClaimableNote", locale)}</p>
        ) : null}
      </Card>

      <Card>
        <CardHeader
          action={<ExpenseScheduleForm locale={locale} vatRegistered={workshop.vat_registered !== false} schedule={schedule} />}
        >
          <CardTitle>{t("recexp.whenTitle", locale)}</CardTitle>
        </CardHeader>
        <FactList>
          <Fact
            label={t("recexp.nextDue", locale)}
            value={live ? shortDate(schedule.next_due_date, locale) : t("recexp.stopped", locale)}
            hint={live ? t("recurring.thenDate", locale).replace("{date}", shortDate(advanceByCadence(schedule.next_due_date, schedule.cadence), locale)) : undefined}
            wide
          />
          {schedule.ends_on ? <Fact label={t("recexp.endsOn", locale)} value={shortDate(schedule.ends_on, locale)} /> : null}
          <Fact label={t("recexp.category", locale)} value={t(`expenseCategory.${schedule.category}`, locale)} />
          <Fact label={t("recexp.autoPaidShort", locale)} value={t(schedule.auto_paid ? "common.yes" : "common.no", locale)} />
          {schedule.reference ? <Fact label={t("recexp.reference", locale)} value={schedule.reference} /> : null}
        </FactList>
      </Card>

      {last ? (
        <section data-span="full" className="flex flex-col gap-3">
          <ListHeading>{t("recexp.capturedTitle", locale)}</ListHeading>
          <RowList>
            <LinkRow
              href="/expenses"
              title={last.supplier_name}
              figure={rands(last.amount_cents + last.vat_cents)}
              badges={<Badge tone={last.paid_on ? "ok" : "warning"}>{t(last.paid_on ? "recexp.paid" : "recexp.owing", locale)}</Badge>}
              meta={shortDate(last.expense_date, locale)}
            />
          </RowList>
        </section>
      ) : null}
    </PageContainer>
  );
}
