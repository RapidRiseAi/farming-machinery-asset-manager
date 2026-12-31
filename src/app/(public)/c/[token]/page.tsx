import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { brandingFrom, onBrand, DEFAULT_BRAND_PRIMARY } from "@/lib/branding";
import { CLIENT_LINK_TOKEN, CLIENT_MESSAGE_KINDS, CLIENT_UPLOAD_MAX_BYTES, hashClientLinkToken } from "@/lib/client-links";
import { invoiceOwedCents } from "@/lib/partner-docs";
import { rands } from "@/lib/money";
import { dateTime, shortDate, todayLocal } from "@/lib/format";
import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { captureError } from "@/lib/observability";
import { DeviceLanguageSwitcher } from "@/components/ui/device-language-switcher";
import { Field, SelectField } from "@/components/ui/field";
import { SelectReveals } from "@/components/ui/select-reveals";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { JoinPromo } from "@/components/join-promo";
import { sendFromClientPage } from "./actions";
import { PhotoFileInput } from "@/components/ui/photo-file-input";
import { MB } from "@/lib/limits";
import { shiftDay } from "@/lib/days";
import { notesByInvoice } from "@/lib/invoice-notes";
import { ContactButtons } from "@/components/contact-buttons";
import { ReachPartner } from "@/components/documents/reach-partner";
import { keepWords } from "@/components/ui/keep-words";
import { openedByCustomer } from "@/lib/opened-by";

const UPLOAD_SIZE = `${CLIENT_UPLOAD_MAX_BYTES / MB} MB`;

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type ClientLink = { id: string; workshop_id: string; client_id: string; expires_at: string; revoked_at: string | null; last_viewed_at: string | null };
type Vehicle = { id: string; name: string; make: string | null; model: string | null; reg_no: string | null; status: string | null; status_note: string | null; status_updated_at: string | null };
type Doc = {
  id: string; kind: string; status: string; number: string; total_cents: number; amount_paid_cents: number;
  due_date: string | null; issue_date: string; public_token: string; payment_claimed_at: string | null;
};

const SECTION = "overflow-hidden rounded-2xl border border-sand-200 bg-surface";
const SECTION_HEAD = "px-4 pb-3 pt-4 text-lg font-semibold text-ink sm:px-5 sm:pt-5";

const STATUS_TONE: Record<string, BadgeTone> = {
  booked: "info", in_service: "brand", waiting_parts: "warning", ready: "ok", collected: "neutral",
};

/**
 * A client's own page with their partner (20261208170000), from a link the partner sent.
 * No account and no app: the vehicles the partner looks after and where each stands, their
 * open quotes and invoices (each opens the document link), and a form back to the partner.
 *
 * Zero anon database access, as /d and /m: the token is checked by shape, hashed, and
 * resolved by a service-role read on the server. It grants this one client's page only.
 */
export default async function ClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  if (!CLIENT_LINK_TOKEN.test(token)) notFound();
  const sp = await searchParams;
  const locale = await deviceLocale();
  const svc = createServiceClient();

  const { data: linkData, error: linkError } = await svc
    .from("partner_client_links")
    .select("id, workshop_id, client_id, expires_at, revoked_at, last_viewed_at")
    .eq("token_hash", hashClientLinkToken(token))
    .maybeSingle();
  if (linkError) throw linkError;
  const link = linkData as ClientLink | null;
  if (!link) notFound();

  const [{ data: clientData, error: clientError }, { data: shopData, error: shopError }] = await Promise.all([
    svc.from("partner_clients").select("id, name, farm_id, deleted_at").eq("id", link.client_id).maybeSingle(),
    svc.from("workshops").select("*").eq("id", link.workshop_id).maybeSingle(),
  ]);
  if (clientError) throw clientError;
  if (shopError) throw shopError;
  const client = clientData as { id: string; name: string; farm_id: string | null; deleted_at: string | null } | null;
  const brand = brandingFrom(shopData as never);
  const accent = brand.brand_primary || DEFAULT_BRAND_PRIMARY;
  const ink = onBrand(accent);
  const closed = !client || !!client.deleted_at || !!link.revoked_at || new Date(link.expires_at) <= new Date();

  const shop = shopData as { phone?: string | null; whatsapp?: string | null; email?: string | null } | null;
  const Whose = closed ? "p" : "h1";
  const header = (
    <header className="rounded-2xl px-4 py-4 sm:px-5" style={{ background: accent, color: ink }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Whose className="text-lg font-bold">{brand.name}</Whose>
          {client && !closed ? <p className="text-sm opacity-85">{t("clientView.for", locale).replace("{name}", () => client.name)}</p> : null}
        </div>
        <DeviceLanguageSwitcher current={locale} label={t("ui.language", locale)} />
      </div>
    </header>
  );
  const promo = <JoinPromo locale={locale} />;

  if (closed) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 p-4 pb-16">
        {header}
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5" data-client-page="closed">
          <h1 className="text-xl font-semibold text-sand-900">{t("clientView.closedTitle", locale)}</h1>
          <p className="mb-4 mt-1 text-sand-700">{t("clientView.closedBody", locale).replace("{name}", () => brand.name)}</p>
          <ContactButtons phone={shop?.phone} whatsapp={shop?.whatsapp} email={shop?.email} locale={locale} />
        </section>
        {promo}
      </main>
    );
  }

  // When they last opened it, for the partner. Once in ten minutes is plenty.
  if ((!link.last_viewed_at || Date.now() - new Date(link.last_viewed_at).getTime() > 10 * 60 * 1000) && await openedByCustomer(svc, link.workshop_id)) {
    const { error } = await svc.from("partner_client_links").update({ last_viewed_at: new Date().toISOString() }).eq("id", link.id);
    if (error) captureError(error, { where: "client-page:viewed" });
  }

  const yearAgo = shiftDay(todayLocal(), -365);
  let docsQuery = svc
    .from("partner_documents")
    .select("id, kind, status, number, total_cents, amount_paid_cents, due_date, issue_date, public_token, payment_claimed_at")
    .eq("workshop_id", link.workshop_id)
    .in("kind", ["quote", "invoice"])
    .not("status", "in", "(draft,void)")
    .is("deleted_at", null)
    .gte("issue_date", yearAgo)
    .order("issue_date", { ascending: false })
    .limit(30);
  docsQuery = client!.farm_id
    ? docsQuery.or(`partner_client_id.eq.${client!.id},farm_id.eq.${client!.farm_id}`)
    : docsQuery.eq("partner_client_id", client!.id);
  const [{ data: vData, error: vError }, { data: dData, error: dError }] = await Promise.all([
    svc
      .from("partner_client_vehicles")
      .select("id, name, make, model, reg_no, status, status_note, status_updated_at")
      .eq("client_id", client!.id)
      .is("deleted_at", null)
      .order("name"),
    docsQuery,
  ]);
  if (vError) throw vError;
  if (dError) throw dError;
  const vehicles = (vData ?? []) as Vehicle[];
  const docs = (dData ?? []) as Doc[];
  const notes = await notesByInvoice(svc, docs.filter((d) => d.kind === "invoice").map((d) => d.id));
  const owedOn = (d: Doc) => invoiceOwedCents(d as Parameters<typeof invoiceOwedCents>[0], notes.get(d.id));
  const openInvoices = docs.filter((d) => d.kind === "invoice" && owedOn(d) > 0 && d.status !== "cancelled");
  const quotesWaiting = docs.filter((d) => d.kind === "quote" && d.status === "sent");
  const shownDocs = [...quotesWaiting, ...openInvoices];
  const owed = openInvoices.reduce((sum, d) => sum + owedOn(d), 0);

  // == Their vehicles, and where each stands ==
  const fleet = (
    <section className={SECTION}>
      <h2 className={SECTION_HEAD}>{t("clientView.vehiclesTitle", locale)}</h2>
      {vehicles.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5">{t("clientView.noVehicles", locale)}</p>
      ) : (
        <RowList bare className="border-t border-edge-soft">
          {vehicles.map((v) => (
            <li key={v.id} className="px-4 py-3 sm:px-5" data-client-vehicle="">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 break-words font-semibold leading-snug text-ink">{v.name}</span>
                {v.status && STATUS_TONE[v.status] ? <Badge tone={STATUS_TONE[v.status]}>{t(`vehicleStatus.${v.status}`, locale)}</Badge> : null}
              </div>
              {[v.make, v.model, v.reg_no].some(Boolean) ? (
                <p className="mt-0.5 text-sm text-ink-muted">{keepWords([v.make, v.model, v.reg_no].filter(Boolean).join(" · "))}</p>
              ) : null}
              {v.status && v.status_note ? <p className="mt-1 whitespace-pre-line break-words text-sm text-ink">{v.status_note}</p> : null}
              {v.status && v.status_updated_at ? (
                <p className="mt-0.5 text-xs text-ink-muted">{t("clientView.updated", locale).replace("{when}", dateTime(v.status_updated_at, locale))}</p>
              ) : null}
            </li>
          ))}
        </RowList>
      )}
    </section>
  );

  // == Open quotes and invoices, and what they come to ==
  const papers = (
    <section className={SECTION}>
      <h2 className={SECTION_HEAD}>{t("clientView.docsTitle", locale)}</h2>
      {/* With one invoice open its own row says what is owed. */}
      {openInvoices.length > 1 ? (
        <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5">
          {t("clientView.owed", locale)}{" "}
          <span className="block text-2xl font-semibold tabular-nums text-ink">{rands(owed)}</span>
        </p>
      ) : null}
      {shownDocs.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5">{t("clientView.noDocs", locale)}</p>
      ) : (
        <RowList bare className="border-t border-edge-soft">
          {shownDocs.map((d) => {
            // A date in the past is not "due", it is late (9 Dec 2026).
            const late = d.kind === "invoice" && !!d.due_date && d.due_date < todayLocal();
            return (
              <LinkRow
                key={d.id}
                href={`/d/${d.public_token}`}
                title={`${t(d.kind === "quote" ? "clientView.quote" : "clientView.invoice", locale)} ${d.number}`}
                figure={rands(d.kind === "invoice" ? owedOn(d) : d.total_cents)}
                sub={d.kind === "quote" ? (
                  t("clientView.quoteWaiting", locale)
                ) : d.due_date ? (
                  <span className={late ? "font-medium text-status-overdue" : undefined}>
                    {t(late ? "clientView.overdueSince" : "clientView.dueBy", locale).replace("{date}", shortDate(d.due_date, locale))}
                  </span>
                ) : (
                  shortDate(d.issue_date, locale)
                )}
                meta={d.kind === "invoice" && d.payment_claimed_at ? t("clientView.paymentTold", locale) : undefined}
              />
            );
          })}
        </RowList>
      )}
    </section>
  );

  // Only a payment asks for the invoice, and anything else for the vehicle: both at once read as more to fill in.
  const about = {
    ...(openInvoices.length > 0 ? {
      payment: (
        <SelectField id="document_id" name="document_id" label={t("clientView.whichInvoice", locale)} defaultValue="">
          <option value="">{t("clientView.noInvoice", locale)}</option>
          {openInvoices.map((d) => (
            <option key={d.id} value={d.id}>{`${d.number} · ${rands(owedOn(d))}`}</option>
          ))}
        </SelectField>
      ),
    } : {}),
    ...(vehicles.length > 0 ? {
      "message question details file": (
        <SelectField id="vehicle_id" name="vehicle_id" label={t("clientView.aboutVehicle", locale)} defaultValue="">
          <option value="">{t("clientView.noVehicle", locale)}</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </SelectField>
      ),
    } : {}),
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 p-4 pb-16" data-client-page="open">
      {header}

      <Flash tone="success" message={sp.sent ? t("clientView.sentFlash", locale).replace("{name}", () => brand.name) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "closed" ? t("clientView.closedTitle", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "too-many" ? t("clientView.tooMany", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "empty" ? t("clientView.empty", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "file" ? t("clientView.badFile", locale).replace("{size}", UPLOAD_SIZE) : undefined} clearParams={false} />
      <Flash tone="error" message={sp.error === "try-again" ? t("pubDoc.tryAgain", locale) : undefined} clearParams={false} />

      {/* What waits for them comes first: an answer to give or an invoice to pay. With nothing open, their vehicles. */}
      {shownDocs.length > 0 ? <>{papers}{fleet}</> : <>{fleet}{papers}</>}

      {/* == Send the partner something == */}
      <section id="send" className={SECTION}>
        <h2 className={SECTION_HEAD}>{t("clientView.sendTitle", locale).replace("{name}", () => brand.name)}</h2>
        <form action={sendFromClientPage} className="flex flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">
          <input type="hidden" name="token" value={token} />
          <SelectReveals id="kind" name="kind" label={t("clientView.kind", locale)} defaultValue="message" panels={about}>
            {CLIENT_MESSAGE_KINDS.map((k) => (
              <option key={k} value={k}>{t(`clientSends.${k}`, locale)}</option>
            ))}
          </SelectReveals>
          <Field label={t("clientView.message", locale)} htmlFor="body">
            <Textarea id="body" name="body" rows={4} maxLength={4000} />
          </Field>
          <Field label={t("clientView.file", locale)} hint={t("clientView.fileHint", locale).replace("{size}", UPLOAD_SIZE)} htmlFor="file">
            <PhotoFileInput id="file" name="file" maxBytes={CLIENT_UPLOAD_MAX_BYTES} tooBigLabel={t("clientView.badFile", locale).replace("{size}", UPLOAD_SIZE)} preparingLabel={t("clientView.preparingPhoto", locale)} chooseLabel={t("upload.chooseFile", locale)} />
          </Field>
          <Field label={t("clientView.yourName", locale)} htmlFor="sender_name">
            <Input id="sender_name" name="sender_name" maxLength={120} autoComplete="name" />
          </Field>
          <SubmitButton className="w-full sm:w-auto sm:self-start">{t("clientView.send", locale)}</SubmitButton>
        </form>
      </section>

      <footer className="flex flex-col gap-4 pt-2 text-center text-sm text-sand-500">
        <ReachPartner phone={brand.phone} shop={shop} locale={locale} />
        <p>{t("clientView.worksUntil", locale).replace("{date}", shortDate(link.expires_at, locale))}</p>
      </footer>
      {promo}
    </main>
  );
}
