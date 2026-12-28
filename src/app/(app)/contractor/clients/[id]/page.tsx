import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { notFound, redirect } from "next/navigation";
import { requireProfile, homePathFor, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { shortDate, num } from "@/lib/format";
import { rands } from "@/lib/money";
import { telHref, waHref, mailtoHref } from "@/lib/contact";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { buttonVariants } from "@/components/ui/button";
import { Fact, FactList } from "@/components/ui/facts";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { backHref } from "@/components/ui/back-href";
import { TextField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { TrashIcon, PlusIcon, PhoneIcon, ChatIcon, MailIcon } from "@/components/ui/icons";
import { isUuid } from "@/lib/ids";
import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { readFreshClientLink } from "@/lib/client-link-cookie";
import { ActionMenu } from "@/components/ui/action-menu";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Disclosure } from "@/components/ui/disclosure";
import { DocStatus as DocStatusBadge, WorkStatus } from "@/components/ui/status";
import { NewDocument } from "@/components/partner/new-document";
import { workshopPlanAllows } from "@/lib/contractor-plan";
import { customerMoney, invoiceOwedCents, type DocKind, type DocStatus, shownNumber } from "@/lib/partner-docs";
import { workKindLabel, type WorkKind, type WorkStatus as WorkStatusValue } from "@/lib/work";
import {
  ClientMessagesCard, ClientPageLinkCard, VehicleStatusBadge, VehicleStatusDialog,
  type ClientLinkRow, type ClientMessage,
} from "./client-page-cards";
import {
  updateClientRecord, removeClientRecord, addClientVehicle,
  removeClientVehicle, requestClientLink, syncClientVehicles,
} from "../actions";

/**
 * One client in the partner's book (F15).
 *
 * Three states, and the screen says plainly which one you are in:
 *   * not on FLEETWISE, the partner keeps their own notes and vehicle list here;
 *   * asked, a request is with the customer, and only the customer can accept it;
 *   * connected, the farm's real fleet is now reachable, and the notebook vehicles can
 *     be copied across in one action.
 */

type ClientRow = {
  id: string; name: string; contact_name: string | null;
  phone: string | null; whatsapp: string | null; email: string | null;
  address: string | null; notes: string | null;
  trading_name: string | null; reg_number: string | null; vat_number: string | null;
  payment_terms_days: number | null; credit_limit_cents: number | null;
  farm_id: string | null; link_status: string;
  requested_at: string | null; linked_at: string | null; synced_at: string | null;
};

type Vehicle = {
  id: string; name: string; make: string | null; model: string | null;
  reg_no: string | null; serial_no: string | null; year: number | null;
  notes: string | null; machine_id: string | null;
  status: string | null; status_note: string | null; status_updated_at: string | null;
};

type MessageRow = Omit<ClientMessage, "fileUrl" | "vehicleName" | "documentNumber">;

type DocRow = {
  id: string; kind: DocKind; status: DocStatus; number: string; subject: string | null;
  issue_date: string; due_date: string | null; total_cents: number; amount_paid_cents: number;
  partner_client_vehicle_id: string | null; corrects_document_id: string | null;
};

type JobRow = { id: string; kind: WorkKind; status: WorkStatusValue; title: string | null; created_at: string };

/** i18n key suffix per document kind (the same map as the documents list). */
const KIND_KEY: Record<DocKind, string> = {
  quote: "Quote", invoice: "Invoice", credit_note: "Credit", debit_note: "Debit",
};
/** The newest few show; the rest open under "older" rather than making the page endless. */
const SHOW_FIRST = 8;

export default async function PartnerClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;

  const supabase = await createClient();
  // A failed read is the error screen, not "not found".
  const data = must(
    await supabase
      .from("partner_clients")
      .select("*")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "contractor-client:record",
  );
  const client = data as ClientRow | null;
  if (!client) notFound();

  const results = await Promise.all([
    supabase
      .from("partner_client_vehicles")
      .select("id, name, make, model, reg_no, serial_no, year, notes, machine_id, status, status_note, status_updated_at")
      .eq("client_id", id)
      .is("deleted_at", null)
      .order("name"),
    client.farm_id
      ? supabase.from("farms").select("id, name").eq("id", client.farm_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // What this customer owes against the limit filed below (0500). Runs under the
    // caller's own RLS, a rival workshop passing this id reads zeros.
    supabase.rpc("partner_client_exposure", {
      p_workshop: profile.workshop_id,
      p_client: id,
    }),
    // The client's own page (20261208170000): the open link, and what they sent from it.
    supabase
      .from("partner_client_links")
      .select("id, expires_at, revoked_at, last_viewed_at, created_at")
      .eq("client_id", id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1),
    // Everything this partner has billed or quoted this customer (9 Dec 2026): by the
    // client record, and once connected, by their farm as well. RLS already limits it to
    // this workshop's own documents; the workshop filter says so in the query too.
    (() => {
      const q = supabase
        .from("partner_documents")
        .select("id, kind, status, number, subject, issue_date, due_date, total_cents, amount_paid_cents, partner_client_vehicle_id, corrects_document_id")
        .eq("workshop_id", profile.workshop_id ?? "")
        .is("deleted_at", null)
        .order("issue_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(200);
      return client.farm_id ? q.or(`partner_client_id.eq.${id},farm_id.eq.${client.farm_id}`) : q.eq("partner_client_id", id);
    })(),
    client.farm_id
      ? supabase
          .from("work_requests")
          .select("id, kind, status, title, created_at")
          .eq("farm_id", client.farm_id)
          .eq("workshop_id", profile.workshop_id ?? "")
          .order("created_at", { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("partner_client_messages")
      .select("id, kind, body, sender_name, vehicle_id, document_id, file_name, file_path, read_at, handled_at, created_at")
      .eq("client_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  // A failed read showed no vehicles to copy and hid the over-limit warning.
  mustAll(results, "contractor-client:detail");
  const [
    { data: vData }, { data: farmData }, { data: expData }, { data: linkData },
    { data: docData }, { data: jobData }, { data: msgData },
  ] = results;
  const docs = (docData ?? []) as DocRow[];
  // The notes raised against each invoice, so its row says what is owed on it now.
  const notesFor = new Map<string, DocRow[]>();
  for (const d of docs) {
    if (d.corrects_document_id) notesFor.set(d.corrects_document_id, [...(notesFor.get(d.corrects_document_id) ?? []), d]);
  }
  const jobs = (jobData ?? []) as JobRow[];
  const money = customerMoney(docs);
  const { plan } = await currentWorkshop(profile);
  const canBuild = plan != null && workshopPlanAllows(plan, "build_documents");
  // A connected customer is billed as their farm (resolveRecipient), so the form starts there.
  const fromHere = encodeURIComponent(`/contractor/clients/${id}`);
  const link = ((linkData ?? []) as ClientLinkRow[])[0] ?? null;
  const freshUrl = await readFreshClientLink(id);
  const messages = await clientMessages(supabase, id, (msgData ?? []) as MessageRow[], (vData ?? []) as Vehicle[]);

  const vehicles = (vData ?? []) as Vehicle[];
  const vehicleName = new Map(vehicles.map((v) => [v.id, v.name]));
  // Each vehicle's own history (20261209130000): how many documents name it, and the latest.
  // Read from the documents above, newest first, so the first match is the last one.
  const vehicleDocs = new Map<string, { n: number; last: string }>();
  for (const d of docs) {
    if (!d.partner_client_vehicle_id) continue;
    const seen = vehicleDocs.get(d.partner_client_vehicle_id);
    if (seen) seen.n += 1;
    else vehicleDocs.set(d.partner_client_vehicle_id, { n: 1, last: d.issue_date });
  }
  const farm = farmData as { id: string; name: string } | null;
  const toCopy = vehicles.filter((v) => !v.machine_id).length;
  const connected = !!client.farm_id;
  const exposure = (Array.isArray(expData) ? expData[0] : expData) as {
    has_limit: boolean;
    limit_cents: number;
    outstanding_cents: number;
    over_cents: number;
    pct_used: number | null;
  } | null;

  return (
    <PageContainer>
      <PageHeader
        title={client.name}
        back={{ href: backHref(sp.from, "/contractor/clients"), label: t("clients.title", locale) }}
        badge={
          connected ? (
            <Badge tone="ok">{t("clients.connected", locale)}</Badge>
          ) : client.link_status === "requested" ? (
            <Badge tone="info">{t("clients.asked", locale)}</Badge>
          ) : null
        }
        meta={client.trading_name && client.trading_name !== client.name ? client.trading_name : undefined}
      />

      <Flash tone="error" message={sp.error === "already-synced" ? t("clients.alreadySynced", locale) : errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved || sp.added ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.asked ? t("clients.askedFlash", locale) : undefined} />
      <Flash clearParams={["link"]} tone="success" message={sp.link === "made" ? t("clientPage.madeFlash", locale) : sp.link === "ended" ? t("clientPage.endedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.connected ? t("clients.connectedFlash", locale) : undefined} />
      {/* A partial copy is a warning, not a success: the offer stays open and the rest
          are still waiting, so saying "done" would be a lie. */}
      <Flash
        tone={sp.failed ? "warning" : "success"}
        message={
          sp.synced
            ? (sp.failed ? t("clients.syncPartial", locale) : t("clients.syncedFlash", locale)).replace("{n}", sp.synced)
            : undefined
        }
      />

      {/* == Where this client stands =============================== */}
      <Card>
        <CardHeader><CardTitle>{t("clients.statusTitle", locale)}</CardTitle></CardHeader>
        {connected ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-sand-700">
              {t("clients.connectedBody", locale)} <span className="font-medium">{farm?.name}</span>
              {client.linked_at ? ` · ${shortDate(client.linked_at, locale)}` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href="/machines" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {t("clients.seeFleet", locale)}
              </Link>
              <Link href="/work" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {t("nav.work", locale)}
              </Link>
              <Link href="/documents" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {t("nav.documents", locale)}
              </Link>
            </div>

            {toCopy > 0 && !client.synced_at ? (
              <div className="rounded-xl border border-brand-200 bg-brand-tint/60 p-3">
                <p className="text-sm font-medium text-sand-900">{t("clients.syncTitle", locale)}</p>
                <p className="mb-3 mt-1 text-sm text-sand-600">
                  {t("clients.syncBody", locale).replace("{n}", String(toCopy))}
                </p>
                <ConfirmDialog
                  action={syncClientVehicles}
                  triggerLabel={t("clients.syncAction", locale)}
                  triggerVariant="primary"
                  triggerSize="sm"
                  title={t("clients.syncConfirmTitle", locale)}
                  intro={t("clients.syncConfirmBody", locale).replace("{n}", String(toCopy)).replace("{farm}", farm?.name ?? "")}
                  consequences={[t("clients.syncConsequence", locale)]}
                  confirmLabel={t("clients.syncAction", locale)}
                  cancelLabel={t("common.cancel", locale)}
                  closeLabel={t("ui.close", locale)}
                  tone="brand"
                >
                  <input type="hidden" name="client_id" value={client.id} />
                </ConfirmDialog>
              </div>
            ) : client.synced_at ? (
              <p className="text-sm text-sand-500">
                {t("clients.syncedAlready", locale)} {shortDate(client.synced_at, locale)}
              </p>
            ) : null}
          </div>
        ) : client.link_status === "requested" ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-sand-700">{t("clients.askedBody", locale)}</p>
            {client.requested_at ? (
              <p className="text-sm text-sand-500">
                {t("clients.askedOn", locale)} {shortDate(client.requested_at, locale)}
              </p>
            ) : null}
            <p className="text-sm text-sand-500">{t("clients.askedShare", locale)}</p>
            <div className="flex flex-wrap gap-2">
              {client.whatsapp ? (
                <a
                  href={waHref(client.whatsapp, t("clients.inviteMessage", locale)) ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  {t("clients.shareWhatsapp", locale)}
                </a>
              ) : null}
              {client.email ? (
                <a href={mailtoHref(client.email, t("clients.inviteSubject", locale), t("clients.inviteMessage", locale)) ?? "#"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  {t("clients.shareEmail", locale)}
                </a>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-sand-700">{t("clients.notConnectedBody", locale)}</p>
            {client.email ? (
              <form action={requestClientLink}>
                <input type="hidden" name="client_id" value={client.id} />
                <SubmitButton size="sm">{t("clients.askToConnect", locale)}</SubmitButton>
              </form>
            ) : (
              <p className="text-sm text-sand-500">{t("clients.needEmail", locale)}</p>
            )}
          </div>
        )}
      </Card>

      {/* == What they owe against their limit (0500) =================
          Sits immediately above the card where the limit is typed, so the number and the
          setting that governs it are read together. Shown whenever a limit is filed, not
          only when it is breached: "you have used 40% of it" is the useful state, and a
          panel that appears only in trouble teaches people it is not watching. */}
      {exposure?.has_limit ? (
        <Card>
          <CardHeader><CardTitle>{t("credit.title", locale)}</CardTitle></CardHeader>
          <FactList>
            <Fact label={t("credit.outstanding", locale)} value={rands(exposure.outstanding_cents)} />
            <Fact label={t("credit.limit", locale)} value={rands(exposure.limit_cents)} />
          </FactList>
          {exposure.pct_used != null ? (
            <div className="mt-2">
              <Badge tone={exposure.over_cents > 0 ? "danger" : exposure.pct_used >= 80 ? "warning" : "ok"}>
                {t("credit.pctUsed", locale).replace("{pct}", num(exposure.pct_used, 0))}
              </Badge>
            </div>
          ) : null}
          {exposure.over_cents > 0 ? (
            <p className="mt-3 rounded-lg bg-status-overdue/10 px-3 py-2 text-sm text-sand-800">
              {t("credit.over", locale).replace("{amount}", rands(exposure.over_cents))}
            </p>
          ) : null}
          {/* Said plainly, because the alternative is someone believing an invoice will be
              refused. It will not, see the 0500 header for why that is deliberate. */}
          <p className="mt-2 text-xs text-sand-500">{t("credit.advisory", locale)}</p>
        </Card>
      ) : null}

      {/* == Documents and money (9 Dec 2026) ========================
          A client record that could not say what the customer owes, or list what was
          quoted and billed to them, was an address book, not a customer record. */}
      <Card>
        <CardHeader
          action={
            <NewDocument
              locale={locale}
              canBuild={canBuild}
              preset={connected && client.farm_id ? { kind: "farm", id: client.farm_id } : { kind: "client", id: client.id }}
            />
          }
        >
          <CardTitle>{t("clients.moneyTitle", locale)}</CardTitle>
        </CardHeader>
        <StatGrid columns={3}>
          <Stat size="md" label={t("doc.outstanding", locale)} value={rands(money.owedCents)} tone={money.owedCents > 0 ? "due" : "ok"} />
          <Stat size="md" label={t("clients.billed", locale)} value={rands(money.billedCents)} />
          <Stat size="md" label={t("clients.paid", locale)} value={rands(money.paidCents)} />
        </StatGrid>
        {docs.length === 0 ? (
          <p className="mt-3 text-sm text-sand-500">{t("clients.noDocsYet", locale)}</p>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            <ul className="flex flex-col gap-2">
              {docs.slice(0, SHOW_FIRST).map((d) => <ClientDocRow key={d.id} d={d} notes={notesFor.get(d.id)} locale={locale} from={fromHere} vehicle={d.partner_client_vehicle_id ? vehicleName.get(d.partner_client_vehicle_id) : undefined} />)}
            </ul>
            {docs.length > SHOW_FIRST ? (
              <Disclosure summary={t("clients.olderDocs", locale).replace("{n}", String(docs.length - SHOW_FIRST))}>
                <ul className="flex flex-col gap-2">
                  {docs.slice(SHOW_FIRST).map((d) => <ClientDocRow key={d.id} d={d} notes={notesFor.get(d.id)} locale={locale} from={fromHere} vehicle={d.partner_client_vehicle_id ? vehicleName.get(d.partner_client_vehicle_id) : undefined} />)}
                </ul>
              </Disclosure>
            ) : null}
          </div>
        )}
      </Card>

      {connected ? (
        <Card>
          <CardHeader><CardTitle>{t("clients.jobsTitle", locale)}</CardTitle></CardHeader>
          {jobs.length === 0 ? (
            <p className="text-sm text-sand-500">{t("clients.noJobsYet", locale)}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {jobs.slice(0, SHOW_FIRST * 2).map((j) => (
                <li key={j.id}>
                  <Link
                    href={`/work/${j.id}?from=${fromHere}`}
                    className="focus-ring flex flex-wrap items-center gap-2 rounded-lg border border-sand-200 px-3 py-2 hover:border-brand-300 hover:bg-brand-tint/40"
                  >
                    <span className="min-w-0 font-medium text-sand-900">
                      {workKindLabel(j.kind, locale)}{j.title ? ` · ${j.title}` : ""}
                    </span>
                    <WorkStatus value={j.status} locale={locale} />
                    <span className="ml-auto text-xs text-sand-500">{shortDate(j.created_at, locale)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {/* == Contact ================================================ */}
      <Card>
        <CardHeader
          action={
            /* Fourteen fields, including the billing identity a tax invoice needs, were
               open on a card headed "Contact". The contact details are what somebody
               opens this for; changing them is the occasional act. */
            <DialogForm
              trigger={t("common.edit", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("clients.contactTitle", locale)}
              description={client.name}
              closeLabel={t("ui.close", locale)}
            >
              <form action={updateClientRecord}>
                <DialogFields columns={1}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <TextField name="name" label={t("clients.name", locale)} defaultValue={client.name} required />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField name="contact_name" label={t("clients.contactName", locale)} defaultValue={client.contact_name ?? ""} />
                    <TextField name="phone" type="tel" label={t("clients.phone", locale)} defaultValue={client.phone ?? ""} />
                    <TextField name="whatsapp" type="tel" label={t("clients.whatsapp", locale)} defaultValue={client.whatsapp ?? ""} />
                    <TextField name="email" type="email" label={t("clients.email", locale)} defaultValue={client.email ?? ""} />
                  </div>
                  <TextareaField name="address" rows={2} label={t("clients.address", locale)} defaultValue={client.address ?? ""} />
  
                  {/* Billing identity (0410). Held on the client so it is not retyped, and so it
                      is right on the invoice, where a missing VAT number costs them the claim. */}
                  <fieldset className="flex flex-col gap-3 rounded-lg border border-sand-200 bg-sand-50 p-3">
                    <legend className="px-1 text-sm font-semibold text-sand-900">{t("clients.billing", locale)}</legend>
                    <p className="-mt-1 text-sm text-sand-600">{t("clients.billingHint", locale)}</p>
                    <TextField name="trading_name" label={t("clients.tradingName", locale)} defaultValue={client.trading_name ?? ""} />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TextField
                        name="vat_number"
                        label={t("clients.vatNo", locale)}
                        hint={t("clients.vatNoHint", locale)}
                        defaultValue={client.vat_number ?? ""}
                      />
                      <TextField name="reg_number" label={t("clients.regNo", locale)} defaultValue={client.reg_number ?? ""} />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TextField
                        name="payment_terms_days"
                        type="number"
                        min={0}
                        max={365}
                        label={t("clients.terms", locale)}
                        hint={t("clients.termsHint", locale)}
                        defaultValue={client.payment_terms_days != null ? String(client.payment_terms_days) : ""}
                      />
                      <TextField
                        name="credit_limit"
                        label={t("clients.creditLimit", locale)}
                        hint={t("clients.creditLimitHint", locale)}
                        defaultValue={client.credit_limit_cents != null ? (client.credit_limit_cents / 100).toFixed(2) : ""}
                      />
                    </div>
                  </fieldset>
  
                  <TextareaField name="notes" rows={3} label={t("clients.notes", locale)} defaultValue={client.notes ?? ""} />
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("clients.contactTitle", locale)}</CardTitle>
        </CardHeader>
        {/* What is on file, stated. This card showed three buttons and none of the
            details themselves: the phone number, the VAT number a tax invoice needs and
            the terms were readable only inside the edit dialog's input boxes. A contact
            line is listed when it is filled; the two billing facts an invoice depends on
            always show, so a missing one reads as missing. */}
        <FactList>
          {client.contact_name ? <Fact label={t("clients.contactName", locale)} value={client.contact_name} /> : null}
          {client.phone ? <Fact label={t("clients.phone", locale)} value={client.phone} /> : null}
          {client.whatsapp && client.whatsapp !== client.phone ? (
            <Fact label={t("clients.whatsapp", locale)} value={client.whatsapp} />
          ) : null}
          {client.email ? <Fact label={t("clients.email", locale)} value={<span className="break-all">{client.email}</span>} /> : null}
          {client.address ? <Fact label={t("clients.address", locale)} value={<span className="whitespace-pre-line">{client.address}</span>} /> : null}
          <Fact
            label={t("clients.vatNo", locale)}
            value={client.vat_number ?? t("settings.notSet", locale)}
            muted={!client.vat_number}
          />
          <Fact
            label={t("clients.terms", locale)}
            value={client.payment_terms_days != null ? num(client.payment_terms_days, 0) : t("settings.notSet", locale)}
            muted={client.payment_terms_days == null}
          />
          {client.reg_number ? <Fact label={t("clients.regNo", locale)} value={client.reg_number} /> : null}
          {client.credit_limit_cents != null ? (
            <Fact label={t("credit.limit", locale)} value={rands(client.credit_limit_cents)} />
          ) : null}
          {client.notes ? <Fact label={t("clients.notes", locale)} value={<span className="whitespace-pre-line">{client.notes}</span>} /> : null}
        </FactList>
        {client.phone || client.whatsapp || client.email ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {client.phone ? (
              <a href={telHref(client.phone) ?? "#"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <PhoneIcon className="text-base" /> {t("contact.call", locale)}
              </a>
            ) : null}
            {client.whatsapp ? (
              <a href={waHref(client.whatsapp) ?? "#"} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <ChatIcon className="text-base" /> {t("contact.whatsapp", locale)}
              </a>
            ) : null}
            {client.email ? (
              <a href={mailtoHref(client.email) ?? "#"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <MailIcon className="text-base" /> {t("contact.email", locale)}
              </a>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* == Their vehicles ========================================= */}
      <Card>
        <CardHeader
          action={
            /* Seven fields for a vehicle nobody is adding most of the time, under the
               list of the ones they already have. */
            <DialogForm
              trigger={t("clients.addVehicle", locale)}
              triggerIcon={<PlusIcon />}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("clients.addVehicle", locale)}
              description={client.name}
              closeLabel={t("ui.close", locale)}
            >
              <form action={addClientVehicle} data-offline-create="client_vehicle">
                <RequestIdInput action="clients:add-vehicle" />
                <input type="hidden" name="client_id" value={client.id} />
                <DialogFields>
                  <div className="sm:col-span-2">
                    <TextField name="name" label={t("clients.vehicleName", locale)} hint={t("clients.vehicleNameHint", locale)} required />
                  </div>
                  <TextField name="make" label={t("clients.make", locale)} />
                  <TextField name="model" label={t("clients.model", locale)} />
                  <TextField name="reg_no" label={t("clients.regNo", locale)} />
                  <TextField name="year" type="number" min={1900} max={2200} label={t("clients.year", locale)} />
                  <div className="sm:col-span-2">
                    <TextField name="serial_no" label={t("clients.serialNo", locale)} />
                  </div>
                  <div className="sm:col-span-2">
                    <TextareaField name="notes" rows={2} label={t("clients.notes", locale)} />
                  </div>
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton variant="primary" leftIcon={<PlusIcon />}>{t("clients.addVehicle", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("clients.vehiclesTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="mb-3 text-sm text-sand-600">
          {connected ? t("clients.vehiclesConnectedHint", locale) : t("clients.vehiclesHint", locale)}
        </p>

        {vehicles.length > 0 ? (
          <ul className="mb-4 flex flex-col gap-2">
            {vehicles.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-sand-200 px-3 py-2">
                <span className="font-medium text-sand-900">{v.name}</span>
                <span className="text-sm text-sand-600">
                  {[v.make, v.model, v.year ? String(v.year) : null, v.reg_no].filter(Boolean).join(" · ")}
                </span>
                {v.machine_id ? (
                  <Badge tone="ok">{t("clients.inFleet", locale)}</Badge>
                ) : null}
                <VehicleStatusBadge status={v.status} locale={locale} />
                <span className="ml-auto">
                  <ActionMenu title={v.name} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
                  <VehicleStatusDialog locale={locale} clientId={client.id} vehicle={v} />
                  <ConfirmDialog
                    action={removeClientVehicle}
                    triggerLabel={t("common.remove", locale)}
                    triggerIcon={<TrashIcon />}
                    triggerLook="menuItem"
                    title={t("clients.removeVehicle", locale)}
                    intro={v.name}
                    confirmLabel={t("common.remove", locale)}
                    cancelLabel={t("common.cancel", locale)}
                    closeLabel={t("ui.close", locale)}
                  >
                    <input type="hidden" name="client_id" value={client.id} />
                    <input type="hidden" name="vehicle_id" value={v.id} />
                  </ConfirmDialog>
                  </ActionMenu>
                </span>
                {v.status_note ? <p className="w-full text-sm text-sand-600">{v.status_note}</p> : null}
                {vehicleDocs.has(v.id) ? (
                  <p className="w-full text-xs text-sand-500">
                    {t(vehicleDocs.get(v.id)!.n === 1 ? "clients.vehicleDocsOne" : "clients.vehicleDocsMany", locale)
                      .replace("{n}", String(vehicleDocs.get(v.id)!.n))
                      .replace("{date}", shortDate(vehicleDocs.get(v.id)!.last, locale))}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-sand-500">{t("clients.noVehiclesYet", locale)}</p>
        )}

      </Card>

      <ClientPageLinkCard
        locale={locale}
        clientId={client.id}
        clientName={client.name}
        link={link}
        freshUrl={freshUrl}
        whatsapp={client.whatsapp}
        email={client.email}
      />
      <ClientMessagesCard locale={locale} clientId={client.id} messages={messages} />

      <div>
        <ConfirmDialog
          action={removeClientRecord}
          triggerLabel={t("clients.removeClient", locale)}
          triggerIcon={<TrashIcon />}
          triggerVariant="ghost"
          triggerSize="sm"
          title={t("clients.removeClientTitle", locale)}
          intro={client.name}
          consequences={[t("clients.removeClientConsequence", locale)]}
          footnote={connected ? t("clients.removeClientKeepsLink", locale) : undefined}
          confirmLabel={t("clients.removeClient", locale)}
          cancelLabel={t("common.cancel", locale)}
          closeLabel={t("ui.close", locale)}
        >
          <input type="hidden" name="client_id" value={client.id} />
        </ConfirmDialog>
      </div>
    </PageContainer>
  );
}

/** One quote, invoice or note on a client's page; opens the document and comes back here. */
function ClientDocRow({ d, notes, locale, from, vehicle }: {
  d: DocRow; notes?: DocRow[]; locale: Awaited<ReturnType<typeof requireProfile>>["lang"]; from: string; vehicle?: string;
}) {
  // An invoice shows what is owed on it now, its credit and debit notes counted, the same as
  // its own page and the client's total (invoiceOwedCents).
  const due = d.kind === "invoice" ? invoiceOwedCents(d, notes) : d.total_cents;
  return (
    <li>
      <Link
        href={`/documents/${d.id}?from=${from}`}
        className="focus-ring flex flex-col gap-1 rounded-lg border border-sand-200 px-3 py-2 hover:border-brand-300 hover:bg-brand-tint/40"
      >
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={d.kind === "invoice" ? "brand" : "neutral"}>{t(`doc.kind${KIND_KEY[d.kind]}`, locale)}</Badge>
          <span className="font-mono text-sm font-medium tabular-nums text-sand-700">{shownNumber(d.number, t("doc.unnumberedShort", locale))}</span>
          <DocStatusBadge value={d.status} locale={locale} />
          <span className="ml-auto font-semibold tabular-nums text-sand-900">{rands(due)}</span>
        </span>
        <span className="text-xs text-sand-500">
          {shortDate(d.issue_date, locale)}
          {vehicle ? ` · ${vehicle}` : ""}
          {d.subject ? ` · ${d.subject}` : ""}
          {d.due_date && (d.status === "sent" || d.status === "part_paid")
            ? ` · ${t(d.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)} ${shortDate(d.due_date, locale)}`
            : ""}
        </span>
      </Link>
    </li>
  );
}

/**
 * What the client sent, ready to show: the vehicle and document named, and a ten-minute link
 * to any file. The rows were read through the partner's own login, so every path here is one
 * of theirs before the service role signs it. Opening the page marks them read.
 */
async function clientMessages(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clientId: string,
  rows: MessageRow[],
  vehicles: Vehicle[],
): Promise<ClientMessage[]> {
  if (rows.length === 0) return [];
  const docIds = [...new Set(rows.map((r) => r.document_id).filter((x): x is string => !!x))];
  const paths = rows.map((r) => r.file_path).filter((x): x is string => !!x);
  const [docs, signed] = await Promise.all([
    docIds.length
      ? supabase.from("partner_documents").select("id, number").in("id", docIds)
      : Promise.resolve({ data: [] as { id: string; number: string }[], error: null }),
    paths.length
      ? createServiceClient().storage.from("partner-docs").createSignedUrls(paths, 600)
      : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[], error: null }),
  ]);
  if (docs.error) captureError(docs.error, { where: "contractor-client:message-documents" });
  if (signed.error) captureError(signed.error, { where: "contractor-client:message-files" });
  const docNumber = new Map(((docs.data ?? []) as { id: string; number: string }[]).map((d) => [d.id, d.number]));
  const fileUrl = new Map(((signed.data ?? []) as { path: string | null; signedUrl: string }[])
    .filter((x) => x.path && x.signedUrl).map((x) => [x.path as string, x.signedUrl]));
  const vehicleName = new Map(vehicles.map((v) => [v.id, v.name]));

  if (rows.some((r) => !r.read_at)) {
    const { error } = await supabase
      .from("partner_client_messages")
      .update({ read_at: new Date().toISOString() })
      .eq("client_id", clientId)
      .is("read_at", null);
    if (error) captureError(error, { where: "contractor-client:mark-read" });
  }
  return rows.map((r) => ({
    ...r,
    fileUrl: r.file_path ? fileUrl.get(r.file_path) ?? null : null,
    vehicleName: r.vehicle_id ? vehicleName.get(r.vehicle_id) ?? null : null,
    documentNumber: r.document_id ? docNumber.get(r.document_id) ?? null : null,
  }));
}
