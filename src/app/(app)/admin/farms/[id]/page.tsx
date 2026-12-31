import Link from "next/link";
import { notFound } from "next/navigation";

import { errorMessage } from "@/lib/errors";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { dateTime, enumLabel, num, roleLabel, shortDate } from "@/lib/format";
import { PLANS, BILLING_PERIODS, planNameKey } from "@/lib/entitlements";
import { isUuid } from "@/lib/ids";
import { clientState, latestSubscriptions, isQuiet } from "@/lib/support/client-state";
import { dueState } from "@/lib/support/sla";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PlusIcon, BanIcon, CheckIcon, MailIcon } from "@/components/ui/icons";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { BillingArrangements } from "./arrangements";
import { Fact, FactList } from "@/components/ui/facts";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { StaffStatusBadge } from "@/components/support/support-parts";

import { updateFarm, impersonateFarm } from "./actions";
import { adminInviteUser, adminResendInvite, adminSetUserActive } from "./admin-actions";
import { openTicketForClient } from "@/app/(app)/admin/support/actions";
import { EmailText } from "@/components/ui/email-text";
import { ContactButtons } from "@/components/contact-buttons";
import { buttonVariants } from "@/components/ui/button";
import { FigureList, FigureRow } from "@/components/ui/figure-list";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { GoToLinks } from "@/components/ui/action-bar";
import { keepWords } from "@/components/ui/keep-words";
import { notificationTitle } from "@/lib/notifications/format";
import { owedByFarm } from "@/lib/billing/view";

type Person = {
  id: string;
  name: string;
  role: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  home: boolean;
  last_sign_in_at: string | null;
  whatsapp_linked: boolean;
  whatsapp_alerts: boolean;
};
type Client = {
  farm: {
    id: string; name: string; is_test: boolean; plan: string; billing_period: string; status: string;
    asset_count: number; created_at: string; billing_email: string | null; deleted_at: string | null;
    settings?: Record<string, unknown> | null;
  };
  people: Person[];
  usage: {
    machines: number; open_faults: number; jobs_30d: number; last_activity: string | null;
    ai_calls_month: number; ai_failed_month: number; ai_billed_cents_month: number;
  };
  channels: {
    whatsapp_linked: number; whatsapp_alerts: number; email_failures_7d: number; whatsapp_failures_7d: number;
    recent_failures: { channel: string; at: string; template: string; error: string | null }[];
  };
  visits: { id: string; started_at: string; ended_at: string | null; reason: string; ticket_id: string | null; admin_name: string | null }[];
};
type Ticket = { id: string; kind: string; status: string; subject: string; asked_by_name: string | null; next_due: string | null; opened_at: string };
type Sub = {
  farm_id: string; status: string; plan: string; billing_period: string; next_billing_on: string | null;
  failed_attempt_count: number; grace_ends_on: string | null; discount_label: string | null; created_at: string;
  asset_quota: number | null; equipment_extra_quota: number | null;
};
type Invoice = { id: string; farm_id: string; status: string; total_incl_cents: number; amount_paid_cents: number; due_on: string | null };

const STATE_TONE: Record<string, BadgeTone> = {
  paying: "ok",
  grace: "warning",
  awaiting_payment: "info",
  suspended: "danger",
  no_subscription: "neutral",
  not_charged: "neutral",
  billed_through: "neutral",
};

/**
 * One client, for Rapid Rise helping them: who to call, who is on the farm and whether they
 * ever signed in, where they stand with paying, their support cases, how much they use the
 * product, whether their alerts are reaching anyone, and every support visit with its reason.
 *
 * Read through `public.admin_client` (SECURITY DEFINER behind app.is_rr_support(), with the
 * admin's own session: sign-in times and the WhatsApp and delivery queues without the
 * service key) and the admin's own RLS for billing, as /admin/billing reads it.
 *
 * Billing is summarised and linked, not edited here: plan and status edits stay as they
 * were, minus "Trial" (decision 9) and minus switching a farm on, which comes from a
 * recorded payment (decision 3; the payments work owns it, see the hook in ./actions.ts).
 */
export default async function ClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; invited?: string; exited?: string; onboarded?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const supabase = await createClient();

  // A failed read is the error screen, not "not found".
  const clientData = must(await supabase.rpc("admin_client", { p_farm: id }), "admin-client:read");
  const client = (clientData as Client | null) ?? null;
  if (!client) notFound();
  const farm = client.farm;

  const results = await Promise.all([
    supabase.rpc("support_queue", { p_status: "all", p_kind: null, p_assignee: null, p_include_test: true, p_farm: id }),
    supabase
      .from("billing_subscriptions")
      .select("farm_id, status, plan, billing_period, next_billing_on, failed_attempt_count, grace_ends_on, discount_label, created_at, asset_quota, equipment_extra_quota")
      .eq("farm_id", id)
      .is("deleted_at", null),
    readAll<Invoice>(() => supabase.from("billing_invoices").select("id, farm_id, status, total_incl_cents, amount_paid_cents, due_on").eq("farm_id", id).eq("status", "open").is("deleted_at", null)),
    supabase.from("farms").select("settings, billed_through, billing_exempt").eq("id", id).maybeSingle(),
    // The last change of ANY kind: admin_client's own last_activity counts job cards and problems only.
    supabase.rpc("admin_farm_activity", { p_month_start: new Date().toISOString() }).eq("farm_id", id).maybeSingle(),
    // A bill with money paid back on it stands open again, and nobody owes it.
    readAll<{ invoice_id: string | null }>(() => supabase.from("billing_payments").select("id, invoice_id").eq("farm_id", id).lt("amount_incl_cents", 0).is("deleted_at", null)),
  ]);
  // A failed read showed "no cases" or "no subscription" about a client being helped.
  mustAll(results, "admin-client:detail");
  const tickets = ((results[0].data as Ticket[] | null) ?? []).slice(0, 20);
  const sub = latestSubscriptions((results[1].data as Sub[] | null) ?? []).get(id) ?? null;
  // Counted as their bill's own page counts it, so both say one amount.
  const owed = owedByFarm(results[2].data, new Set((results[5].data ?? []).map((p) => p.invoice_id ?? ""))).get(id) ?? null;
  const own = results[3].data as { settings: Record<string, unknown> | null; billed_through: string | null; billing_exempt: boolean | null } | null;
  const settings = (own?.settings ?? {}) as Record<string, unknown>;
  const lastUsed = (results[4].data as { last_seen: string | null } | null)?.last_seen ?? client.usage.last_activity;
  const quiet = isQuiet(lastUsed, new Date(), farm.created_at);
  const inviteLanguage = settings.default_language === "en" ? "en" : "af";

  const state = clientState({ ...farm, billing_exempt: own?.billing_exempt, billed_through: own?.billed_through }, sub);
  const owners = client.people.filter((p) => p.role === "owner");
  const openTickets = tickets.filter((tk) => tk.status === "open" || tk.status === "waiting");
  const now = new Date();
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  const lookInside = (
    <DialogForm
      trigger={t("adminHome.lookInside", locale)}
      title={t("adminHome.lookInsideTitle", locale)}
      description={t("adminHome.lookInsideHint", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={impersonateFarm}>
        <input type="hidden" name="id" value={farm.id} />
        <DialogFields columns={1}>
          {openTickets.length ? (
            <Field label={t("adminHome.visitCase", locale)} htmlFor="visit-ticket">
              <Select id="visit-ticket" name="ticket_id" defaultValue="">
                <option value="">{t("adminHome.visitNoCase", locale)}</option>
                {openTickets.map((tk) => (
                  <option key={tk.id} value={tk.id}>{tk.subject}</option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t("adminHome.visitMode", locale)} htmlFor="visit-mode" hint={t("adminHome.visitModeHint", locale)}>
            <Select id="visit-mode" name="mode" defaultValue="look">
              <option value="look">{t("adminHome.visitModeLook", locale)}</option>
              <option value="help">{t("adminHome.visitModeHelp", locale)}</option>
            </Select>
          </Field>
          <Field label={t("adminHome.visitReason", locale)} htmlFor="visit-reason" hint={t("adminHome.visitReasonHint", locale)}>
            <Textarea id="visit-reason" name="reason" rows={3} maxLength={300} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel} note={t("adminHome.visitNote", locale)}>
          <SubmitButton variant="primary">{t("adminHome.lookInsideGo", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={farm.name}
        back={{ href: "/admin/farms", label: t("adminHome.navClients", locale) }}
        badge={<Badge tone={STATE_TONE[state]}>{t(`adminHome.state.${state}`, locale)}</Badge>}
        meta={farm.is_test ? t("adminHome.testFarmMeta", locale) : t("adminHome.clientSince", locale).replace("{when}", shortDate(farm.created_at, locale))}
        actions={lookInside}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {/* After "Set up a customer" (20261105100000): what happened, in the order it did. */}
      {sp.onboarded ? (
        <Flash
          tone={sp.onboarded === "1" ? "success" : "warning"}
          message={t(
            sp.onboarded === "1" ? "adminHome.onboarded"
              : sp.onboarded === "noemail" ? "adminHome.onboardedNoEmail"
              : "adminHome.onboardedInviteFailed",
            locale,
          )}
        />
      ) : null}
      <Flash
        tone={sp.invited === "noemail" ? "warning" : "success"}
        message={
          sp.invited === "noemail"
            ? t("adminHome.invitedNoEmail", locale)
            : sp.invited === "resent"
              ? t("adminHome.inviteResent", locale)
              : sp.invited
                ? t("team.invited", locale)
                : sp.exited
                  ? t("admin.supportExited", locale)
                  : sp.saved
                    ? t("ui.saved", locale)
                    : undefined
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* == Who to call ================================================== */}
        <Card>
          <CardTitle>{t("adminHome.contactsTitle", locale)}</CardTitle>
          {owners.length === 0 ? (
            <p className="mt-2 text-sm text-ink-muted">{t("adminHome.noOwner", locale)}</p>
          ) : (
            <ul className="mt-1 flex flex-col divide-y divide-edge-soft">
              {owners.map((o) => (
                <li key={o.id} className="flex flex-col gap-2.5 py-3 last:pb-0">
                  <div>
                    <p className="font-semibold text-ink">{o.name}</p>
                    <p className="text-sm text-ink-muted">
                      {o.phone ? <span className="block tabular-nums">{o.phone}</span> : null}
                      {o.email ? <EmailText value={o.email} /> : null}
                      {!o.phone && !o.email ? t("adminHome.noContact", locale) : null}
                    </p>
                  </div>
                  <ContactButtons name={o.name} phone={o.phone} whatsapp={o.phone} email={o.email} locale={locale} />
                </li>
              ))}
            </ul>
          )}
          {/* Only when bills go to another address than the owner's. */}
          {farm.billing_email && !owners.some((o) => o.email?.toLowerCase() === farm.billing_email?.toLowerCase()) ? (
            <div className="mt-4 border-t border-edge-soft pt-3">
              <p className="text-sm text-ink-muted">{t("adminHome.billingEmail", locale)}</p>
              <p className="text-sm font-medium text-ink"><EmailText value={farm.billing_email} /></p>
              <div className="mt-2.5"><ContactButtons name={t("adminHome.billingEmail", locale)} email={farm.billing_email} locale={locale} /></div>
            </div>
          ) : null}
        </Card>

        {/* == Paying ======================================================== */}
        <Card>
          <CardHeader
            action={
              <DialogForm
                trigger={t("common.edit", locale)}
                triggerVariant="secondary"
                triggerSize="sm"
                title={t("adminHome.planEditTitle", locale)}
                description={farm.name}
                closeLabel={closeLabel}
                size="md"
              >
                <form action={updateFarm}>
                  <input type="hidden" name="id" value={farm.id} />
                  <DialogFields>
                    <Field label={t("adminHome.plan", locale)} htmlFor="plan">
                      <Select id="plan" name="plan" defaultValue={farm.plan}>
                        {PLANS.map((p) => (
                          <option key={p} value={p}>{t(planNameKey(p), locale)}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("adminHome.billingPeriod", locale)} htmlFor="billing_period">
                      <Select id="billing_period" name="billing_period" defaultValue={farm.billing_period}>
                        {BILLING_PERIODS.map((bp) => (
                          <option key={bp} value={bp}>{t(`billingPeriod.${bp}`, locale)}</option>
                        ))}
                      </Select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label={t("adminHome.farmStatus", locale)} htmlFor="status" hint={t("adminHome.activateByPayment", locale)}>
                        <Select id="status" name="status" defaultValue={farm.status}>
                          {/* What it is now (kept as is), and the two ways to switch it off. */}
                          <option value={farm.status}>{t("adminHome.keepStatus", locale).replace("{status}", t(`adminHome.farmStatusValue.${farm.status}`, locale))}</option>
                          {farm.status !== "suspended" ? <option value="suspended">{t("adminHome.farmStatusValue.suspended", locale)}</option> : null}
                          {farm.status !== "cancelled" ? <option value="cancelled">{t("adminHome.farmStatusValue.cancelled", locale)}</option> : null}
                        </Select>
                      </Field>
                    </div>
                  </DialogFields>
                  <DialogActions cancelLabel={cancelLabel}>
                    <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            }
          >
            <CardTitle>{t("adminHome.billingTitle", locale)}</CardTitle>
          </CardHeader>
          <FactList>
            <Fact label={t("adminHome.plan", locale)} value={t(planNameKey(farm.plan as (typeof PLANS)[number]), locale)} hint={t(`billingPeriod.${farm.billing_period}`, locale)} />
            {farm.status !== "active" ? <Fact label={t("adminHome.farmStatus", locale)} value={t(`adminHome.farmStatusValue.${farm.status}`, locale)} /> : null}
            <Fact
              label={t("adminHome.subscription", locale)}
              // enumLabel, not t(): a status with no label yet reads as its word, never as the
              // dotted key, which is what `suspended` showed until it had one (release-2).
              value={sub ? enumLabel("adminHome.subStatus", sub.status, locale) : t(own?.billed_through ? "adminHome.billedThrough" : "adminHome.noSubscription", locale)}
              hint={sub?.discount_label ?? undefined}
              muted={!sub}
            />
            <Fact
              label={t("adminHome.spaces", locale)}
              value={sub?.asset_quota != null
                ? t("adminBilling.usedOf", locale).replace("{used}", num(farm.asset_count)).replace("{quota}", num(sub.asset_quota))
                : num(farm.asset_count)}
              hint={sub?.equipment_extra_quota ? t("adminHome.spacesEquipment", locale).replace("{n}", num(sub.equipment_extra_quota)) : undefined}
            />
            {sub?.next_billing_on ? <Fact label={t("adminHome.nextCharge", locale)} value={shortDate(sub.next_billing_on, locale)} /> : null}
            {sub && sub.failed_attempt_count > 0 ? (
              <Fact label={t("adminHome.failedAttempts", locale)} value={num(sub.failed_attempt_count)} hint={sub.grace_ends_on ? t("adminHome.graceEnds", locale).replace("{when}", shortDate(sub.grace_ends_on, locale)) : undefined} />
            ) : null}
            <Fact
              label={t("adminHome.unpaidInvoices", locale)}
              value={owed ? <span className="text-status-overdue">{rands(owed.cents)}</span> : t("adminHome.none", locale)}
              hint={owed ? t(owed.invoices === 1 ? "adminHome.owedInvoice" : "adminHome.owedInvoices", locale).replace("{n}", num(owed.invoices)) : undefined}
              muted={!owed}
            />
          </FactList>
          <div className="mt-4 border-t border-edge-soft pt-3">
            <Link href={`/admin/billing?farm=${farm.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("adminHome.seeBilling", locale)}</Link>
          </div>
        </Card>
      </div>

      {/* == People ========================================================== */}
      <Card flush>
        <CardHeader
          className="px-4 pt-4 sm:px-5 sm:pt-5"
          action={
            <DialogForm
              trigger={t("adminHome.inviteAction", locale)}
              triggerIcon={<PlusIcon />}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("adminHome.inviteAction", locale)}
              description={t("adminHome.inviteHint", locale).replace("{farm}", farm.name)}
              closeLabel={closeLabel}
              size="md"
            >
              <form action={adminInviteUser}>
                <RequestIdInput action="admin:invite" />
                <input type="hidden" name="farm_id" value={farm.id} />
                <DialogFields>
                  <Field label={t("adminHome.personName", locale)} htmlFor="inv-name" required><Input id="inv-name" name="name" required /></Field>
                  <Field label={t("support.channelEmail", locale)} htmlFor="inv-email" required><Input id="inv-email" name="email" type="email" required /></Field>
                  <Field label={t("adminHome.role", locale)} htmlFor="inv-role">
                    <Select id="inv-role" name="role" defaultValue={owners.length ? "manager" : "owner"}>
                      {["owner", "manager", "mechanic", "operator"].map((r) => (
                        <option key={r} value={r}>{roleLabel(r, locale)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("adminHome.language", locale)} htmlFor="inv-lang">
                    <Select id="inv-lang" name="language" defaultValue={inviteLanguage}>
                      <option value="af">{t("settings.afrikaans", locale)}</option>
                      <option value="en">{t("settings.english", locale)}</option>
                    </Select>
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={cancelLabel}>
                  <SubmitButton variant="primary">{t("adminHome.inviteSend", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("adminHome.peopleTitle", locale)}</CardTitle>
        </CardHeader>
        {client.people.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5">{t("adminHome.noPeople", locale)}</p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminHome.personName", locale)}</Th>
                <Th>{t("adminHome.role", locale)}</Th>
                <Th>{t("adminHome.lastSignIn", locale)}</Th>
                <Th>{t("adminHome.whatsapp", locale)}</Th>
                <Th><span className="sr-only">{t("common.actions", locale)}</span></Th>
              </Tr>
            </Thead>
            <Tbody>
              {client.people.map((p) => (
                <Tr key={p.id}>
                  <Td label={t("adminHome.personName", locale)}>
                    <span className="block font-medium text-ink">
                      {p.name}
                      {!p.active ? <Badge tone="danger" className="ml-2">{t("adminHome.switchedOff", locale)}</Badge> : null}
                    </span>
                    {p.email ? <span className="block text-xs text-ink-muted"><EmailText value={p.email} /></span> : null}
                  </Td>
                  <Td label={t("adminHome.role", locale)}>
                    {roleLabel(p.role, locale)}
                    {!p.home ? <span className="block text-xs text-ink-muted">{t("adminHome.memberElsewhere", locale)}</span> : null}
                  </Td>
                  <Td label={t("adminHome.lastSignIn", locale)}>
                    {p.last_sign_in_at ? dateTime(p.last_sign_in_at, locale) : <Badge tone="info">{t("adminHome.invitePending", locale)}</Badge>}
                  </Td>
                  <Td label={t("adminHome.whatsapp", locale)} laptop={!p.whatsapp_linked}>
                    {p.whatsapp_linked ? t(p.whatsapp_alerts ? "adminHome.waAlertsOn" : "adminHome.waLinked", locale) : t("adminHome.waNotLinked", locale)}
                  </Td>
                  <Td corner className="text-right">
                    <ActionMenu title={p.name} label={t("common.actions", locale)} closeLabel={closeLabel}>
                      {p.email && p.active ? (
                        <ConfirmDialog
                          action={adminResendInvite}
                          triggerLook="menuItem" triggerIcon={<MailIcon />}
                          triggerLabel={t("adminHome.resendInvite", locale)}
                          title={t("adminHome.resendTitle", locale).replace("{name}", p.name)}
                          intro={t("adminHome.resendBody", locale).replace("{email}", p.email)}
                          confirmLabel={t("adminHome.resendInvite", locale)}
                          cancelLabel={cancelLabel}
                          closeLabel={closeLabel}
                          tone="brand"
                        >
                          <RequestIdInput action="admin:resend-invite" />
                          <input type="hidden" name="farm_id" value={farm.id} />
                          <input type="hidden" name="user_id" value={p.id} />
                        </ConfirmDialog>
                      ) : null}
                      <ConfirmDialog
                        action={adminSetUserActive}
                        triggerLook="menuItem" triggerIcon={p.active ? <BanIcon /> : <CheckIcon />}
                        triggerLabel={p.active ? t("adminHome.deactivate", locale) : t("adminHome.activate", locale)}
                        title={(p.active ? t("adminHome.deactivateTitle", locale) : t("adminHome.activateTitle", locale)).replace("{name}", p.name)}
                        intro={p.active ? t("adminHome.deactivateBody", locale) : t("adminHome.activateBody", locale)}
                        confirmLabel={p.active ? t("adminHome.deactivate", locale) : t("adminHome.activate", locale)}
                        cancelLabel={cancelLabel}
                        closeLabel={closeLabel}
                        tone={p.active ? "danger" : "brand"}
                      >
                        <input type="hidden" name="farm_id" value={farm.id} />
                        <input type="hidden" name="user_id" value={p.id} />
                        <input type="hidden" name="active" value={p.active ? "false" : "true"} />
                      </ConfirmDialog>
                    </ActionMenu>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </Card>

      {/* == Support cases ===================================================== */}
      <Card flush>
        <CardHeader
          className="px-4 pt-4 sm:px-5 sm:pt-5"
          action={
            client.people.length ? (
              <DialogForm
                trigger={t("adminHome.newTicket", locale)}
                triggerIcon={<PlusIcon />}
                triggerVariant="secondary"
                triggerSize="sm"
                title={t("adminHome.newTicket", locale)}
                description={t("adminHome.newTicketHint", locale)}
                closeLabel={closeLabel}
                size="md"
              >
                <form action={openTicketForClient}>
                  <RequestIdInput action="support:open-for-client" />
                  <input type="hidden" name="farm_id" value={farm.id} />
                  <DialogFields>
                    <Field label={t("adminHome.newTicketPerson", locale)} htmlFor="nt-person">
                      <Select id="nt-person" name="user_id" defaultValue={owners[0]?.id ?? client.people[0]?.id}>
                        {client.people.filter((p) => p.active).map((p) => (
                          <option key={p.id} value={p.id}>{`${p.name} (${roleLabel(p.role, locale)})`}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("adminHome.newTicketChannel", locale)} htmlFor="nt-channel">
                      <Select id="nt-channel" name="channel" defaultValue="phone">
                        {["phone", "whatsapp", "email", "in_person"].map((c) => (
                          <option key={c} value={c}>{t(`support.channel.${c}`, locale)}</option>
                        ))}
                      </Select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label={t("support.askKind", locale)} htmlFor="nt-kind">
                        <Select id="nt-kind" name="kind" defaultValue="help_request">
                          {["help_request", "privacy_request", "export_request"].map((k) => (
                            <option key={k} value={k}>{t(`support.kind.${k}`, locale)}</option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label={t("help.subject", locale)} htmlFor="nt-subject" required>
                        <Input id="nt-subject" name="subject" required maxLength={200} />
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label={t("adminHome.newTicketSummary", locale)} htmlFor="nt-message" hint={t("adminHome.newTicketSummaryHint", locale)} required>
                        <Textarea id="nt-message" name="message" required rows={5} maxLength={4000} />
                      </Field>
                    </div>
                  </DialogFields>
                  <DialogActions cancelLabel={cancelLabel}>
                    <SubmitButton variant="primary">{t("adminHome.newTicketSave", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            ) : null
          }
        >
          <CardTitle>{t("adminHome.ticketsTitle", locale)}</CardTitle>
        </CardHeader>
        {tickets.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5 sm:pb-5">{t("adminHome.noTickets", locale)}</p>
        ) : (
          <div className="border-t border-edge-soft">
            <RowList bare>
              {tickets.map((tk) => {
                const due = dueState(tk.next_due, now);
                return (
                  <LinkRow
                    key={tk.id}
                    href={`/admin/support/${tk.id}`}
                    title={tk.subject}
                    sub={[t(`support.kind.${tk.kind}`, locale), dateTime(tk.opened_at, locale), tk.asked_by_name].filter(Boolean).join(" · ")}
                    badges={
                      <>
                        {due === "overdue" || due === "today" ? (
                          <Badge tone={due === "overdue" ? "danger" : "warning"}>{t(`support.due.${due}`, locale)}</Badge>
                        ) : null}
                        <StaffStatusBadge status={tk.status} locale={locale} />
                      </>
                    }
                  />
                );
              })}
            </RowList>
          </div>
        )}
      </Card>

      {/* == Use and channels ================================================= */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t("adminHome.usageTitle", locale)}</CardTitle></CardHeader>
          <FigureList>
            <FigureRow label={t("adminHome.lastActivity", locale)} value={lastUsed ? shortDate(lastUsed, locale) : t("adminHome.never", locale)} tone={quiet ? "due" : "default"} />
            <FigureRow label={t("adminHome.machines", locale)} value={num(client.usage.machines)} />
            <FigureRow label={t("adminHome.openFaults", locale)} value={num(client.usage.open_faults)} tone={client.usage.open_faults ? "due" : "default"} />
            <FigureRow label={t("adminHome.jobs30d", locale)} value={num(client.usage.jobs_30d)} />
            <FigureRow label={t("adminHome.aiCalls", locale)} value={num(client.usage.ai_calls_month)} note={client.usage.ai_failed_month ? t("adminHome.aiFailedNote", locale).replace("{n}", num(client.usage.ai_failed_month)) : undefined} />
            <FigureRow label={t("adminHome.aiBilled", locale)} value={rands(client.usage.ai_billed_cents_month)} />
            <FigureRow label={t("adminHome.waLinkedPeople", locale)} value={num(client.channels.whatsapp_linked)} note={client.channels.whatsapp_linked ? t("adminHome.waAlertsNote", locale).replace("{n}", num(client.channels.whatsapp_alerts)) : undefined} />
          </FigureList>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardTitle>{t("adminHome.deliveryTitle", locale)}</CardTitle>
            {client.channels.email_failures_7d || client.channels.whatsapp_failures_7d || client.channels.recent_failures.length ? (
              <>
                <FactList className="mt-2">
                  <Fact label={t("adminHome.emailFailures", locale)} value={num(client.channels.email_failures_7d)} />
                  <Fact label={t("adminHome.whatsappFailures", locale)} value={num(client.channels.whatsapp_failures_7d)} />
                </FactList>
                <ul className="mt-3 flex flex-col divide-y divide-edge-soft border-t border-edge-soft text-sm">
                  {client.channels.recent_failures.map((f, i) => (
                    <li key={`${f.at}-${i}`} className="py-2.5">
                      <span className="block font-medium text-ink">{notificationTitle(f.template, locale)}</span>
                      <span className="block break-words text-ink-muted">
                        {keepWords([t(`support.channel.${f.channel === "email" ? "email" : "whatsapp"}`, locale), dateTime(f.at, locale), f.error].filter(Boolean).join(" · "))}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 text-sm text-ink-muted">{t("adminHome.noFailures", locale)}</p>
            )}
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("adminHome.visitsTitle", locale)}</CardTitle></CardHeader>
            {client.visits.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("adminHome.noVisits", locale)}</p>
            ) : (
              <RowList bleed>
                {client.visits.map((v) => (
                  <LinkRow
                    key={v.id}
                    href={v.ticket_id ? `/admin/support/${v.ticket_id}` : undefined}
                    title={v.reason}
                    sub={[v.admin_name ?? t("adminHome.rapidRise", locale), dateTime(v.started_at, locale), v.ended_at ? t("adminHome.visitEnded", locale).replace("{when}", dateTime(v.ended_at, locale)) : null].filter(Boolean).join(" · ")}
                    badges={v.ended_at ? undefined : <Badge tone="info">{t("adminHome.visitOpen", locale)}</Badge>}
                  />
                ))}
              </RowList>
            )}
          </Card>
        </div>
      </div>

      <BillingArrangements farmId={id} />

      <GoToLinks
        label={t("goTo.label", locale)}
        links={[
          { href: `/admin/driver-integrations?farm=${farm.id}`, label: t("driving.integrations", locale) },
          { href: "/admin/features", label: t("nav.adminFeatures", locale) },
        ]}
      />
    </PageContainer>
  );
}
