import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { brandingFrom, onBrand, DEFAULT_BRAND_PRIMARY } from "@/lib/branding";
import { CLIENT_LINK_TOKEN, CLIENT_MESSAGE_KINDS, CLIENT_UPLOAD_MAX_BYTES, hashClientLinkToken } from "@/lib/client-links";
import { balanceDueCents } from "@/lib/partner-docs";
import { rands } from "@/lib/money";
import { dateTime, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { APP_NAME } from "@/lib/env";
import { captureError } from "@/lib/observability";
import { DeviceLanguageSwitcher } from "@/components/ui/device-language-switcher";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { Flash } from "@/components/ui/flash";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { sendFromClientPage } from "./actions";
import { ClientFileInput } from "./file-input";
import { MB } from "@/lib/limits";

const UPLOAD_SIZE = `${CLIENT_UPLOAD_MAX_BYTES / MB} MB`;

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type LinkRow = { id: string; workshop_id: string; client_id: string; expires_at: string; revoked_at: string | null; last_viewed_at: string | null };
type Vehicle = { id: string; name: string; make: string | null; model: string | null; reg_no: string | null; status: string | null; status_note: string | null; status_updated_at: string | null };
type Doc = {
  id: string; kind: string; status: string; number: string; total_cents: number; amount_paid_cents: number;
  due_date: string | null; issue_date: string; public_token: string; payment_claimed_at: string | null;
};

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
  const link = linkData as LinkRow | null;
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

  const header = (
    <header className="rounded-xl px-5 py-4" style={{ background: accent, color: ink }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-bold">{brand.name}</p>
          {client && !closed ? <p className="text-sm opacity-85">{t("clientView.for", locale).replace("{name}", () => client.name)}</p> : null}
        </div>
        <DeviceLanguageSwitcher current={locale} label={t("ui.language", locale)} />
      </div>
    </header>
  );
  const promo = <JoinFooter locale={locale} />;

  if (closed) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 p-4 pb-16">
        {header}
        <section className="rounded-xl border border-sand-200 bg-surface p-5" data-client-page="closed">
          <h1 className="text-xl font-semibold text-sand-900">{t("clientView.closedTitle", locale)}</h1>
          <p className="mt-1 text-sand-700">{t("clientView.closedBody", locale).replace("{name}", () => brand.name)}</p>
          {brand.phone ? <p className="mt-2 text-sand-700">{brand.phone}</p> : null}
        </section>
        {promo}
      </main>
    );
  }

  // When they last opened it, for the partner. Once in ten minutes is plenty.
  if (!link.last_viewed_at || Date.now() - new Date(link.last_viewed_at).getTime() > 10 * 60 * 1000) {
    const { error } = await svc.from("partner_client_links").update({ last_viewed_at: new Date().toISOString() }).eq("id", link.id);
    if (error) captureError(error, { where: "client-page:viewed" });
  }

  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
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
  const openInvoices = docs.filter((d) => d.kind === "invoice" && balanceDueCents(d) > 0 && d.status !== "cancelled" && d.status !== "written_off");
  const quotesWaiting = docs.filter((d) => d.kind === "quote" && d.status === "sent");
  const shownDocs = [...quotesWaiting, ...openInvoices];
  const owed = openInvoices.reduce((sum, d) => sum + balanceDueCents(d), 0);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 p-4 pb-16" data-client-page="open">
      {header}

      <Flash tone="success" message={sp.sent ? t("clientView.sentFlash", locale).replace("{name}", () => brand.name) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "closed" ? t("clientView.closedTitle", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "too-many" ? t("clientView.tooMany", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "empty" ? t("clientView.empty", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "file" ? t("clientView.badFile", locale).replace("{size}", UPLOAD_SIZE) : undefined} clearParams={false} />
      <Flash tone="error" message={sp.error === "try-again" ? t("pubDoc.tryAgain", locale) : undefined} clearParams={false} />

      {/* == Their vehicles, and where each stands == */}
      <section className="rounded-xl border border-sand-200 bg-surface p-5">
        <h1 className="text-xl font-semibold text-sand-900">{t("clientView.vehiclesTitle", locale)}</h1>
        {vehicles.length === 0 ? (
          <p className="mt-1 text-sm text-sand-500">{t("clientView.noVehicles", locale)}</p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {vehicles.map((v) => (
              <li key={v.id} className="flex flex-col gap-1 rounded-lg border border-sand-200 px-3 py-2" data-client-vehicle="">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-sand-900">{v.name}</span>
                  {v.status && STATUS_TONE[v.status] ? <Badge tone={STATUS_TONE[v.status]}>{t(`vehicleStatus.${v.status}`, locale)}</Badge> : null}
                </div>
                {[v.make, v.model, v.reg_no].some(Boolean) ? (
                  <p className="text-sm text-sand-600">{[v.make, v.model, v.reg_no].filter(Boolean).join(" · ")}</p>
                ) : null}
                {v.status && v.status_note ? <p className="text-sm text-sand-700">{v.status_note}</p> : null}
                {v.status && v.status_updated_at ? (
                  <p className="text-xs text-sand-500">{t("clientView.updated", locale).replace("{when}", dateTime(v.status_updated_at, locale))}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* == Open quotes and invoices == */}
      <section className="rounded-xl border border-sand-200 bg-surface p-5">
        <h2 className="text-lg font-semibold text-sand-900">{t("clientView.docsTitle", locale)}</h2>
        {owed > 0 ? (
          <p className="mt-1 text-sand-700">
            {t("clientView.owed", locale)} <span className="font-semibold tabular-nums text-sand-900">{rands(owed)}</span>
          </p>
        ) : null}
        {shownDocs.length === 0 ? (
          <p className="mt-1 text-sm text-sand-500">{t("clientView.noDocs", locale)}</p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {shownDocs.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/d/${d.public_token}`}
                  className="focus-ring flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sand-200 px-3 py-2 hover:bg-sand-50"
                >
                  <span className="min-w-0">
                    <span className="font-medium text-sand-900">
                      {t(d.kind === "quote" ? "clientView.quote" : "clientView.invoice", locale)} {d.number}
                    </span>
                    <span className="block text-sm text-sand-600">
                      {d.kind === "quote"
                        ? t("clientView.quoteWaiting", locale)
                        : d.due_date
                          ? t("clientView.dueBy", locale).replace("{date}", shortDate(d.due_date, locale))
                          : shortDate(d.issue_date, locale)}
                      {d.kind === "invoice" && d.payment_claimed_at ? ` · ${t("clientView.paymentTold", locale)}` : ""}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums text-sand-900">
                    {rands(d.kind === "invoice" ? balanceDueCents(d) : d.total_cents)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* == Send the partner something == */}
      <section id="send" className="rounded-xl border border-sand-200 bg-surface p-5">
        <h2 className="text-lg font-semibold text-sand-900">{t("clientView.sendTitle", locale).replace("{name}", () => brand.name)}</h2>
        <p className="mt-1 text-sm text-sand-600">{t("clientView.sendHint", locale)}</p>
        <form action={sendFromClientPage} className="mt-4 flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <Field label={t("clientView.kind", locale)} htmlFor="kind">
            <Select id="kind" name="kind" defaultValue="message">
              {CLIENT_MESSAGE_KINDS.map((k) => (
                <option key={k} value={k}>{t(`clientMessageKind.${k}`, locale)}</option>
              ))}
            </Select>
          </Field>
          {vehicles.length > 0 ? (
            <Field label={t("clientView.aboutVehicle", locale)} htmlFor="vehicle_id">
              <Select id="vehicle_id" name="vehicle_id" defaultValue="">
                <option value="">{t("clientView.noVehicle", locale)}</option>
                {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </Field>
          ) : null}
          {openInvoices.length > 0 ? (
            <Field label={t("clientView.aboutInvoice", locale)} hint={t("clientView.aboutInvoiceHint", locale)} htmlFor="document_id">
              <Select id="document_id" name="document_id" defaultValue="">
                <option value="">{t("clientView.noInvoice", locale)}</option>
                {openInvoices.map((d) => (
                  <option key={d.id} value={d.id}>{`${d.number} · ${rands(balanceDueCents(d))}`}</option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t("clientView.message", locale)} htmlFor="body">
            <Textarea id="body" name="body" rows={4} maxLength={4000} />
          </Field>
          <Field label={t("clientView.file", locale)} hint={t("clientView.fileHint", locale).replace("{size}", UPLOAD_SIZE)} htmlFor="file">
            <ClientFileInput id="file" name="file" maxBytes={CLIENT_UPLOAD_MAX_BYTES} tooBigLabel={t("clientView.badFile", locale).replace("{size}", UPLOAD_SIZE)} preparingLabel={t("clientView.preparingPhoto", locale)} />
          </Field>
          <Field label={t("clientView.yourName", locale)} htmlFor="sender_name">
            <Input id="sender_name" name="sender_name" maxLength={120} autoComplete="name" />
          </Field>
          <SubmitButton className="self-start">{t("clientView.send", locale)}</SubmitButton>
        </form>
      </section>

      <footer className="pt-2 text-center text-sm text-sand-500">
        {brand.phone ? <p>{t("pubDoc.questions", locale)} {brand.phone}</p> : null}
        <p className="mt-1">{t("clientView.worksUntil", locale).replace("{date}", shortDate(link.expires_at, locale))}</p>
      </footer>
      {promo}
    </main>
  );
}

/**
 * Every temporary way in shows what FLEETWISE is (founder, 8 Dec 2026). Quiet, at the foot of
 * the page, under everything the client came for.
 */
function JoinFooter({ locale }: { locale: Parameters<typeof t>[1] }) {
  return (
    <aside className="rounded-xl border border-sand-200 bg-sand-50 p-4 text-sm text-sand-700" data-join-promo="">
      <p className="font-semibold text-sand-900">{t("clientView.joinTitle", locale).replaceAll("{app}", () => APP_NAME)}</p>
      <p className="mt-1">{t("clientView.joinBody", locale).replaceAll("{app}", () => APP_NAME)}</p>
      <Link href="/signup" className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-3`}>
        {t("clientView.joinCta", locale)}
      </Link>
    </aside>
  );
}
