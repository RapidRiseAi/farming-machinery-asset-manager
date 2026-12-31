import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { shiftMonth } from "@/lib/days";
import { errorMessage } from "@/lib/errors";
import { monthLabel, num } from "@/lib/format";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { routingConfig } from "@/lib/routing/providers";
import { must } from "@/lib/supabase/must";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { amountBox } from "@/lib/typed-number";
import { monthStart, usageCost, type UsageRates } from "@/lib/usage-billing";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { EmptyState } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveUsageRates } from "./actions";

/**
 * Messages, storage and route planning per business, at what they cost Rapid Rise. Internal,
 * English-only like the rest of the RR console. Messages are counted for the month chosen;
 * storage is the nightly measure's last day in that month. Nothing is invoiced from here
 * (20261118120100): customers pay for storage through the allowance and R49 blocks and for paid
 * WhatsApp through the usage ledger, under their spending limit.
 */
export const dynamic = "force-dynamic";

type Usage = { farm_id: string; whatsapp_sent: number; storage_bytes: number };
type RouteUse = { farm_id: string; routes: number; searches: number };

const stored = (bytes: number) => (bytes >= 1_000_000_000 ? `${num(bytes / 1_000_000_000, 2)} GB` : `${num(bytes / 1_000_000, 0)} MB`);
const count = (n: number, one: string, many: string) => `${num(n, 0)} ${n === 1 ? one : many}`;

export default async function AdminUsagePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const thisMonth = monthStart(null).slice(0, 7);
  const asked = monthStart(sp.month).slice(0, 7);
  const month = asked > thisMonth ? thisMonth : asked;
  const next = shiftMonth(month, 1);
  const supabase = await createClient();
  const svc = createServiceClient();

  // Route planning (20261111090000): requests per business, and trips planned, this month.
  // The founder's rule: Mapbox until trips pass about a thousand a month, then the own server.
  const [ratesRes, usageRes, routeRes, planned] = await Promise.all([
    supabase.from("usage_rates").select("whatsapp_message_cents, storage_gb_month_cents").maybeSingle(),
    readAll<Usage>(() => svc.rpc("usage_for_month", { p_month: `${month}-01` }), { key: "farm_id" }),
    readAll<RouteUse>(() => svc.from("routing_usage").select("farm_id, routes, searches").eq("month", `${month}-01`), { key: "farm_id" }),
    svc.from("trip_routes").select("trip_id", { count: "exact", head: true })
      .gte("planned_at", `${month}-01T00:00:00+02:00`).lt("planned_at", `${next}-01T00:00:00+02:00`),
  ]);
  const rates = must(ratesRes, "admin-usage:rates") as UsageRates | null;
  const usage = must(usageRes, "admin-usage:usage") ?? [];
  const routeUse = must(routeRes, "admin-usage:routing") ?? [];
  must(planned, "admin-usage:planned");
  // With neither price filled in a cost of R0 would read as free.
  const priced = rates != null && (rates.whatsapp_message_cents != null || rates.storage_gb_month_cents != null);

  const routesOf = new Map(routeUse.map((r) => [r.farm_id, r]));
  const usageOf = new Map(usage.map((u) => [u.farm_id, u]));
  const lines = [...new Set([...usageOf.keys(), ...routesOf.keys()])]
    .map((id) => {
      const u = usageOf.get(id) ?? { farm_id: id, whatsapp_sent: 0, storage_bytes: 0 };
      const r = routesOf.get(id);
      return {
        id, messages: Number(u.whatsapp_sent), bytes: Number(u.storage_bytes), routes: Number(r?.routes ?? 0), searches: Number(r?.searches ?? 0),
        cents: priced ? usageCost(u, rates).totalCents : 0,
      };
    })
    .filter((l) => l.messages || l.bytes || l.routes || l.searches)
    .sort((a, b) => b.cents - a.cents || b.bytes - a.bytes || b.messages - a.messages);
  const farms = must(
    await readByIds<{ id: string; name: string }>(lines.map((l) => l.id), (ids) => supabase.from("farms").select("id, name").in("id", ids)),
    "admin-usage:farms",
  ) ?? [];
  const nameOf = new Map(farms.map((f) => [f.id, f.name]));
  const total = (of: (l: (typeof lines)[number]) => number) => lines.reduce((sum, l) => sum + of(l), 0);

  const routing = routingConfig();
  const step = buttonVariants({ variant: "secondary", size: "sm" });

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("nav.adminUsage", locale)}
        lead="What messages, storage and route planning use, and what it costs Rapid Rise. No customer is billed from this page: storage is billed in blocks, and paid WhatsApp with the AI use."
        locale={locale}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      <nav aria-label="Month" className="flex items-center justify-between gap-3">
        <Link className={step} href={`/admin/usage?month=${shiftMonth(month, -1)}`}><ChevronLeftIcon aria-hidden /> {monthLabel(`${shiftMonth(month, -1)}-01`, locale)}</Link>
        <h2 className="text-base font-bold text-ink sm:text-lg">{monthLabel(`${month}-01`, locale)}</h2>
        {month < thisMonth
          ? <Link className={step} href={`/admin/usage?month=${next}`}>{monthLabel(`${next}-01`, locale)} <ChevronRightIcon aria-hidden /></Link>
          : <span aria-hidden className="w-28" />}
      </nav>

      <StatGrid columns={3}>
        <Stat size="md" label="Cost to Rapid Rise" value={priced ? rands(total((l) => l.cents)) : t("customFields.noValue", locale)} valueKind={priced ? "number" : "text"} />
        <Stat size="md" label="WhatsApp messages sent" value={num(total((l) => l.messages), 0)} />
        <Stat size="md" label="Files stored" value={stored(total((l) => l.bytes))} />
      </StatGrid>

      {lines.length === 0 ? (
        <EmptyState title="Nothing used this month" hint="Messages, stored files and planned routes show here, per business." />
      ) : (
        <section className="flex flex-col gap-3">
          <ListHeading count={lines.length}>{t("aiUsage.admin.farmsTitle", locale).replace(/ this month$/, "")}</ListHeading>
          <RowList>
            {lines.map((l) => (
              <LinkRow
                key={l.id}
                href={`/admin/farms/${l.id}`}
                title={nameOf.get(l.id) ?? l.id.slice(0, 8)}
                sub={[
                  l.messages ? count(l.messages, "message", "messages") : null,
                  l.bytes ? `${stored(l.bytes)} stored` : null,
                ].filter(Boolean).join(", ") || undefined}
                meta={l.routes || l.searches ? `${count(l.routes, "route request", "route requests")}, ${count(l.searches, "place search", "place searches")}` : undefined}
                figure={priced ? rands(l.cents) : undefined}
              />
            ))}
          </RowList>
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>What it costs us</CardTitle></CardHeader>
          <FactList>
            <Fact
              label="One WhatsApp message" muted={rates?.whatsapp_message_cents == null}
              value={rates?.whatsapp_message_cents != null ? rands(rates.whatsapp_message_cents) : t("customFields.noValue", locale)}
            />
            <Fact
              label="One GB stored for a month" muted={rates?.storage_gb_month_cents == null}
              value={rates?.storage_gb_month_cents != null ? rands(rates.storage_gb_month_cents) : t("customFields.noValue", locale)}
            />
          </FactList>
          <p className="mt-3 text-xs leading-5 text-ink-muted">
            Only for this page. What customers pay for a WhatsApp message is set under {t("nav.adminAi", locale)}.
          </p>
          <div className="mt-4">
            <DialogForm
              trigger="Change" triggerVariant="secondary" triggerSize="sm" title="What it costs us" closeLabel={t("ui.close", locale)}
              description="Read these from the provider's own account."
            >
              <form action={saveUsageRates}>
                <DialogFields>
                  <Field label="One WhatsApp message (R)" htmlFor="u_wa">
                    <Input id="u_wa" name="whatsapp_message" inputMode="decimal" defaultValue={amountBox(rates?.whatsapp_message_cents)} />
                  </Field>
                  <Field label="One GB stored for a month (R)" htmlFor="u_gb">
                    <Input id="u_gb" name="storage_gb_month" inputMode="decimal" defaultValue={amountBox(rates?.storage_gb_month_cents)} />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}><SubmitButton>{t("common.save", locale)}</SubmitButton></DialogActions>
              </form>
            </DialogForm>
          </div>
        </Card>

        <Card>
          <CardHeader><CardTitle>Route planning</CardTitle></CardHeader>
          <FactList>
            <Fact
              label="Map service" muted={!routing.config}
              value={!routing.config ? "Not switched on" : routing.config.provider === "mapbox" ? "Mapbox" : "Our own route server"}
              hint={routing.config ? undefined : `The server's settings are not complete: ${routing.problem}.`}
            />
            <Fact label="Trips planned" value={num(planned.count ?? 0, 0)} hint="Past about 1 000 a month our own route server is cheaper." />
            <Fact
              label="Route requests" value={num(total((l) => l.routes), 0)}
              hint={routing.config?.monthlyCap != null ? `Stops at ${num(routing.config.monthlyCap, 0)} a month` : undefined}
            />
            <Fact label="Place searches" value={num(total((l) => l.searches), 0)} />
          </FactList>
        </Card>
      </div>
    </PageContainer>
  );
}
