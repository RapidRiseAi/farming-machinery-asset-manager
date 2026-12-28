import Link from "next/link";
import { notFound } from "next/navigation";

import { requireProfile } from "@/lib/auth";
import { farmPermissionState } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { num, shortDate, todayLocal } from "@/lib/format";
import { rands } from "@/lib/money";
import { qtyLabel, stockTone, type MoveKind } from "@/lib/stock";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Fact, FactList } from "@/components/ui/facts";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ChevronRightIcon } from "@/components/ui/icons";
import { Flash } from "@/components/ui/flash";
import { errorMessage } from "@/lib/errors";
import { ReceiveDeliveryDialog, TakeOutDialog, type StoreRow } from "@/components/stock/store-card";

export const dynamic = "force-dynamic";

type Movement = {
  id: string;
  kind: MoveKind;
  qty: number;
  unit_cost_cents: number | null;
  machine_id: string | null;
  job_card_id: string | null;
  occurred_on: string;
  note: string | null;
  by_user: string | null;
  created_at: string;
};

/** How many moves a part's page lists; the export has them all. */
const HISTORY_LIMIT = 200;

/**
 * One part in the store (28 Dec 2026, open request 47: "all data that can be presented is
 * presented"). The store said how many were on the shelf and nothing about how it got there: the
 * moves were kept (stock_movements) and shown on no screen. Here they are, newest first: what came
 * in, what went out to which vehicle or job card, what a count corrected, and who did it; with how
 * many went out in the last 90 days (what a reorder point is chosen from) and the kits that use it.
 */
export default async function PartPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }> }) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const permissionState = await farmPermissionState(profile);
  const canManageStock = permissionState.allows("manage_stock");
  const supabase = await createClient();

  const item = must(
    await supabase.from("stock_items").select("id, farm_id, part_catalogue_id, unit, on_hand, reorder_point, bin")
      .eq("id", id).is("deleted_at", null).maybeSingle(),
    "part:item",
  ) as StoreRow | null;
  if (!item) notFound();

  const results = await Promise.all([
    supabase.from("parts_catalogue_visible").select("id, part_no, description, supplier, typical_cost_cents")
      .eq("id", item.part_catalogue_id).maybeSingle(),
    supabase.from("stock_movements_visible")
      .select("id, kind, qty, unit_cost_cents, machine_id, job_card_id, occurred_on, note, by_user, created_at")
      .eq("stock_item_id", id).is("deleted_at", null)
      .order("occurred_on", { ascending: false }).order("created_at", { ascending: false }).limit(HISTORY_LIMIT),
    supabase.from("machines").select("id, name, status").eq("farm_id", item.farm_id).is("deleted_at", null).order("name"),
    supabase.from("users").select("id, name, email").is("deleted_at", null),
    supabase.from("service_kit_items").select("service_kit_id, qty, part_no, part_catalogue_id, service_kits(id, name, machine_id, machine_type, deleted_at)")
      .eq("farm_id", item.farm_id).is("deleted_at", null),
  ]);
  mustAll(results, "part:page");
  const [partRes, moveRes, machineRes, peopleRes, kitRes] = results;
  const part = partRes.data as { part_no: string; description: string | null; supplier: string | null; typical_cost_cents: number | null } | null;
  const moves = (moveRes.data as Movement[] | null) ?? [];
  const machines = (machineRes.data as { id: string; name: string; status: string }[] | null) ?? [];
  const machineName = new Map(machines.map((m) => [m.id, m.name]));
  const personName = new Map(((peopleRes.data as { id: string; name: string | null; email: string | null }[] | null) ?? [])
    .map((p) => [p.id, p.name || p.email || ""]));
  const row: StoreRow = {
    ...item,
    part_no: part?.part_no ?? "-",
    description: part?.description ?? null,
    supplier: part?.supplier ?? null,
    typical_cost_cents: part?.typical_cost_cents ?? null,
  };

  // The kits that name this part, by catalogue entry or by its number (as the shortfall reads them).
  const key = (p: string | null | undefined) => (p ?? "").replace(/\s+/g, "").toLowerCase();
  type KitRow = { service_kit_id: string; qty: number | null; part_no: string | null; part_catalogue_id: string | null;
    service_kits: { id: string; name: string; machine_id: string | null; machine_type: string | null; deleted_at: string | null } | null };
  const kits = ((kitRes.data as KitRow[] | null) ?? []).filter((k) => k.service_kits && !k.service_kits.deleted_at
    && (k.part_catalogue_id === item.part_catalogue_id || (!k.part_catalogue_id && key(k.part_no) !== "" && key(k.part_no) === key(part?.part_no))));

  // What went out in the last 90 days, less what came back: what a reorder point is chosen from.
  const today = todayLocal();
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
  const used90 = moves.filter((m) => m.occurred_on >= since)
    .reduce((sum, m) => sum + (m.kind === "issue" ? Number(m.qty) : m.kind === "return" ? -Number(m.qty) : 0), 0);
  const lastIn = moves.find((m) => m.kind === "receipt");

  const tone = stockTone(row);
  const signed = (m: Movement) => {
    const q = qtyLabel(Number(m.qty), item.unit);
    // A shortfall at a count is booked as an issue and a surplus as an adjustment (stock-actions), so
    // every move reads one way only.
    return m.kind === "issue" ? `-${q}` : `+${q}`;
  };

  return (
    <PageContainer>
      <PageHeader
        title={row.description || row.part_no}
        eyebrow={row.description ? row.part_no : undefined}
        back={{ href: "/parts?view=shelf#store", label: t("part.back", locale) }}
        actions={canManageStock ? (
          <>
            <TakeOutDialog locale={locale} rows={[row]} returnTo={`/parts/${id}`} machines={machines.filter((m) => m.status !== "retired" && m.status !== "sold")} />
            <ReceiveDeliveryDialog locale={locale} rows={[row]} returnTo={`/parts/${id}`} />
          </>
        ) : undefined}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Card>
        <div className="flex items-start justify-between gap-3">
          <FactList className="min-w-0 flex-1">
            <Fact label={t("part.onShelf", locale)} value={
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold tabular-nums">{qtyLabel(Number(item.on_hand), item.unit)}</span>
                {tone === "negative" ? <StatusBadge label={t("stock.negative", locale)} tone="danger" shape="square" />
                  : tone === "low" ? <StatusBadge label={t("stock.low", locale)} tone="warning" shape="triangle" /> : null}
              </span>
            } />
            <Fact label={t("part.used90", locale)} value={qtyLabel(Math.max(0, used90), item.unit)}
              hint={used90 > 0 ? t("part.perMonth", locale).replace("{n}", num(Math.max(0, used90) / 3, 1)) : undefined} />
            {item.reorder_point != null ? <Fact label={t("stock.reorderPoint", locale)} value={qtyLabel(Number(item.reorder_point), item.unit)} /> : null}
            {item.bin ? <Fact label={t("stock.bin", locale)} value={item.bin} /> : null}
            {row.supplier ? <Fact label={t("part.supplier", locale)} value={row.supplier} /> : null}
            {row.typical_cost_cents ? <Fact label={t("part.typicalCost", locale)} value={rands(row.typical_cost_cents)} /> : null}
            {lastIn ? <Fact label={t("part.lastIn", locale)} value={shortDate(lastIn.occurred_on, locale)} /> : null}
          </FactList>
        </div>
      </Card>

      {kits.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("part.kits", locale)}</CardTitle></CardHeader>
          <ul className="flex flex-col divide-y divide-sand-100">
            {kits.map((k) => (
              <li key={`${k.service_kit_id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-ink">{k.service_kits!.name}</span>
                  <span className="block text-xs text-sand-600">
                    {k.service_kits!.machine_id ? machineName.get(k.service_kits!.machine_id) ?? "" : t("part.kitForType", locale)}
                    {" · "}{t("machine.qtyShort", locale)} {num(Number(k.qty ?? 1), 2)}
                  </span>
                </span>
                {k.service_kits!.machine_id ? (
                  <Link href={`/machines/${k.service_kits!.machine_id}?tab=servicing`} aria-label={machineName.get(k.service_kits!.machine_id) ?? ""}
                    className={buttonVariants({ variant: "secondary", size: "sm" })}>
                    <ChevronRightIcon />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <CardHeader><CardTitle>{t("part.history", locale)}</CardTitle></CardHeader>
        {moves.length === 0 ? (
          <EmptyState title={t("part.noHistory", locale)} />
        ) : (
          <ul className="flex flex-col divide-y divide-sand-100">
            {moves.map((m) => {
              const where = [
                m.machine_id ? machineName.get(m.machine_id) : null,
                m.by_user ? personName.get(m.by_user) : null,
                m.unit_cost_cents ? rands(m.unit_cost_cents) : null,
              ].filter(Boolean).join(" · ");
              return (
                <li key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">
                      {t(`part.move.${m.kind}`, locale)}
                      <span className="ml-2 text-xs font-normal text-sand-600">{shortDate(m.occurred_on, locale)}</span>
                    </p>
                    {where ? <p className="mt-0.5 text-xs text-sand-600">{where}</p> : null}
                    {m.note ? <p className="mt-0.5 whitespace-pre-wrap text-xs text-sand-600">{m.note}</p> : null}
                    {m.job_card_id ? (
                      <Link href={`/jobcards/${m.job_card_id}`} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-1.5" })}>
                        {t("part.openJobCard", locale)}
                        <ChevronRightIcon />
                      </Link>
                    ) : null}
                  </div>
                  <span className={
                    "shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums " +
                    (m.kind === "issue" ? "bg-sand-100 text-ink" : "bg-brand-tint text-brand-ink")
                  }>
                    {signed(m)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {moves.length === HISTORY_LIMIT ? <p className="mt-2 text-xs text-sand-600">{t("part.historyCapped", locale).replace("{n}", String(HISTORY_LIMIT))}</p> : null}
      </Card>
    </PageContainer>
  );
}
