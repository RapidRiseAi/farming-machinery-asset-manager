import { ActionMenu } from "@/components/ui/action-menu";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { shortDate, todayLocal, minutesText } from "@/lib/format";
import { rands } from "@/lib/money";
import { quantityLabel, WORK_ACTIVITIES } from "@/lib/service-orders";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import {
  cancelAgreement, closeOrder, endAgreement, invoiceOrder, logServiceWork, offerAgreement, offerOrder,
} from "./service-actions";
import { shiftDay } from "@/lib/days";
import { RowHead } from "@/components/ui/row-head";
import { Badge } from "@/components/ui/badge";
import { keepWords } from "@/components/ui/keep-words";
import { InfoTip } from "@/components/ui/info-tip";
import { Checkbox } from "@/components/ui/checkbox";
import { BanIcon, CheckIcon, ReceiptIcon, CalendarIcon, UndoIcon } from "@/components/ui/icons";

type Agreement = {
  id: string; reference: string; status: string; billing_period: string; recurring_incl_cents: number | null;
  per_vehicle_incl_cents: number; min_vehicles: number; effective_from: string | null; effective_until: string | null;
  accepted_on: string | null; ends_on: string | null; expires_on: string | null;
};
type Order = { id: string; code: string; quantity: number; amount_incl_cents: number; status: string; scope: string; expires_on: string; invoice_id: string | null };
type Entry = { id: string; kind: string; activity: string | null; minutes: number; worked_on: string; note: string; outcome: string | null };
type CatalogueRow = { code: string; name_en: string; unit_en: string; pricing: string; ready: boolean };

const ACTIVITY_LABELS: Record<(typeof WORK_ACTIVITIES)[number], string> = {
  maintenance_planning: "Maintenance planning",
  workshop_follow_up: "Workshop follow-up",
  cost_monitoring: "Cost monitoring",
  records: "Records",
  reporting: "Reporting",
  setup: "Setup",
  training: "Training",
  other: "Other",
};

/**
 * Done-For-You agreements, optional service orders and Rapid Rise's work record for one
 * customer (20261120100000). An agreement and an order are OFFERED here and accepted by the
 * owner on /billing; nothing here prices the subscription at once (the old path did). Internal
 * and English-only, like the rest of the console.
 */
export async function AdminServices({ farmId }: { farmId: string }) {
  const supabase = await createClient();
  const [agreementsRead, ordersRead, entriesRead, catalogueRead, machinesRead] = await Promise.all([
    supabase
      .from("done_for_you_quotes")
      .select("id, reference, status, billing_period, recurring_incl_cents, per_vehicle_incl_cents, min_vehicles, effective_from, effective_until, accepted_on, ends_on, expires_on")
      .eq("farm_id", farmId)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase.from("service_orders").select("id, code, quantity, amount_incl_cents, status, scope, expires_on, invoice_id").eq("farm_id", farmId).order("offered_at", { ascending: false }).limit(30),
    supabase.from("service_work_entries").select("id, kind, activity, minutes, worked_on, note, outcome").eq("farm_id", farmId).order("worked_on", { ascending: false }).limit(30),
    supabase.from("billing_service_catalogue").select("code, name_en, unit_en, pricing, ready").neq("pricing", "quoted").eq("active", true).order("sort"),
    supabase.from("machines").select("id, name").eq("farm_id", farmId).is("deleted_at", null).order("name").limit(1000),
  ]);
  const agreements = (must(agreementsRead, "admin-services:agreements") ?? []) as Agreement[];
  const orders = (must(ordersRead, "admin-services:orders") ?? []) as Order[];
  const entries = (must(entriesRead, "admin-services:entries") ?? []) as Entry[];
  const catalogue = (must(catalogueRead, "admin-services:catalogue") ?? []) as CatalogueRow[];
  const machines = (must(machinesRead, "admin-services:machines") ?? []) as { id: string; name: string }[];
  const names = new Map(catalogue.map((c) => [c.code, c]));
  const today = todayLocal();
  const inDays = (n: number) => shiftDay(today, n);
  const loggable = [
    ...agreements.filter((a) => ["active", "ended", "superseded"].includes(a.status)).map((a) => ({ value: `agreement:${a.id}`, label: `Agreement ${a.reference}` })),
    ...orders.filter((o) => ["accepted", "invoiced", "completed"].includes(o.status)).map((o) => ({ value: `order:${o.id}`, label: `${names.get(o.code)?.name_en ?? o.code} (${quantityLabel(Number(o.quantity))})` })),
  ];
  const monthStart = today.slice(0, 8) + "01";
  const minutesThisMonth = entries.filter((e) => e.kind === "work" && e.worked_on >= monthStart).reduce((n, e) => n + e.minutes, 0);

  return (
    <Card id="services">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>Done-For-You and services</CardTitle>
          <InfoTip>
            Offer an agreement or an order here; the owner accepts it on their billing page. An agreement starts with their
            first renewal on or after its start date, at the prices offered: any price above R0, from one space billed.
          </InfoTip>
        </div>
      </CardHeader>

      <h3 className="text-sm font-semibold text-ink">Agreements</h3>
      {agreements.length === 0 ? <p className="text-sm text-ink-muted">None yet.</p> : (
        <ul className="mb-3 divide-y divide-edge-soft">
          {agreements.map((a) => (
            <li key={a.id} className="py-3.5">
              <RowHead
                badges={<Badge tone={a.status === "active" ? "ok" : a.status === "offered" || a.status === "accepted" ? "info" : "neutral"} className="capitalize">{a.status}</Badge>}
                menu={["offered", "accepted", "active"].includes(a.status) ? (
                <ActionMenu title={a.reference} label="Actions" closeLabel="Close">
                  {a.status !== "active" ? (
                    <ConfirmDialog action={cancelAgreement} triggerLook="menuItem" triggerIcon={<UndoIcon />} triggerLabel="Withdraw the offer"
                      title={`Withdraw ${a.reference}`} intro="The owner can no longer accept it." confirmLabel="Withdraw"
                      cancelLabel="Cancel" closeLabel="Close">
                      <input type="hidden" name="farm_id" value={farmId} />
                      <input type="hidden" name="quote_id" value={a.id} />
                    </ConfirmDialog>
                  ) : (
                    <ConfirmDialog action={endAgreement} triggerLook="menuItem" triggerIcon={<CalendarIcon />} triggerLabel="End at the next renewal"
                      title={`End ${a.reference}`} intro="The plan chosen lands at the next renewal on the current price list." confirmLabel="End it"
                      cancelLabel="Cancel" closeLabel="Close">
                      <input type="hidden" name="farm_id" value={farmId} />
                      <input type="hidden" name="quote_id" value={a.id} />
                      <Field label="Plan from the renewal" htmlFor={`end-plan-${a.id}`}>
                        <Select id={`end-plan-${a.id}`} name="next_plan" defaultValue="complete">
                          <option value="essential">Essential</option>
                          <option value="professional">Professional</option>
                          <option value="complete">Complete</option>
                        </Select>
                      </Field>
                    </ConfirmDialog>
                  )}
                </ActionMenu>
              ) : undefined}
              >
                <p className="font-semibold text-ink">{a.reference}</p>
                <p className="mt-0.5 text-sm text-ink-muted">
                  {keepWords([
                    a.recurring_incl_cents != null
                      ? `${rands(a.recurring_incl_cents)} a ${a.billing_period === "annual" ? "year" : "month"}`
                      : `${rands(a.per_vehicle_incl_cents)} a vehicle, minimum ${a.min_vehicles} (old path)`,
                    a.effective_from ? `from ${shortDate(a.effective_from, "en")}` : null,
                    a.accepted_on ? `accepted ${shortDate(a.accepted_on, "en")}` : null,
                    a.ends_on ? `ends ${shortDate(a.ends_on, "en")}` : null,
                  ].filter(Boolean).join(" · "))}
                </p>
              </RowHead>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-4 text-sm font-semibold text-ink">Orders</h3>
      {orders.length === 0 ? <p className="text-sm text-ink-muted">None yet.</p> : (
        <ul className="mb-3 divide-y divide-edge-soft">
          {orders.map((o) => (
            <li key={o.id} className="py-3.5">
              <RowHead
                badges={<Badge tone={o.status === "completed" ? "ok" : o.status === "cancelled" ? "neutral" : "info"} className="capitalize">{o.status}</Badge>}
                menu={["offered", "accepted", "invoiced"].includes(o.status) ? (
                <ActionMenu title={names.get(o.code)?.name_en ?? o.code} label="Actions" closeLabel="Close">
                  {o.status === "accepted" ? (
                    <ConfirmDialog action={invoiceOrder} triggerLook="menuItem" triggerIcon={<ReceiptIcon />} triggerLabel="Raise the invoice"
                      title="Raise the invoice" intro={`One service invoice for ${rands(o.amount_incl_cents)}, the accepted amount.`}
                      confirmLabel="Raise it" cancelLabel="Cancel" closeLabel="Close" tone="brand">
                      <RequestIdInput action="admin:service-invoice" />
                      <input type="hidden" name="farm_id" value={farmId} />
                      <input type="hidden" name="order_id" value={o.id} />
                    </ConfirmDialog>
                  ) : null}
                  {o.status !== "offered" ? (
                    <ConfirmDialog action={closeOrder} triggerLook="menuItem" triggerIcon={<CheckIcon />} triggerLabel="Mark done"
                      title="Mark the work done" intro="Record that the agreed work was delivered." confirmLabel="Done"
                      cancelLabel="Cancel" closeLabel="Close" tone="brand">
                      <input type="hidden" name="farm_id" value={farmId} />
                      <input type="hidden" name="order_id" value={o.id} />
                      <input type="hidden" name="status" value="completed" />
                    </ConfirmDialog>
                  ) : null}
                  {o.status !== "invoiced" ? (
                    <ConfirmDialog action={closeOrder} triggerLook="menuItem" triggerIcon={<BanIcon />} triggerLabel="Cancel the order"
                      title="Cancel the order" intro="Not invoiced, so nothing is owed." confirmLabel="Cancel the order"
                      cancelLabel="Keep it" closeLabel="Close">
                      <input type="hidden" name="farm_id" value={farmId} />
                      <input type="hidden" name="order_id" value={o.id} />
                      <input type="hidden" name="status" value="cancelled" />
                    </ConfirmDialog>
                  ) : null}
                </ActionMenu>
              ) : undefined}
              >
                <p className="font-semibold text-ink">{names.get(o.code)?.name_en ?? o.code}</p>
                <p className="mt-0.5 text-sm text-ink-muted">{quantityLabel(Number(o.quantity))} {names.get(o.code)?.unit_en ?? ""} · {rands(o.amount_incl_cents)}</p>
              </RowHead>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-4 text-sm font-semibold text-ink">Work and reviews</h3>
      <p className="text-sm text-ink-muted">
        {minutesThisMonth ? `${minutesText(minutesThisMonth, "en")} this month. ` : "No time recorded this month. "}
        The owner sees the reviews, not the time.
      </p>
      {entries.length > 0 ? (
        <ul className="mt-1 divide-y divide-edge-soft">
          {entries.slice(0, 12).map((e) => (
            <li key={e.id} className="py-2.5 text-sm">
              <p className="font-medium text-ink">{e.note}</p>
              <p className="text-ink-muted">
                {keepWords([
                  e.kind === "work" ? ACTIVITY_LABELS[e.activity as keyof typeof ACTIVITY_LABELS] ?? "Work" : "Review",
                  e.kind === "work" ? minutesText(e.minutes, "en") : null,
                  shortDate(e.worked_on, "en"),
                ].filter(Boolean).join(" · "))}
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2 border-t border-edge-soft pt-4">
        <DialogForm trigger="Offer an agreement" triggerVariant="secondary" title="Offer a Done-For-You agreement" closeLabel="Close" size="lg"
          description="Every field below is shown to the owner before they accept. Personal names are not needed: name a role.">
          <form action={offerAgreement}>
            <RequestIdInput action="admin:dfy-offer" />
            <input type="hidden" name="farm_id" value={farmId} />
            <DialogFields>
              <Field label="Quote reference" htmlFor="dfy-ref" required><Input id="dfy-ref" name="reference" required maxLength={100} /></Field>
              <Field label="Billing" htmlFor="dfy-period">
                <Select id="dfy-period" name="billing_period" defaultValue="monthly">
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual (quoted individually, twelve months)</option>
                </Select>
              </Field>
              <Field label="Price for a vehicle's space, for the period (R)" htmlFor="dfy-space" required><Input id="dfy-space" name="space_price" inputMode="decimal" required /></Field>
              <Field label="Fewest spaces billed" htmlFor="dfy-min" required><Input id="dfy-min" name="min_spaces" inputMode="numeric" required defaultValue="1" /></Field>
              <Field label="Equipment included" htmlFor="dfy-eq-inc" required><Input id="dfy-eq-inc" name="equipment_included" inputMode="numeric" required defaultValue="0" /></Field>
              <Field label="Price for each further piece of equipment, for the period (R)" htmlFor="dfy-eq" required><Input id="dfy-eq" name="equipment_price" inputMode="decimal" required /></Field>
              <Field label="Vehicles this price was worked out for" htmlFor="dfy-full" required><Input id="dfy-full" name="assumed_full" inputMode="numeric" required /></Field>
              <Field label="Equipment this price was worked out for" htmlFor="dfy-eqa" required><Input id="dfy-eqa" name="assumed_equipment" inputMode="numeric" required defaultValue="0" /></Field>
              <Field label="Term (months)" htmlFor="dfy-term" required><Input id="dfy-term" name="term_months" inputMode="numeric" required defaultValue="12" /></Field>
              <Field label="Starts at the first renewal on or after" htmlFor="dfy-from" required><Input id="dfy-from" name="effective_from" type="date" required defaultValue={today} /></Field>
              <Field label="Offer open until" htmlFor="dfy-exp" required><Input id="dfy-exp" name="expires_on" type="date" required defaultValue={inDays(14)} /></Field>
            </DialogFields>
            <DialogSection title="The work">
              <DialogFields columns={1}>
                <Field label="Scope (the work)" htmlFor="dfy-scope" required><Textarea id="dfy-scope" name="scope" rows={3} required maxLength={2000} /></Field>
                <Field label="Work allowance included" htmlFor="dfy-allow" required><Textarea id="dfy-allow" name="work_allowance" rows={2} required maxLength={1000} /></Field>
                <Field label="Review and report schedule" htmlFor="dfy-rev" required><Input id="dfy-rev" name="review_schedule" required maxLength={500} /></Field>
                <Field label="Looked after by (a role)" htmlFor="dfy-owner" required><Input id="dfy-owner" name="staff_owner" required maxLength={200} defaultValue="Fleet coordinator, Rapid Rise" /></Field>
                <Field label="What costs extra" htmlFor="dfy-extras" required><Textarea id="dfy-extras" name="extras" rows={2} required maxLength={1000} /></Field>
                <Field label="What else the price assumes" htmlFor="dfy-assume"><Textarea id="dfy-assume" name="assumptions" rows={2} maxLength={1000} /></Field>
                <Field label="Supplier spending mandate (leave empty: the owner approves every cost)" htmlFor="dfy-mandate"><Textarea id="dfy-mandate" name="supplier_mandate" rows={2} maxLength={1000} /></Field>
              </DialogFields>
            </DialogSection>
            <DialogActions cancelLabel="Cancel"><SubmitButton>Offer it</SubmitButton></DialogActions>
          </form>
        </DialogForm>

        <DialogForm trigger="Offer an order" title="Offer an optional service" closeLabel="Close" triggerVariant="secondary"
          description="The amount comes from the catalogue's rules; the owner sees the quantity, scope and delivery and accepts before any invoice. Clean setup and document capture are never both for the same work.">
          <form action={offerOrder}>
            <RequestIdInput action="admin:service-offer" />
            <input type="hidden" name="farm_id" value={farmId} />
            <DialogFields>
              <Field label="Service" htmlFor="so-code" required>
                <Select id="so-code" name="code" required defaultValue="">
                  <option value="" disabled>Choose</option>
                  {catalogue.map((c) => (
                    <option key={c.code} value={c.code} disabled={!c.ready}>{c.name_en}{c.ready ? "" : " (not ready: supplier quote needed)"}</option>
                  ))}
                </Select>
              </Field>
              <Field label="How many (vehicles, hours or 1 visit)" htmlFor="so-qty" required><Input id="so-qty" name="quantity" inputMode="decimal" required /></Field>
              <Field label="Agreed total for on-site training (R)" htmlFor="so-quoted"><Input id="so-quoted" name="quoted" inputMode="decimal" /></Field>
              <Field label="Agreed travel for on-site training (R)" htmlFor="so-travel"><Input id="so-travel" name="travel" inputMode="decimal" /></Field>
              <Field label="Which set-up work" hint="Only for set-up: one open order for each piece of work." htmlFor="so-key"><Input id="so-key" name="work_key" maxLength={100} /></Field>
              <Field label="Offer open until" htmlFor="so-exp" required><Input id="so-exp" name="expires_on" type="date" required defaultValue={inDays(14)} /></Field>
            </DialogFields>
            <DialogFields columns={1}>
              <Field label="Scope" htmlFor="so-scope" required><Textarea id="so-scope" name="scope" rows={2} required maxLength={2000} /></Field>
              <Field label="Delivery, fitting and travel" htmlFor="so-delivery" required><Textarea id="so-delivery" name="delivery" rows={2} required maxLength={1000} /></Field>
              <Field label="Assumptions" htmlFor="so-assume"><Textarea id="so-assume" name="assumptions" rows={2} maxLength={1000} /></Field>
            </DialogFields>
            {/* It asked for the vehicles' internal numbers, typed by hand. */}
            {machines.length ? (
              <DialogSection title="Only for these vehicles">
                <div className="flex max-h-64 flex-col overflow-y-auto">
                  {machines.map((m) => <Checkbox key={m.id} id={`so-machine-${m.id}`} name="machine_ids" value={m.id} label={m.name} />)}
                </div>
              </DialogSection>
            ) : null}
            <DialogActions cancelLabel="Cancel"><SubmitButton>Offer it</SubmitButton></DialogActions>
          </form>
        </DialogForm>

        {loggable.length > 0 ? (
          <DialogForm trigger="Log work or a review" title="Log work or a review" closeLabel="Close" triggerVariant="secondary">
            <form action={logServiceWork}>
              <RequestIdInput action="admin:service-log" />
              <input type="hidden" name="farm_id" value={farmId} />
              <DialogFields>
                <Field label="For" htmlFor="sl-target" required>
                  <Select id="sl-target" name="target" required>
                    {loggable.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                  </Select>
                </Field>
                <Field label="Kind" htmlFor="sl-kind">
                  <Select id="sl-kind" name="kind" defaultValue="work">
                    <option value="work">Work (time)</option>
                    <option value="review">Review (shown to the owner)</option>
                  </Select>
                </Field>
                <Field label="What was done" htmlFor="sl-activity">
                  <Select id="sl-activity" name="activity" defaultValue="maintenance_planning">
                    {WORK_ACTIVITIES.map((a) => <option key={a} value={a}>{ACTIVITY_LABELS[a]}</option>)}
                  </Select>
                </Field>
                <Field label="Vehicle" htmlFor="sl-machine">
                  <Select id="sl-machine" name="machine_id" defaultValue="">
                    <option value="">None</option>
                    {machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                </Field>
                <Field label="Minutes" htmlFor="sl-min"><Input id="sl-min" name="minutes" inputMode="numeric" /></Field>
                <Field label="Date" htmlFor="sl-date" required><Input id="sl-date" name="worked_on" type="date" required defaultValue={today} /></Field>
                <Field label="Next review" hint="Only for a review." htmlFor="sl-next"><Input id="sl-next" name="next_review_on" type="date" /></Field>
              </DialogFields>
              <DialogFields columns={1}>
                <Field label="Note" htmlFor="sl-note" required><Textarea id="sl-note" name="note" rows={2} required maxLength={4000} /></Field>
                <Field label="What came out of it" hint="Only for a review: the owner reads this." htmlFor="sl-outcome"><Textarea id="sl-outcome" name="outcome" rows={2} maxLength={4000} /></Field>
              </DialogFields>
              <DialogActions cancelLabel="Cancel"><SubmitButton>Save</SubmitButton></DialogActions>
            </form>
          </DialogForm>
        ) : null}
      </div>
    </Card>
  );
}
