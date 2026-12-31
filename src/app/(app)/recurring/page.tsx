import { errorMessage } from "@/lib/errors";
import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { shortDate } from "@/lib/format";
import { isDue, isLive, type Schedule, scheduleNetCents, scheduleTotalCents, timesAYear, type ScheduleLine } from "@/lib/recurring";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ScheduleForm } from "@/components/recurring/schedule-form";
import { mustAll } from "@/lib/supabase/must";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { Stat, StatGrid } from "@/components/ui/stat";
import { DocumentsIcon } from "@/components/ui/icons";
import { readAll } from "@/lib/supabase/read-all";
import { rands } from "@/lib/money";

export const dynamic = "force-dynamic";

type Party = { key: string; label: string; farm_id: string | null; client_id: string | null };

/**
 * Standing invoices (G8).
 *
 * The failure this screen exists to prevent is not billing the wrong amount, it is
 * forgetting entirely. A monthly service contract that nobody raises for three months is
 * three months of income that simply never happened, and there was nothing anywhere to
 * notice it. So the list leads with what goes out tonight, and says who each one bills and
 * for how much (29 Dec 2026): a name and a date alone sent people into every one to look.
 */
export default async function RecurringPage({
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
  const results = await Promise.all([
    supabase.from("recurring_invoices").select("*").is("deleted_at", null).order("next_issue_date"),
    supabase
      .from("workshop_links")
      .select("farm_id, farms(id, name)")
      .eq("workshop_id", workshop.id)
      .eq("status", "active")
      .is("deleted_at", null),
    supabase.from("partner_clients").select("id, name").is("deleted_at", null).order("name"),
    readAll<ScheduleLine & { recurring_id: string }>(() => supabase
      .from("recurring_invoice_lines")
      .select("id, recurring_id, sort_order, description, qty, unit_price_cents, discount_cents")
      .is("deleted_at", null)),
  ]);
  // A failed read must not say "nothing due": forgetting to bill is what this screen prevents.
  mustAll(results, "recurring:list");
  const [{ data: scheduleData }, { data: linkData }, { data: clientData }, { data: lineData }] = results;

  const schedules = (scheduleData ?? []) as Schedule[];

  // The same recipient set the document form offers, so a schedule cannot be aimed
  // anywhere a one-off invoice could not.
  const parties: Party[] = [
    // PostgREST types an embedded row as an array; take the first (there is exactly one).
    ...((linkData ?? []) as unknown as { farm_id: string; farms: { name: string }[] | { name: string } | null }[]).map((l) => ({
      key: `farm:${l.farm_id}`,
      label: (Array.isArray(l.farms) ? l.farms[0]?.name : l.farms?.name) ?? l.farm_id,
      farm_id: l.farm_id,
      client_id: null,
    })),
    ...((clientData ?? []) as { id: string; name: string }[]).map((c) => ({
      key: `client:${c.id}`,
      label: c.name,
      farm_id: null,
      client_id: c.id,
    })),
  ];

  const names = new Map(parties.map((p) => [p.key, p.label]));
  const linesOf = new Map<string, ScheduleLine[]>();
  for (const l of (lineData ?? []) as (ScheduleLine & { recurring_id: string })[]) linesOf.set(l.recurring_id, [...(linesOf.get(l.recurring_id) ?? []), l]);
  const eachTime = (s: Schedule) => scheduleTotalCents(linesOf.get(s.id) ?? [], s.vat_rate_bps, s.discount_cents);

  // What goes out tonight first, then by date, and what no longer goes out last.
  const place = (s: Schedule) => (isDue(s) ? 0 : isLive(s) ? 1 : 2);
  const shown = [...schedules].sort((a, b) => place(a) - place(b) || a.next_issue_date.localeCompare(b.next_issue_date));
  const due = schedules.filter((s) => isDue(s));
  const aYear = schedules.filter((s) => isLive(s)).reduce((sum, s) => sum + scheduleNetCents(linesOf.get(s.id) ?? [], s.discount_cents) * timesAYear(s.cadence), 0);
  const form = (
    <ScheduleForm locale={locale} parties={parties} defaultVatBps={workshop.vat_registered === false ? 0 : 1500} />
  );

  return (
    <PageContainer>
      <PageHeader title={t("recurring.title", locale)} infoKey="recurring" locale={locale} actions={schedules.length > 0 ? form : undefined} />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.deleted ? t("recurring.deletedFlash", locale) : undefined} />

      {schedules.length === 0 ? (
        <GetStarted icon={<DocumentsIcon />} title={t("recurring.emptyTitle", locale)} hint={t("recurring.emptyBody", locale)} action={form} />
      ) : (
        <>
          <StatGrid columns={2}>
            <Stat size="md" label={t("recurring.tonight", locale)} value={rands(due.reduce((sum, s) => sum + eachTime(s), 0))} tone={due.length > 0 ? "brand" : "default"} />
            <Stat size="md" label={t("recurring.aYear", locale)} value={rands(aYear)} />
          </StatGrid>
          <RowList>
            {shown.map((s) => {
              const live = isLive(s);
              const empty = !linesOf.has(s.id);
              return (
                <LinkRow
                  key={s.id}
                  href={`/recurring/${s.id}`}
                  title={s.name}
                  figure={empty ? undefined : rands(eachTime(s))}
                  figureNote={t(`cadence.${s.cadence}`, locale)}
                  sub={names.get(s.farm_id ? `farm:${s.farm_id}` : `client:${s.partner_client_id}`) ?? s.bill_to_name}
                  badges={
                    <>
                      {isDue(s) && !empty ? <Badge tone="brand">{t("recurring.dueBadge", locale)}</Badge> : null}
                      {live && empty ? <Badge tone="warning">{t("recurring.emptyBadge", locale)}</Badge> : null}
                      {live && s.auto_send ? <Badge tone="info">{t("recurring.autoSendBadge", locale)}</Badge> : null}
                      {!live ? <Badge tone="neutral">{t("recurring.pausedBadge", locale)}</Badge> : null}
                    </>
                  }
                  meta={live ? `${t("recurring.nextOn", locale)} ${shortDate(s.next_issue_date, locale)}` : t("recurring.stopped", locale)}
                />
              );
            })}
          </RowList>
        </>
      )}
    </PageContainer>
  );
}
