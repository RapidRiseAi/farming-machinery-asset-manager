import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { loadDocument } from "@/lib/document-load";
import { brandingFrom, brandingOf, onBrand, DEFAULT_BRAND_PRIMARY } from "@/lib/branding";
import { resolveLayout, documentTitle } from "@/lib/doc-layout";
import { rands, lessRands } from "@/lib/money";
import { vatPercent, shortDate, todayLocal, localDay } from "@/lib/format";
import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { DeviceLanguageSwitcher } from "@/components/ui/device-language-switcher";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { CheckIcon, DownloadIcon } from "@/components/ui/icons";
import { acceptFromLink, declineFromLink, notifyPaidFromLink } from "./actions";
import { buildCheckout } from "@/lib/payments";
import { publicDocumentUrl, siteUrl } from "@/lib/public-url";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { LeavingForm } from "@/components/ui/leaving-form";
import { JoinPromo } from "@/components/join-promo";
import { noteTotals } from "@/lib/partner-docs";
import { qtyText } from "@/lib/num";
import { keepWords } from "@/components/ui/keep-words";
import { BankDetails } from "@/components/documents/bank-details";
import { Sum, SumRow } from "@/components/ui/sum";
import { fill } from "@/lib/fill";
import { ContactButtons } from "@/components/contact-buttons";
import { Disclosure } from "@/components/ui/disclosure";
import { ReachPartner } from "@/components/documents/reach-partner";
import { openedByCustomer } from "@/lib/opened-by";

export const dynamic = "force-dynamic";

/**
 * The document as the customer sees it, from a link in an email, no account, no app.
 *
 * Zero anon database access, exactly like the public QR page: the token is resolved by a
 * SERVICE-role read on the server, and the browser never speaks to Postgres. The token is
 * the only credential and it grants exactly this one document.
 *
 * The page leads with the decision, because that is why they opened the link. Everything
 * else, the items, the totals, how to pay, is underneath it, and the PDF is one tap away
 * for the person who wants to file it.
 */
export default async function PublicDocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const locale = await deviceLocale();

  const svc = createServiceClient();
  const loaded = await loadDocument(svc, { token });
  if (!loaded) notFound();

  const { doc, lines, machine, corrects } = loaded;
  // A draft was never sent; a link to one should not resolve, even with the right token.
  if (doc.status === "draft") notFound();

  // Record that they looked. A partner asking "have they even seen it?" is asking about
  // this timestamp, and it is the cheapest possible answer.
  if (!doc.viewed_at && await openedByCustomer(svc, doc.workshop_id)) {
    await svc.from("partner_documents").update({ viewed_at: new Date().toISOString() }).eq("id", doc.id);
  }

  const brand = brandingOf(doc.issuer_snapshot as never, brandingFrom(loaded.workshop as never));
  const accent = brand.brand_primary || DEFAULT_BRAND_PRIMARY;
  const ink = onBrand(accent);

  // The layout the partner chose, resolved from the letterhead FROZEN onto the document at
  // send time, the same source `brandingOf` above reads, so this page cannot restate an
  // old document in a new style.
  //
  // This page used to call `documentLabel(kind)` and hardcode the accent band, which meant
  // the one surface the PAYING CUSTOMER reads was the only one ignoring the partner's own
  // wording, their chosen template, and, the part that actually matters, the fact that a
  // VAT-registered partner's invoice must be headed "Tax invoice" (VAT Act s20(4)). The
  // signed-in page and the PDF have both honoured it since 0434; only this one did not.
  const layout = resolveLayout(brand.doc_layout);
  const label = documentTitle(doc.kind, layout, locale, brand.vatRegistered);
  const isQuote = doc.kind === "quote";
  const isInvoice = doc.kind === "invoice";
  const isCredit = doc.kind === "credit_note";
  const isDebit = doc.kind === "debit_note";
  const charging = doc.vat_rate_bps > 0;
  // Payments, credit notes and debit notes all counted: what the page asks for is what the card payment takes.
  const owed = loaded.owedCents;
  const { creditedCents, debitedCents } = noteTotals(loaded.notes);
  const ranOut = isQuote && doc.due_date != null && doc.due_date < todayLocal();
  const settled = isInvoice && owed <= 0;

  // A "pay now" form, when the partner has a provider configured. Built server-side
  // because the signature must never be computed in the browser: the merchant key would
  // have to go with it.
  const checkout = doc.kind === "invoice" && owed > 0
    ? buildCheckout({
        paymentId: doc.id,
        amountCents: owed,
        itemName: `${brand.name} ${doc.number}`,
        buyerEmail: doc.bill_to_email,
        returnUrl: publicDocumentUrl(token) + "?paid=1",
        cancelUrl: publicDocumentUrl(token),
        notifyUrl: `${siteUrl()}/api/payments/notify`,
      })
    : null;
  const open = isQuote && doc.status === "sent";
  const voided = doc.status === "void";
  // The date they must act by: on a quote not answered yet, or money not paid yet.
  const byDate = doc.due_date && !isCredit && !voided && !settled && !["accepted", "declined"].includes(doc.status) ? shortDate(doc.due_date, locale) : null;
  const shop = loaded.workshop as { phone?: string | null; whatsapp?: string | null; email?: string | null } | null;

  const tellThem = (
    <form action={notifyPaidFromLink} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <Field label={t("pubDoc.paidRef", locale)} hint={t("pubDoc.paidRefHint", locale)} htmlFor="reference">
        <Input id="reference" name="reference" />
      </Field>
      <SubmitButton variant="secondary" className="w-full sm:w-auto sm:self-start">{t("pubDoc.tellThem", locale)}</SubmitButton>
    </form>
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 p-4 pb-16">
      {/* The partner's letterhead, the customer is doing business with them, not with us. */}
      <header
        className={
          layout.accent_style === "band"
            ? "rounded-2xl px-4 py-4 sm:px-5"
            : layout.accent_style === "line"
              ? "rounded-2xl border border-sand-200 border-t-4 bg-surface px-4 py-4 sm:px-5"
              : "rounded-2xl border border-sand-200 bg-surface px-4 py-4 sm:px-5"
        }
        style={
          layout.accent_style === "band"
            ? { background: accent, color: ink }
            : layout.accent_style === "line"
              ? { borderTopColor: accent }
              : undefined
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={`text-lg font-bold ${layout.accent_style === "band" ? "" : "text-sand-900"}`}>{brand.name}</p>
            {layout.show_vat_number && brand.vat_number ? (
              <p className={`text-sm ${layout.accent_style === "band" ? "opacity-85" : "text-sand-600"}`}>
                {t("pubDoc.vatNo", locale)} {brand.vat_number}
              </p>
            ) : null}
          </div>
          <DeviceLanguageSwitcher current={locale} label={t("ui.language", locale)} />
        </div>
      </header>

      {/* A customer's public link adds no client component, so no Flash here mounts the
          URL tidy-up: clearParams={false} on every one, new ones included. */}
      <Flash tone="success" message={sp.accepted ? t("pubDoc.acceptedFlash", locale) : undefined} clearParams={false} />
      <Flash tone="info" message={sp.declined ? t("pubDoc.declinedFlash", locale) : undefined} clearParams={false} />
      <Flash tone="success" message={sp.told ? t("pubDoc.toldFlash", locale) : undefined} clearParams={false} />
      {/* PayFast sends the customer back here. The notification that actually records the
          money arrives separately and may land a moment later, so this thanks them
          without claiming the balance has already moved. */}
      <Flash tone="success" message={sp.paid ? t("pubDoc.paidFlash", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "closed" ? t("pubDoc.closedFlash", locale) : undefined} clearParams={false} />
      <Flash tone="warning" message={sp.error === "name" ? t("pubDoc.nameFlash", locale) : undefined} clearParams={false} />
      <Flash tone="error" message={sp.error === "try-again" ? t("pubDoc.tryAgain", locale) : undefined} clearParams={false} />

      <Flash
        tone="warning"
        message={
          voided
            ? `${t("pubDoc.voided", locale).replace("{label}", label.toLowerCase())}${doc.void_reason ? ` ${doc.void_reason}` : ""}`
            : undefined
        }
        clearParams={false}
      />

      <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {label} {doc.number}
        </h1>
        <p className="mt-1 text-sand-700">{t("pubDoc.for", locale)} <span className="font-medium text-ink">{doc.bill_to_name}</span></p>
        {machine ? (
          <p className="text-sm text-sand-500">
            {machine.name}
            {machine.reg_no ? ` · ${machine.reg_no}` : ""}
          </p>
        ) : null}
        {doc.subject ? <p className="mt-2 text-sand-700">{doc.subject}</p> : null}

        {/* What it comes to, and by when under it, always: beside the amount it landed on one line or the next by how
            long the amount was. */}
        <div className="mt-4 border-t border-sand-100 pt-4">
            <p className="text-sm text-sand-500">
              {isCredit ? t("pubDoc.totalCredited", locale) : isDebit ? t("pubDoc.extraDue", locale) : isInvoice && !settled && owed !== doc.total_cents ? t("pubDoc.stillOwing", locale) : t("pubDoc.total", locale)}
            </p>
            <p className="text-3xl font-bold tabular-nums text-sand-900">
              {rands(isInvoice && !settled ? owed : doc.total_cents)}
            </p>
          {byDate ? (
            (isInvoice || ranOut) && doc.due_date! < todayLocal() ? (
              <p className={`mt-1 text-sm font-medium ${isInvoice ? "text-status-overdue" : "text-status-due"}`}>
                {fill(t(isInvoice ? "pubDoc.wasDue" : "pubDoc.wasValid", locale), { date: byDate })}
              </p>
            ) : (
              <p className="mt-1 text-sm text-sand-600">
                {isQuote ? t("pubDoc.validUntil", locale) : t("pubDoc.dueBy", locale)}{" "}
                <span className="font-medium text-sand-900">{byDate}</span>
              </p>
            )
          ) : null}
        </div>
        {/* Opened again later: what was answered, or that nothing is left to pay. */}
        {isQuote && doc.status === "accepted" && doc.accepted_at ? (
          <p className="mt-3 text-sm font-medium text-status-ok">{t("pubDoc.acceptedOn", locale).replace("{date}", shortDate(doc.accepted_at, locale))}</p>
        ) : null}
        {isQuote && doc.status === "declined" ? <p className="mt-3 text-sm font-medium text-sand-700">{t("pubDoc.wasDeclined", locale)}</p> : null}
        {settled && !voided ? <p className="mt-3 text-sm font-medium text-status-ok">{t(doc.amount_paid_cents > 0 ? "pubDoc.nothingOwed" : "pubDoc.nothingToPay", locale)}</p> : null}
      </section>

      {/* Ran out before they answered: only the partner can give it a new date, so what to do is reach them. */}
      {isQuote && doc.status === "expired" ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("pubDoc.ranOutTitle", locale)}</h2>
          <p className="mb-4 mt-1 text-sm text-sand-600">{fill(t("pubDoc.ranOutBody", locale), { name: brand.name })}</p>
          <ContactButtons phone={shop?.phone} whatsapp={shop?.whatsapp} email={shop?.email} subject={`${label} ${doc.number}`} prefill={`${label} ${doc.number}`} locale={locale} />
        </section>
      ) : null}

      {/* The decision, first, it is why they opened the link. */}
      {open && !voided ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("pubDoc.decide", locale)}</h2>
          <p className="mt-1 text-sm text-sand-600">{t("pubDoc.decideHint", locale)}</p>
          {ranOut && doc.due_date ? (
            <p className="mt-1 text-sm font-medium text-status-due">{t("doc.acceptLate", locale).replace("{date}", shortDate(doc.due_date, locale))}</p>
          ) : null}

          <form action={acceptFromLink} className="mt-4 flex flex-col gap-3">
            <input type="hidden" name="token" value={token} />
            <Field label={t("pubDoc.yourName", locale)} hint={t("pubDoc.yourNameHint", locale)} htmlFor="accepted_by" required>
              <Input id="accepted_by" name="accepted_by" required minLength={2} autoComplete="name" />
            </Field>
            <SubmitButton className="w-full sm:w-auto sm:self-start">
              <CheckIcon className="text-lg" /> {t("pubDoc.accept", locale)}
            </SubmitButton>
          </form>

          <Disclosure variant="inline" summary={t("pubDoc.ratherNot", locale)} className="mt-4">
            <form action={declineFromLink} className="flex flex-col gap-3">
              <input type="hidden" name="token" value={token} />
              <Field label={t("pubDoc.declineReason", locale)} htmlFor="reason">
                <Textarea id="reason" name="reason" rows={2} />
              </Field>
              <SubmitButton variant="secondary" className="w-full sm:w-auto sm:self-start">{t("pubDoc.decline", locale)}</SubmitButton>
            </form>
          </Disclosure>
        </section>
      ) : null}

      {isInvoice && !voided && owed > 0 ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("pubDoc.howToPay", locale)}</h2>

          {/* Pay it now, if the partner has online payment switched on. First, because a
              customer who is already looking at the bill is the most likely they will
              ever be to pay it, the bank details below are for everyone else. */}
          {checkout ? (
            // Posts to PayFast and leaves: LeavingForm locks it on the first tap, which a
            // SubmitButton cannot do for a form whose action is a URL.
            <div className="mt-3">
              <LeavingForm action={checkout.action} submitLabel={t("pubDoc.payNow", locale).replace("{amount}", rands(owed))}>
                {checkout.fields.map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
              </LeavingForm>
              <p className="mt-1.5 text-xs text-sand-500">{t("pubDoc.payNowHint", locale)}</p>
            </div>
          ) : null}

          {brand.bank_name ? (
            <BankDetails brand={brand} reference={doc.number} locale={locale} className="mt-3" />
          ) : (
            <p className="mt-2 text-sm text-sand-600">{t("pubDoc.askThem", locale)}</p>
          )}

          <div className="mt-4 border-t border-sand-100 pt-4">
            {doc.payment_claimed_at ? (
              <>
                <p className="text-sm font-medium text-sand-900">{fill(t("pubDoc.toldOn", locale), { date: shortDate(localDay(doc.payment_claimed_at), locale) })}</p>
                <Disclosure variant="inline" summary={t("pubDoc.tellAgain", locale)} className="mt-3">{tellThem}</Disclosure>
              </>
            ) : tellThem}
          </div>
        </section>
      ) : null}

      {/* What it is for. */}
      {lines.length > 0 ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("pubDoc.items", locale)}</h2>
          <ul className="mt-3 flex flex-col divide-y divide-sand-100">
            {lines.map((l, i) => (
              <li key={i} className="flex items-start justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  <p className="break-words text-sand-900">{keepWords(l.description)}</p>
                  <p className="text-sm text-sand-500">
                    {l.part_no ? `${l.part_no} · ` : ""}
                    {qtyText(l.qty)} × {rands(l.unit_price_cents)}
                  </p>
                </div>
                <p className="shrink-0 font-medium tabular-nums text-sand-900">{rands(l.line_total_cents)}</p>
              </li>
            ))}
          </ul>

          <Sum className="mt-3 border-t border-sand-100 pt-3">
            <SumRow label={charging ? t("pubDoc.subtotalEx", locale) : t("pubDoc.subtotal", locale)}>{rands(doc.subtotal_cents)}</SumRow>
            {doc.discount_cents > 0 ? <SumRow label={t("pubDoc.discount", locale)}>{lessRands(doc.discount_cents)}</SumRow> : null}
            {charging ? <SumRow label={t("pubDoc.vat", locale).replace("{pct}", vatPercent(doc.vat_rate_bps))}>{rands(doc.vat_cents)}</SumRow> : null}
            <SumRow total label={t("pubDoc.total", locale)}>{rands(doc.total_cents)}</SumRow>
            {/* How the total became what is still owed, line by line. */}
            {isInvoice && debitedCents > 0 ? <SumRow label={t("doc.debitNotesAdd", locale)}>+{rands(debitedCents)}</SumRow> : null}
            {doc.amount_paid_cents > 0 ? <SumRow label={t("pubDoc.paidSoFar", locale)}>{lessRands(doc.amount_paid_cents)}</SumRow> : null}
            {isInvoice && creditedCents > 0 ? <SumRow label={t("doc.creditNotesLess", locale)}>{lessRands(creditedCents)}</SumRow> : null}
            {isInvoice && owed > 0 && owed !== doc.total_cents ? <SumRow total label={t("pubDoc.stillOwing", locale)}>{rands(owed)}</SumRow> : null}
          </Sum>
        </section>
      ) : null}

      {isCredit && corrects ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("pubDoc.whatThisMeans", locale)}</h2>
          <p className="mt-1 text-sand-700">
            {t("pubDoc.creditExplains", locale)
              .replace("{number}", corrects.number)
              .replace("{amount}", rands(doc.total_cents))}
          </p>
        </section>
      ) : null}

      {doc.notes || doc.terms ? (
        <section className="rounded-2xl border border-sand-200 bg-surface p-4 sm:p-5 text-sm text-sand-700">
          {doc.notes ? <p className="whitespace-pre-line">{keepWords(doc.notes)}</p> : null}
          {doc.terms ? <p className="whitespace-pre-line text-sand-500 [&:not(:first-child)]:mt-3">{keepWords(doc.terms)}</p> : null}
        </section>
      ) : null}

      <DownloadLink
        href={`/d/${token}/pdf`}
        className={buttonVariants({ variant: "secondary", className: "w-full sm:w-auto sm:self-center" })}
        labels={downloadLabels(locale)}
      >
        <DownloadIcon className="text-lg" /> {t("pubDoc.download", locale)}
      </DownloadLink>

      <footer className="flex flex-col gap-4 pt-2 text-center text-sm text-sand-500">
        {/* A quote that ran out has these buttons in its own card above. */}
        {doc.status === "expired" ? null : <ReachPartner phone={brand.phone} shop={shop} about={`${label} ${doc.number}`} locale={locale} />}
        <p>{brand.footer ?? brand.name}</p>
      </footer>
      <JoinPromo locale={locale} />
    </main>
  );
}
