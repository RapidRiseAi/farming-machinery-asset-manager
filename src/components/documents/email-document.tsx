"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { reportClientError } from "@/lib/client-report";
import { t, type Lang } from "@/lib/i18n";
import { newRequestId } from "@/lib/request-id";
import { asError } from "@/lib/single-flight";
import { DialogActions, DialogFields, DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MailIcon, ChatIcon, SendIcon } from "@/components/ui/icons";
import { ReportPending } from "@/components/ui/pending-guard";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import type { ButtonVariant } from "@/components/ui/button";
import { relativeDate, whenText } from "@/lib/format";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { showNotice } from "@/lib/notice";
import { buttonVariants } from "@/components/ui/button";

export type EmailAttempt = {
  id: string;
  to_email: string;
  status: "sent" | "failed";
  error: string | null;
  created_at: string;
};

/**
 * Send this document: the contractor to their customer, on WhatsApp or by email, or the customer a copy to whoever does
 * their books.
 *
 * WhatsApp stands first (29 Dec 2026): it is how most customers are reached, and its message holds the same link the
 * email does. FLEETWISE cannot see that it was sent, only when they open it.
 *
 * A client component because the send is a fetch with a JSON reply, not a navigation: the useful outcome is "it went to
 * this address" or "it did not, and this is why". That reads best where the button was pressed.
 *
 * The history underneath answers what a contractor asks the next day: did it go, and where. A failure is shown with the
 * reason, because an email that never arrived and that nobody sees is worse than no email at all.
 */
export function EmailDocument({
  documentId,
  defaultTo,
  history,
  copy = false,
  whatsapp,
  openNow = false,
  triggerVariant = "secondary",
  locale,
}: {
  documentId: string;
  defaultTo: string;
  history: EmailAttempt[];
  /** The customer's own view: a copy for their files, not "send it to them". */
  copy?: boolean;
  /** WhatsApp with the message and the link in it, to their number when it is a cellphone. */
  whatsapp?: string;
  /** Just finished, for a customer who has nothing until it is sent to them: ask at once how it should go. */
  openNow?: boolean;
  triggerVariant?: ButtonVariant;
  locale: Lang;
}) {
  const lastSent = history.find((h) => h.status === "sent");
  const title = t(copy ? "email.copy" : "email.title", locale);
  return (
    <DialogForm
      trigger={t(copy ? "email.copy" : lastSent ? "email.sendAgain" : whatsapp ? "email.title" : "email.send", locale)}
      triggerIcon={copy ? <MailIcon /> : <SendIcon />}
      triggerVariant={triggerVariant}
      defaultOpen={openNow}
      title={title}
      description={copy
        ? t("email.copyHint", locale)
        : openNow
          ? t("email.ready", locale)
        : lastSent
          ? t("email.lastSent", locale).replace("{to}", lastSent.to_email).replace("{when}", whenText(lastSent.created_at, locale))
          : undefined}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      {whatsapp ? <SendOnWhatsApp href={whatsapp} locale={locale} /> : null}
      <EmailForm documentId={documentId} defaultTo={copy ? "" : defaultTo} history={history} locale={locale} />
    </DialogForm>
  );
}

function SendOnWhatsApp({ href, locale }: { href: string; locale: Lang }) {
  const { close } = useDialogForm();
  return (
    <div className="mb-4">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className={buttonVariants({ variant: "secondary", fullWidth: true })}
        // The form behind has done its work once WhatsApp is open.
        onClick={() => setTimeout(close, 400)}
      >
        <ChatIcon /> {t("email.whatsapp", locale)}
      </a>
      <p className="mt-4 flex items-center gap-3 text-sm text-ink-muted before:h-px before:flex-1 before:bg-edge-soft after:h-px after:flex-1 after:bg-edge-soft">
        {t("email.orEmail", locale)}
      </p>
    </div>
  );
}

function EmailForm({ documentId, defaultTo, history, locale }: {
  documentId: string;
  defaultTo: string;
  history: EmailAttempt[];
  locale: Lang;
}) {
  const { close } = useDialogForm();
  const router = useRouter();
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // One send at a time; this emails a customer. The id stays the same across retries of one send, so the server can
  // recognise a send whose answer never arrived.
  const sending = useRef(false);
  const requestId = useRef(newRequestId());
  // Closed once the busy state is off (a pop-up does not close while something in it is being sent), and the page read
  // again so it says who it went to.
  useEffect(() => {
    if (!sent || busy) return;
    const timer = setTimeout(() => { close(); router.refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [sent, busy, close, router]);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const res = await fetchWithTimeout(`/api/documents/${documentId}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to, cc: cc || null, message: message || null, requestId: requestId.current }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; to?: string };
      // Sent only when the server says so: a sign-in page answering 200 is not a send.
      if (res.ok && body.ok === true) {
        requestId.current = newRequestId();
        showNotice({ tone: "success", message: t("email.wentTo", locale).replace("{to}", body.to ?? to) });
        setSent(true);
      } else {
        if (res.status >= 500) reportClientError(new Error(`document send ${res.status}: ${body.error ?? "?"}`), "documents:send");
        setFailure(
          body.error === "email-not-configured"
            ? t("email.notConfigured", locale)
            : body.error === "no-address" || body.error === "bad-cc"
              ? t("email.badAddress", locale)
              : body.error === "refused"
                ? t("errors.emailTestOnly", locale)
                : body.error === "still-sending"
                  ? t("email.stillSending", locale)
                  : body.error === "signed-out" || (res.ok && body.ok !== true)
                    ? t("errors.session", locale)
                    : t("email.failed", locale),
        );
      }
    } catch (error) {
      if (navigator.onLine !== false) reportClientError(asError(error), "documents:send");
      setFailure(navigator.onLine === false ? t("interaction.actionOffline", locale) : t("email.failed", locale));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <ReportPending pending={busy} />
      <DialogFields columns={1}>
        <Field label={t("email.to", locale)} htmlFor="email-to" required>
          <Input id="email-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} autoComplete="email" required />
        </Field>
        <Field label={t("email.cc", locale)} hint={t("email.ccHint", locale)} htmlFor="email-cc">
          <Input id="email-cc" type="email" value={cc} onChange={(e) => setCc(e.target.value)} />
        </Field>
        <Field label={t("email.message", locale)} hint={t("email.messageHint", locale)} htmlFor="email-msg">
          <Textarea id="email-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        {failure ? <p role="alert" className="text-sm font-medium text-status-overdue">{failure}</p> : null}
        {history.length > 0 ? (
          <Disclosure variant="inline" summary={t("email.history", locale).replace("{n}", String(history.length))}>
            <ul className="flex flex-col gap-1.5 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 break-words text-ink">{h.to_email}</span>
                  <span className={h.status === "sent" ? "text-ink-muted" : "text-status-overdue"}>
                    {h.status === "sent" ? relativeDate(h.created_at, locale) : (h.error ?? t("email.failed", locale))}
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary" disabled={busy}>{t(busy ? "email.sending" : "email.sendNow", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
