import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { farmPermissionState } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { qtyLabel } from "@/lib/stock";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { EmptyState } from "@/components/ui/empty-state";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { saveStockCount } from "../stock-actions";
import { keepWords } from "@/components/ui/keep-words";

type Row = { id: string; part_catalogue_id: string; unit: string; on_hand: number; bin: string | null };
type Part = { id: string; part_no: string; description: string | null };

/**
 * A stock take, shelf by shelf (founder, 12 December 2026). Every part the store tracks, sorted by
 * where it lives, with what the books say and a box for what is on the shelf. Leave a box empty for
 * a part not counted today. Saving books only the differences (saveStockCount).
 */
export default async function StockCountPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const sp = await searchParams;
  const state = await farmPermissionState(profile);
  if (!state.farmId || !state.allows("manage_stock")) redirect("/parts?error=Not+allowed");

  const supabase = await createClient();
  const [stock, parts] = await Promise.all([
    supabase.from("stock_items").select("id, part_catalogue_id, unit, on_hand, bin")
      .eq("farm_id", state.farmId).is("deleted_at", null),
    supabase.from("parts_catalogue_visible").select("id, part_no, description").is("deleted_at", null),
  ]);
  const rows = (must(stock, "parts:count:stock") ?? []) as Row[];
  const partById = new Map(((must(parts, "parts:count:parts") ?? []) as Part[]).map((p) => [p.id, p]));
  const sorted = rows
    .map((r) => ({ ...r, part: partById.get(r.part_catalogue_id) }))
    .sort((a, b) => (a.bin ?? "~").localeCompare(b.bin ?? "~") || (a.part?.description ?? a.part?.part_no ?? "").localeCompare(b.part?.description ?? b.part?.part_no ?? ""));
  const shelves: [string | null, typeof sorted][] = [];
  for (const r of sorted) {
    const bin = r.bin?.trim() || null;
    const last = shelves.at(-1);
    if (last && last[0] === bin) last[1].push(r);
    else shelves.push([bin, [r]]);
  }

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={t("stock.countTitle", locale)}
        lead={t("stock.countLead", locale)}
        back={{ href: "/parts?view=shelf", label: t("parts.title", locale) }}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {sorted.length === 0 ? (
        <Card><EmptyState title={t("stock.emptyTitle", locale)} hint={t("stock.emptyBody", locale)} /></Card>
      ) : (
        <form action={saveStockCount} className="flex flex-col gap-4" data-stock-count="">
          <RequestIdInput action="stock:count" />
          <Card className="flex flex-col gap-6">
            {shelves.map(([bin, items], i) => (
              <section key={bin ?? ""}>
                <div className="flex items-end justify-between gap-3 border-b border-edge-soft pb-2">
                  {/* The shelf you are standing at. With no places written down there is one list and no such line. */}
                  <h2 className="min-w-0 break-words text-sm font-bold text-ink">
                    {bin ?? t(shelves.length > 1 ? "stock.countNoBin" : "stock.countPart", locale)}
                  </h2>
                  {i === 0 ? <span aria-hidden className="w-28 shrink-0 text-right text-xs text-ink-muted">{t("stock.countCounted", locale)}</span> : null}
                </div>
                <ul className="flex flex-col divide-y divide-edge-soft">
                  {items.map((r) => {
                    const name = r.part?.description || r.part?.part_no || "-";
                    return (
                      <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3 py-3 last:pb-0">
                        <input type="hidden" name="stock_item_id" value={r.id} />
                        <label htmlFor={`count-${r.id}`} className="min-w-0">
                          <span className="block break-words font-semibold leading-snug text-ink">{keepWords(name)}</span>
                          <span className="mt-0.5 block break-words text-xs text-ink-muted">
                            {keepWords([r.part?.description ? r.part.part_no : null, t("stock.countBooks", locale).replace("{qty}", qtyLabel(Number(r.on_hand), r.unit))].filter(Boolean).join(" · "))}
                          </span>
                        </label>
                        <Input id={`count-${r.id}`} name={`count__${r.id}`} inputMode="decimal" step="0.001" autoComplete="off" className="text-right tabular-nums" />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </Card>
          <Field label={t("stock.countNote", locale)} htmlFor="count-note">
            <Input id="count-note" name="note" placeholder={t("stock.countNotePlaceholder", locale)} />
          </Field>
          <div className="sticky bottom-20 z-10 lg:bottom-4">
            <SubmitButton variant="primary" className="w-full sm:w-auto">{t("stock.countSave", locale)}</SubmitButton>
          </div>
        </form>
      )}
    </PageContainer>
  );
}
