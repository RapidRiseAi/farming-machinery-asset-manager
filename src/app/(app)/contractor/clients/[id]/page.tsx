import { errorMessage } from "@/lib/errors";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { notFound, redirect } from "next/navigation";
import { requireProfile, homePathFor, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { shortDate, num } from "@/lib/format";
import { rands } from "@/lib/money";
import { mailtoHref, waChatHref } from "@/lib/contact";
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
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { TrashIcon, PlusIcon, ChatIcon, MailIcon } from "@/components/ui/icons";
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
import { amountBox } from "@/lib/typed-number";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { RowHead } from "@/components/ui/row-head";
import { ContactButtons } from "@/components/contact-buttons";
import { GoToLinks } from "@/components/ui/action-bar";
import { InfoTip } from "@/components/ui/info-tip";
import { EmailText } from "@/components/ui/email-text";
import { cn } from "@/components/ui/cn";
import { referralLink } from "@/lib/referrals";
import { siteUrl } from "@/lib/public-url";
import { keepWords } from "@/components/ui/keep-words";
import { SeenMark } from "@/components/seen-mark";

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
  const messages = await clientMessages(supabase, (msgData ?? []) as MessageRow[], (vData ?? []) as Vehicle[]);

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
  const waitingMessages = messages.some((m) => !m.handled_at);
  // The invitation carries this workshop's own link, so whoever joins through it is known to have come from them.
  let invite = "";
  if (!connected && client.link_status === "requested") {
    const { data: code, error } = await supabase.rpc("my_referral_link", { p_farm: null });
    if (error) captureError(error, { where: "contractor-client:invite-link" });
    invite = t("clients.inviteMessage", locale).replace("{url}", typeof code === "string" ? referralLink(siteUrl(), code) : `${siteUrl()}/signup`);
  }
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const clientId = <input type="hidden" name="client_id" value={client.id} />;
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
          ) : client.link_status === "declined" ? (
            <Badge tone="warning">{t("clients.declined", locale)}</Badge>
          ) : null
        }
        meta={client.trading_name && client.trading_name !== client.name ? client.trading_name : undefined}
        menu={
          <ActionMenu title={client.name} label={t("common.actions", locale)} closeLabel={closeLabel}>
            <ConfirmDialog
              action={removeClientRecord} triggerLabel={t("clients.removeClient", locale)} triggerIcon={<TrashIcon />} triggerLook="menuItem"
              title={t("clients.removeClientTitle", locale)} intro={client.name}
              consequences={[t("clients.removeClientConsequence", locale)]}
              footnote={connected ? t("clients.removeClientKeepsLink", locale) : undefined}
              confirmLabel={t("clients.removeClient", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
            >
              {clientId}
            </ConfirmDialog>
          </ActionMenu>
        }
      />

      <ContactButtons phone={client.phone} whatsapp={client.whatsapp} email={client.email} locale={locale} />
      {messages.some((m) => !m.read_at) ? <SeenMark what="client-messages" id={client.id} /> : null}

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

      <GoToLinks
        label={t("goTo.label", locale)}
        links={[
          { href: `/statements?party=${client.farm_id ? `farm:${client.farm_id}` : `client:${client.id}`}`, label: t("clients.statement", locale) },
          ...(connected ? [{ href: "/machines", label: t("clients.seeFleet", locale) }] : []),
        ]}
      />

      {/* What they sent and nobody has answered comes before everything we know about them. */}
      {waitingMessages ? <ClientMessagesCard data-span="half" locale={locale} clientId={client.id} messages={messages} /> : null}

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
        {/* Against the limit filed for them (0500): said whenever there is one, not only when it is passed. "You have used
            40% of it" is the useful state, and a line that appears only in trouble teaches people nobody is watching. */}
        {exposure?.has_limit ? (
          <p className={cn("mt-3 text-sm", exposure.over_cents > 0 ? "font-medium text-status-overdue" : "text-ink-muted")}>
            {exposure.over_cents > 0
              ? t("credit.over", locale).replace("{amount}", rands(exposure.over_cents))
              : `${t("credit.limit", locale)}: ${rands(exposure.limit_cents)}${exposure.pct_used != null ? `, ${t("credit.pctUsed", locale).replace("{pct}", num(exposure.pct_used, 0))}` : ""}`}{" "}
            <InfoTip>{t("credit.advisory", locale)}</InfoTip>
          </p>
        ) : null}
        {docs.length === 0 ? (
          <p className="mt-3 text-sm text-sand-500">{t("clients.noDocsYet", locale)}</p>
        ) : (
          <div className="mt-4">
            <RowList bleed>
              {docs.slice(0, SHOW_FIRST).map((d) => <ClientDocRow key={d.id} d={d} notes={notesFor.get(d.id)} locale={locale} from={fromHere} vehicle={d.partner_client_vehicle_id ? vehicleName.get(d.partner_client_vehicle_id) : undefined} />)}
            </RowList>
            {docs.length > SHOW_FIRST ? (
              <Disclosure variant="inline" summary={t("clients.olderDocs", locale).replace("{n}", String(docs.length - SHOW_FIRST))}>
                <RowList bleed>
                  {docs.slice(SHOW_FIRST).map((d) => <ClientDocRow key={d.id} d={d} notes={notesFor.get(d.id)} locale={locale} from={fromHere} vehicle={d.partner_client_vehicle_id ? vehicleName.get(d.partner_client_vehicle_id) : undefined} />)}
                </RowList>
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
            <RowList bleed>
              {jobs.slice(0, SHOW_FIRST * 2).map((j) => (
                <LinkRow
                  key={j.id}
                  href={`/work/${j.id}?from=${fromHere}`}
                  title={j.title || workKindLabel(j.kind, locale)}
                  badges={<WorkStatus value={j.status} locale={locale} />}
                  meta={[j.title ? workKindLabel(j.kind, locale) : null, shortDate(j.created_at, locale)].filter(Boolean).join(" · ")}
                />
              ))}
            </RowList>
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
                {clientId}
                <DialogFields>
                  <TextField name="name" label={t("clients.name", locale)} defaultValue={client.name} required />
                  <TextField name="contact_name" label={t("clients.contactName", locale)} defaultValue={client.contact_name ?? ""} />
                  <TextField name="phone" type="tel" label={t("clients.phone", locale)} defaultValue={client.phone ?? ""} />
                  <TextField name="whatsapp" type="tel" label={t("clients.whatsapp", locale)} defaultValue={client.whatsapp ?? ""} />
                  <TextField name="email" type="email" label={t("clients.email", locale)} defaultValue={client.email ?? ""} fieldClassName="sm:col-span-2" />
                  {/* Billing identity (0410). Held on the client so it is not retyped, and so it
                      is right on the invoice, where a missing VAT number costs them the claim. */}
                  <DialogSection title={t("clients.billing", locale)}>
                    <TextField
                      name="trading_name" label={t("clients.tradingName", locale)} hint={t("clients.billingHint", locale)}
                      defaultValue={client.trading_name ?? ""} fieldClassName="sm:col-span-2"
                    />
                    <TextField
                      name="vat_number" label={t("clients.vatNo", locale)} hint={t("clients.vatNoHint", locale)} defaultValue={client.vat_number ?? ""}
                    />
                    <TextField name="reg_number" label={t("clients.regNo", locale)} defaultValue={client.reg_number ?? ""} />
                    <TextField
                      name="payment_terms_days" type="number" min={0} max={365} label={t("clients.terms", locale)} hint={t("clients.termsHint", locale)}
                      defaultValue={client.payment_terms_days != null ? String(client.payment_terms_days) : ""}
                    />
                    <TextField
                      name="credit_limit" inputMode="decimal" label={t("clients.creditLimit", locale)} hint={t("clients.creditLimitHint", locale)}
                      defaultValue={amountBox(client.credit_limit_cents)}
                    />
                  </DialogSection>
                  <DialogSection title={t("clients.addressNotes", locale)}>
                    <TextareaField name="address" rows={2} label={t("clients.address", locale)} defaultValue={client.address ?? ""} fieldClassName="sm:col-span-2" />
                    <TextareaField name="notes" rows={3} label={t("clients.notes", locale)} defaultValue={client.notes ?? ""} fieldClassName="sm:col-span-2" />
                  </DialogSection>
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
          {client.email ? <Fact wide label={t("clients.email", locale)} value={<EmailText value={client.email} />} /> : null}
          {client.address ? <Fact wide label={t("clients.address", locale)} value={<span className="whitespace-pre-line">{client.address}</span>} /> : null}
          <Fact label={t("clients.vatNo", locale)} value={client.vat_number ?? t("settings.notSet", locale)} muted={!client.vat_number} />
          <Fact
            label={t("clients.terms", locale)}
            value={client.payment_terms_days != null ? num(client.payment_terms_days, 0) : t("settings.notSet", locale)}
            muted={client.payment_terms_days == null}
          />
          {client.reg_number ? <Fact label={t("clients.regNo", locale)} value={client.reg_number} /> : null}
          {client.notes ? <Fact wide label={t("clients.notes", locale)} value={<span className="whitespace-pre-line">{client.notes}</span>} /> : null}
        </FactList>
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
                  <TextField name="reg_no" label={t("machines.regNo", locale)} />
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
          <CardTitle>
            <span className="inline-flex items-center gap-1.5">
              {t("clients.vehiclesTitle", locale)}
              <InfoTip>{t(connected ? "clients.vehiclesConnectedHint" : "clients.vehiclesHint", locale)}</InfoTip>
            </span>
          </CardTitle>
        </CardHeader>
        {connected && toCopy > 0 && !client.synced_at ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-tint/60 px-3.5 py-3">
            <p className="min-w-0 flex-1 basis-56 text-sm text-ink">{t("clients.syncBody", locale).replace("{n}", String(toCopy))}</p>
            <ConfirmDialog
              action={syncClientVehicles} triggerLabel={t("clients.syncAction", locale)} triggerVariant="primary" triggerSize="sm" tone="brand"
              title={t("clients.syncConfirmTitle", locale)}
              intro={t("clients.syncConfirmBody", locale).replace("{n}", String(toCopy)).replace("{farm}", () => farm?.name ?? "")}
              consequences={[t("clients.syncConsequence", locale)]}
              confirmLabel={t("clients.syncAction", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
            >
              {clientId}
            </ConfirmDialog>
          </div>
        ) : connected && client.synced_at ? (
          <p className="mb-3 text-sm text-ink-muted">{t("clients.syncedAlready", locale)} {shortDate(client.synced_at, locale)}</p>
        ) : null}

        {vehicles.length > 0 ? (
          <ul className="flex flex-col divide-y divide-edge-soft">
            {vehicles.map((v) => {
              const docsOn = vehicleDocs.get(v.id);
              return (
              <li key={v.id} className="py-3.5 first:pt-1 last:pb-0">
                <RowHead
                  badges={
                    <>
                      <VehicleStatusBadge status={v.status} locale={locale} />
                      {v.machine_id ? <Badge tone="neutral">{t("clients.inFleet", locale)}</Badge> : null}
                    </>
                  }
                  menu={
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
                  }
                >
                  <p className="font-semibold text-ink">{v.name}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">{keepWords([v.make, v.model, v.year ? String(v.year) : null, v.reg_no].filter(Boolean).join(" · "))}</p>
                </RowHead>
                {v.status_note ? <p className="mt-2 text-sm text-ink">{v.status_note}</p> : null}
                {docsOn ? (
                  <p className="mt-1.5 text-xs text-ink-muted">
                    {t(docsOn.n === 1 ? "clients.vehicleDocsOne" : "clients.vehicleDocsMany", locale)
                      .replace("{n}", String(docsOn.n))
                      .replace("{date}", shortDate(docsOn.last, locale))}
                  </p>
                ) : null}
              </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">{t("clients.noVehiclesYet", locale)}</p>
        )}
      </Card>

      <ClientPageLinkCard
        data-span="half" locale={locale} clientId={client.id} clientName={client.name} link={link} freshUrl={freshUrl}
        phone={client.phone} whatsapp={client.whatsapp} email={client.email}
      />
      {waitingMessages || messages.length === 0 ? null : <ClientMessagesCard data-span="half" locale={locale} clientId={client.id} messages={messages} />}

      {connected ? null : (
        <Card>
          <CardHeader><CardTitle>{t("clients.togetherTitle", locale)}</CardTitle></CardHeader>
          {client.link_status === "requested" ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink-muted">
                {t("clients.askedBody", locale)}
                {client.requested_at ? ` ${t("clients.askedOn", locale)} ${shortDate(client.requested_at, locale)}.` : ""}
              </p>
              {client.whatsapp || client.phone || client.email ? <p className="text-sm text-ink-muted">{t("clients.askedShare", locale)}</p> : null}
              <div className="flex flex-wrap gap-2">
                {waChatHref(client.whatsapp, client.phone, invite) ? (
                  <a href={waChatHref(client.whatsapp, client.phone, invite)!} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                    <ChatIcon className="text-base" /> {t("clients.shareWhatsapp", locale)}
                  </a>
                ) : null}
                {client.email ? (
                  <a href={mailtoHref(client.email, t("clients.inviteSubject", locale), invite) ?? "#"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                    <MailIcon className="text-base" /> {t("clients.shareEmail", locale)}
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink-muted">{t("clients.notConnectedBody", locale)}{client.email ? "" : ` ${t("clients.needEmail", locale)}`}</p>
              {client.email ? (
                <form action={requestClientLink}>
                  {clientId}
                  <SubmitButton size="sm" variant="secondary">{t("clients.askToConnect", locale)}</SubmitButton>
                </form>
              ) : null}
            </div>
          )}
        </Card>
      )}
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
    <LinkRow
      href={`/documents/${d.id}?from=${from}`}
      title={shownNumber(d.number, t("doc.unnumberedShort", locale))}
      figure={rands(due)}
      figureNote={t(`doc.kind${KIND_KEY[d.kind]}`, locale)}
      sub={d.subject ?? vehicle}
      badges={<DocStatusBadge value={d.status} locale={locale} />}
      meta={[
        shortDate(d.issue_date, locale),
        d.subject ? vehicle : null,
        d.due_date && (d.status === "sent" || d.status === "part_paid") ? `${t(d.kind === "quote" ? "doc.validUntil" : "doc.dueBy", locale)} ${shortDate(d.due_date, locale)}` : null,
      ].filter(Boolean).join(" · ")}
    />
  );
}

/**
 * What the client sent, ready to show: the vehicle and document named, and a ten-minute link
 * to any file. The rows were read through the partner's own login, so every path here is one
 * of theirs before the service role signs it. Marking them read is SeenMark's, on the page.
 */
async function clientMessages(
  supabase: Awaited<ReturnType<typeof createClient>>,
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

  return rows.map((r) => ({
    ...r,
    fileUrl: r.file_path ? fileUrl.get(r.file_path) ?? null : null,
    vehicleName: r.vehicle_id ? vehicleName.get(r.vehicle_id) ?? null : null,
    documentNumber: r.document_id ? docNumber.get(r.document_id) ?? null : null,
  }));
}
