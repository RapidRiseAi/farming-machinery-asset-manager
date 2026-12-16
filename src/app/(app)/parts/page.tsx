import { requireProfile } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { farmPermissionState } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { rands } from "@/lib/money";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { SubmitButton } from "@/components/ui/submit-button";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { BoxIcon, ChecklistIcon, CopyIcon, OutTrayIcon, PlusIcon, TrashIcon, WarningIcon } from "@/components/ui/icons";
import { ActionTileBody, actionTileClass } from "@/components/ui/action-tile";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SearchField } from "@/components/ui/search-field";
import { createPartsBulk, updatePart, deletePart } from "./actions";
import { trackPart } from "./stock-actions";
import { ReceiveDeliveryDialog, StoreCard, TakeOutDialog, type StoreRow } from "@/components/stock/store-card";
import { CommitmentCard } from "@/components/parts/commitment-card";
import { shortfallCount, type ShortfallRow } from "@/lib/reorder";
import { num } from "@/lib/format";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs } from "@/components/ui/tabs";
import { readTab } from "@/components/ui/tabs-url";
import { ActionBar, GoToLinks } from "@/components/ui/action-bar";
import { QuickAddPart } from "@/components/parts/quick-add-part";
import { qtyLabel, stockTone } from "@/lib/stock";

type Part = {
  id: string;
  farm_id: string | null;
  part_no: string;
  description: string | null;
  supplier: string | null;
  category: string | null;
  typical_cost_cents: number | null;
};

type SP = { q?: string; error?: string; saved?: string; view?: string; changed?: string; added?: string; skipped?: string };

/** Case-insensitive match on the four things a person searches a catalogue by. */
function matches(p: Part, q: string): boolean {
  const needle = q.toLocaleLowerCase("en-ZA");
  return [p.part_no, p.description, p.category, p.supplier].some(
    (v) => v != null && v.toLocaleLowerCase("en-ZA").includes(needle),
  );
}

export default async function PartsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const permissionState = await farmPermissionState(profile);
  const selectedRole = permissionState.role;
  const farmId = permissionState.farmId;
  // The extra stock grant opens stock_items/movements only. Catalogue maintenance stays
  // with its existing role policy; the two controls must not imply the same authority.
  const canManageCatalogue = Boolean(selectedRole && ["owner", "manager", "mechanic"].includes(selectedRole));
  const canManageStock = permissionState.allows("manage_stock");
  const isFarmSide = Boolean(selectedRole && ["owner", "manager", "mechanic", "operator"].includes(selectedRole));
  const isAdmin = profile.role === "rr_admin";
  const canAdd = canManageCatalogue || isAdmin;
  const q = (sp.q ?? "").trim();

  // The WHOLE catalogue is read and the search filters it here. The store below joins to
  // these rows by id, and when the search ran in SQL a tracked part that did not match
  // the search lost its part number in the store ("-"). A farm catalogue is a few hundred
  // rows; filtering them in memory also keeps the typed text out of a PostgREST filter.
  const supabase = await createClient();
  const data = must(
    await supabase
      .from("parts_catalogue_visible")
      .select("id, farm_id, part_no, description, supplier, category, typical_cost_cents")
      .is("deleted_at", null)
      .order("part_no", { ascending: true }),
    "parts:catalogue",
  );
  const allParts = (data as Part[] | null) ?? [];
  const parts = q ? allParts.filter((p) => matches(p, q)) : allParts;

  // The store (0450). Farm-side only by RLS, so an rr_admin or a contractor simply gets
  // nothing back and the section stays hidden rather than rendering an empty promise.
  const results = await Promise.all([
    supabase
      .from("stock_items")
      .select("id, farm_id, part_catalogue_id, unit, on_hand, reorder_point, bin")
      .is("deleted_at", null),
    supabase
      .from("machines")
      .select("id, name")
      .is("deleted_at", null)
      .not("status", "in", "(retired,sold)")
      .order("name"),
  ]);
  mustAll(results, "parts:store");
  const [{ data: stockData }, { data: machineData }] = results;
  const stockItems = (stockData ?? []) as StoreRow[];
  const machines = (machineData ?? []) as { id: string; name: string }[];

  // What the schedule has already spoken for (0503). The WINDOW is asked for rather than
  // worked out here: the days printed on the card are then the days the query used, by
  // construction, so there is no mirrored rule to drift. Both functions are SECURITY
  // INVOKER, so a farm id this session cannot reach simply comes back empty.
  let lookaheadDays = 0;
  let shortfall: ShortfallRow[] = [];
  if (farmId) {
    const daysData = must(await supabase.rpc("reorder_lookahead_days", { p_farm: farmId }), "parts:lookahead");
    lookaheadDays = typeof daysData === "number" ? daysData : 0;
    if (lookaheadDays > 0) {
      const shortData = must(
        await supabase.rpc("stock_shortfall", {
          p_farm: farmId,
          p_days: lookaheadDays,
        }),
        "parts:shortfall",
      );
      shortfall = (shortData ?? []) as ShortfallRow[];
    }
  }
  const shortCount = shortfallCount(shortfall);

  // Join to the catalogue in memory: the two lists are already loaded, and a part may be a
  // GLOBAL row, which a PostgREST embed across the nullable farm_id would not follow.
  const partById = new Map(allParts.map((p) => [p.id, p]));
  const storeRows: StoreRow[] = stockItems
    .map((s) => {
      const p = partById.get(s.part_catalogue_id);
      return {
        ...s,
        part_no: p?.part_no ?? "-",
        description: p?.description ?? null,
        supplier: p?.supplier ?? null,
        typical_cost_cents: p?.typical_cost_cents ?? null,
      };
    })
    .sort((a, b) => a.part_no.localeCompare(b.part_no));
  const trackedPartIds = new Set(stockItems.map((s) => s.part_catalogue_id));
  const showStore = isFarmSide && !!farmId;

  // A row is editable when it is a farm row the user manages, or a global row and the
  // user is RR admin. (RLS also enforces this on write.)
  const canEditRow = (p: Part) => (p.farm_id == null ? isAdmin : canManageCatalogue);
  const canTrackRow = (p: Part) => showStore && canManageStock && !trackedPartIds.has(p.id);
  const hasRowMenu = parts.some((p) => canEditRow(p) || canTrackRow(p));

  // == 12 Dec 2026: the page sorted by what people do here (founder: "different types of buttons
  // for different types of actions ... organised, especially on mobile ... easy for a parts store
  // manager and a stock taker"). One row of actions by kind (ActionBar), then three tabs: what is on
  // the shelf, what the next services need, and the catalogue as a compact list.
  const categories = [...new Set(allParts.map((p) => p.category).filter((v): v is string => !!v))].sort();
  const suppliers = [...new Set(allParts.map((p) => p.supplier).filter((v): v is string => !!v))].sort();
  const stockByPart = new Map(storeRows.map((r) => [r.part_catalogue_id, r]));
  const stocking = showStore && canManageStock && storeRows.length > 0;
  const viewKeys = showStore ? ["shelf", "needed", "catalogue"] : ["catalogue"];
  const defaultView = q ? "catalogue" : showStore && storeRows.length > 0 ? "shelf" : "catalogue";
  const view = readTab(sp.view, viewKeys) ?? defaultView;

  const quickAdd = (look: "primary" | "setup" | "tile") => canAdd ? (
    <DialogForm
      trigger={t("parts.add", locale)}
      triggerIcon={<PlusIcon />}
      triggerVariant={look === "primary" ? "primary" : look === "tile" ? "secondary" : "ghost"}
      triggerSize={look === "primary" ? "md" : "sm"}
      triggerLook={look === "tile" ? "tile" : "button"}
      triggerHint={look === "tile" ? t("parts.tileAddHint", locale) : undefined}
      title={t("parts.add", locale)}
      description={t("parts.quickHint", locale)}
      closeLabel={closeLabel}
    >
      <QuickAddPart locale={locale} existing={allParts.map((p) => ({ part_no: p.part_no, description: p.description }))}
        categories={categories} suppliers={suppliers} />
    </DialogForm>
  ) : null;
  const bulkAdd = canAdd ? (
    <DialogForm
      trigger={t("parts.bulkAdd", locale)}
      triggerIcon={<CopyIcon />}
      triggerVariant="ghost"
      triggerSize="sm"
      title={t("parts.bulkAdd", locale)}
      description={t("parts.bulkHint", locale)}
      closeLabel={closeLabel}
    >
      <form action={createPartsBulk} className="flex flex-col gap-3">
        <Field label={t("parts.bulkLines", locale)} htmlFor="bulk-lines" required>
          <Textarea id="bulk-lines" name="lines" rows={8} required placeholder={"RE504836, Oil filter, Filters, John Deere, 320\nRE509672, Fuel filter, Filters, John Deere, 410"} className="font-mono text-sm" />
        </Field>
        <Checkbox name="incl_vat" value="1" label={t("parts.inclVat", locale)} />
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("parts.bulkDo", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;

  const savedMessage = sp.saved === "count"
    ? t("stock.countSaved", locale).replace("{n}", String(Number(sp.changed ?? 0)))
    : sp.saved === "bulk"
      ? t("parts.bulkSaved", locale).replace("{added}", String(Number(sp.added ?? 0))).replace("{skipped}", String(Number(sp.skipped ?? 0)))
      : sp.saved ? t("ui.saved", locale) : undefined;

  const catalogue = (
    <Card>
      {allParts.length > 0 ? (
        <SearchField
          label={t("parts.searchLabel", locale)}
          placeholder={t("parts.searchPlaceholder", locale)}
          clearLabel={t("common.clearSearch", locale)}
          defaultValue={q}
          keep={{ view: "catalogue" }}
          className="mb-3"
        />
      ) : null}
      {allParts.length === 0 ? (
        <EmptyState title={t("parts.empty", locale)} hint={canAdd ? t("parts.emptyHint", locale) : undefined} />
      ) : parts.length === 0 ? (
        <NoMatches
          title={t("parts.noMatchTitle", locale)}
          hint={t("parts.noMatchHint", locale)}
          clearHref="/parts?view=catalogue"
          clearLabel={t("common.clearSearch", locale)}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-sand-100" data-parts-catalogue="">
          {parts.map((p) => {
            const name = p.part_no ?? p.description ?? "-";
            const stocked = stockByPart.get(p.id);
            const facts = [p.category, p.supplier, p.typical_cost_cents != null ? rands(p.typical_cost_cents) : null].filter(Boolean);
            return (
              <li key={p.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="break-words text-sm">
                    <span className="font-mono font-semibold text-ink">{p.part_no}</span>
                    {p.description ? <span className="text-ink-muted"> · {p.description}</span> : null}
                  </p>
                  {facts.length || p.farm_id == null ? (
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {facts.join(" · ")}
                      {p.farm_id == null ? <span className="block">{t("parts.scopeGlobalNote", locale)}</span> : null}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {showStore ? (
                    stocked ? (
                      <StatusBadge tone={stockTone(stocked) === "ok" ? "ok" : "warning"} shape={stockTone(stocked) === "ok" ? "dot" : "half"}
                        label={qtyLabel(Number(stocked.on_hand), stocked.unit, locale)} />
                    ) : (
                      <span className="text-xs text-ink-subtle">{t("stock.notTracked", locale)}</span>
                    )
                  ) : null}
                  {canEditRow(p) || canTrackRow(p) ? (
                    <ActionMenu title={name} label={t("common.actions", locale)} closeLabel={closeLabel}>
                      {canTrackRow(p) ? (
                        <form action={trackPart}>
                          <input type="hidden" name="part_catalogue_id" value={p.id} />
                          <SubmitButton look="menuItem">{t("stock.track", locale)}</SubmitButton>
                        </form>
                      ) : null}
                      {canEditRow(p) ? (
                        <DialogForm triggerLook="menuItem" trigger={t("common.edit", locale)} title={name} description={t("common.edit", locale)} closeLabel={closeLabel}>
                          <form action={updatePart}>
                            <input type="hidden" name="id" value={p.id} />
                            <DialogFields>
                              <Field label={t("parts.partNoLabel", locale)} htmlFor={`e_no_${p.id}`} required>
                                <Input id={`e_no_${p.id}`} name="part_no" defaultValue={p.part_no} required />
                              </Field>
                              <Field label={t("parts.descriptionLabel", locale)} htmlFor={`e_desc_${p.id}`}>
                                <Input id={`e_desc_${p.id}`} name="description" defaultValue={p.description ?? ""} />
                              </Field>
                              <Field label={t("parts.categoryLabel", locale)} htmlFor={`e_cat_${p.id}`}>
                                <Input id={`e_cat_${p.id}`} name="category" defaultValue={p.category ?? ""} />
                              </Field>
                              <Field label={t("parts.supplierLabel", locale)} htmlFor={`e_sup_${p.id}`}>
                                <Input id={`e_sup_${p.id}`} name="supplier" defaultValue={p.supplier ?? ""} />
                              </Field>
                              <Field label={t("parts.costLabel", locale)} htmlFor={`e_cost_${p.id}`}>
                                <Input id={`e_cost_${p.id}`} name="typical_cost" inputMode="decimal"
                                  defaultValue={p.typical_cost_cents != null ? (p.typical_cost_cents / 100).toFixed(2) : ""} />
                              </Field>
                            </DialogFields>
                            <DialogActions cancelLabel={cancelLabel}>
                              <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                            </DialogActions>
                          </form>
                        </DialogForm>
                      ) : null}
                      {canEditRow(p) ? (
                        <ConfirmDialog
                          action={deletePart}
                          triggerLook="menuItem"
                          triggerIcon={<TrashIcon />}
                          triggerLabel={t("common.delete", locale)}
                          title={t("confirm.deletePartTitle", locale).replace("{part}", name)}
                          intro={t("confirm.deletePartIntro", locale)}
                          consequencesTitle={t("confirm.whatHappens", locale)}
                          consequences={[t("confirm.deletePartEffect1", locale)]}
                          footnote={t("confirm.softDeleteNote", locale)}
                          confirmLabel={t("confirm.deletePartYes", locale)}
                          cancelLabel={t("confirm.keepIt", locale)}
                          closeLabel={closeLabel}
                        >
                          <input type="hidden" name="id" value={p.id} />
                        </ConfirmDialog>
                      ) : null}
                    </ActionMenu>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("parts.title", locale)}
        infoKey="parts"
        locale={locale}
        leadAs="text"
        lead={t("parts.subtitle", locale)}
      />

      {/* The one thing on this screen that changes what somebody does today: a callout with its
          own button, not a red underlined sentence in the page's lead (16 Dec 2026). */}
      {showStore && shortCount > 0 ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-3 sm:flex-row sm:items-center" data-parts-short="">
          <div className="flex min-w-0 flex-1 items-center gap-3">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-lg text-status-due"><WarningIcon /></span>
          <p className="min-w-0 flex-1 text-sm font-medium text-callout-warn-ink">
            {t(shortCount === 1 ? "reorder.headlineOne" : "reorder.headline", locale)
              .replace("{count}", num(shortCount, 0))
              .replace("{days}", num(lookaheadDays, 0))}
          </p>
          </div>
          <Link href="?view=needed" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("parts.seeShort", locale)}</Link>
        </div>
      ) : null}

      <ActionBar
        tiles={stocking}
        primary={stocking ? <ReceiveDeliveryDialog locale={locale} rows={storeRows} triggerVariant="primary" triggerIcon={<BoxIcon />} tile /> : quickAdd("primary")}
        record={stocking ? [
          <TakeOutDialog key="out" locale={locale} rows={storeRows} machines={machines} triggerIcon={<OutTrayIcon />} tile />,
          <Link key="count" href="/parts/count" className={actionTileClass(false)}>
            <ActionTileBody icon={<ChecklistIcon />} label={t("stock.countTitle", locale)} hint={t("stock.tileCountHint", locale)} primary={false} />
          </Link>,
          quickAdd("tile"),
        ] : []}
        setup={[bulkAdd]}
        goTo={showStore ? (
          <GoToLinks label={t("goTo.label", locale)} links={[
            { href: "/orders", label: t("po.nav", locale) },
            { href: "/suppliers", label: t("supplier.navLabel", locale) },
            { href: "/jobcards", label: t("nav.jobcards", locale) },
          ]} />
        ) : undefined}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={savedMessage} />

      {showStore ? (
        <Tabs
          param="view"
          defaultTab={view}
          tabs={[
            {
              key: "shelf",
              label: t("parts.tabShelf", locale).replace("{n}", num(storeRows.length, 0)),
              content: <StoreCard locale={locale} rows={storeRows} machines={machines} canManage={canManageStock} showReceive={false} />,
            },
            {
              key: "needed",
              label: shortCount > 0 ? t("parts.tabNeededShort", locale).replace("{n}", num(shortCount, 0)) : t("parts.tabNeeded", locale),
              content: (
                <CommitmentCard locale={locale} rows={shortfall} days={lookaheadDays}
                  canSetWindow={selectedRole === "owner" || selectedRole === "manager"} />
              ),
            },
            { key: "catalogue", label: t("parts.tabCatalogue", locale).replace("{n}", num(allParts.length, 0)), content: catalogue },
          ]}
        />
      ) : catalogue}
    </PageContainer>
  );
}
