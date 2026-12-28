import Link from "next/link";
import { t, type Lang } from "@/lib/i18n";
import { dateTime, shortDate } from "@/lib/format";
import { waHref, mailtoHref } from "@/lib/contact";
import { CLIENT_LINK_DAY_CHOICES, CLIENT_LINK_DEFAULT_DAYS, VEHICLE_STATUSES, type VehicleStatus } from "@/lib/client-links";
import { downloadLabels } from "@/lib/interaction-labels";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Fact, FactList } from "@/components/ui/facts";
import { SelectField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DownloadLink } from "@/components/ui/download-link";
import { ChatIcon, MailIcon, DownloadIcon } from "@/components/ui/icons";
import { CopyField } from "../../../partners/copy-field";
import {
  endClientLink, makeClientLink, markClientMessage, putAwayClientLink, setClientVehicleStatus,
} from "../link-actions";

export type ClientLinkRow = {
  id: string; expires_at: string; revoked_at: string | null; last_viewed_at: string | null; created_at: string;
};

export type ClientMessage = {
  id: string; kind: string; body: string | null; sender_name: string | null;
  vehicle_id: string | null; document_id: string | null;
  file_name: string | null; file_path: string | null;
  read_at: string | null; handled_at: string | null; created_at: string;
  fileUrl: string | null; vehicleName: string | null; documentNumber: string | null;
};

const STATUS_TONE: Record<VehicleStatus, BadgeTone> = {
  booked: "info", in_service: "brand", waiting_parts: "warning", ready: "ok", collected: "neutral",
};

export function VehicleStatusBadge({ status, locale }: { status: string | null; locale: Lang }) {
  if (!status || !(status in STATUS_TONE)) return null;
  return <Badge tone={STATUS_TONE[status as VehicleStatus]}>{t(`vehicleStatus.${status}`, locale)}</Badge>;
}

/**
 * The client's own page (20261208170000): the link, shown once when it is made, how long it
 * works, when they last opened it, and the way to make a new one or end it.
 */
export function ClientPageLinkCard({
  locale, clientId, clientName, link, freshUrl, whatsapp, email,
}: {
  locale: Lang; clientId: string; clientName: string; link: ClientLinkRow | null; freshUrl: string | null;
  whatsapp: string | null; email: string | null;
}) {
  const close = t("ui.close", locale);
  const cancel = t("common.cancel", locale);
  const message = freshUrl ? t("clientPage.shareMessage", locale).replace("{url}", () => freshUrl) : "";
  return (
    <Card>
      <CardHeader
        action={
          <DialogForm
            trigger={link ? t("clientPage.makeNew", locale) : t("clientPage.make", locale)}
            triggerVariant={link ? "secondary" : "primary"}
            triggerSize="sm"
            title={t("clientPage.makeTitle", locale).replace("{name}", () => clientName)}
            description={t("clientPage.makeHint", locale)}
            closeLabel={close}
          >
            <form action={makeClientLink}>
              <input type="hidden" name="client_id" value={clientId} />
              <DialogFields columns={1}>
                <SelectField name="days" label={t("clientPage.lasts", locale)} defaultValue={String(CLIENT_LINK_DEFAULT_DAYS)}>
                  {CLIENT_LINK_DAY_CHOICES.map((d) => (
                    <option key={d} value={String(d)}>
                      {d === 365 ? t("clientPage.oneYear", locale) : t("access.nDays", locale).replace("{n}", String(d))}
                    </option>
                  ))}
                </SelectField>
                {link ? <p className="text-sm text-sand-600">{t("clientPage.replaces", locale)}</p> : null}
              </DialogFields>
              <DialogActions cancelLabel={cancel}>
                <SubmitButton variant="primary">{t("clientPage.makeAction", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        }
      >
        <CardTitle>{t("clientPage.title", locale)}</CardTitle>
      </CardHeader>
      <p className="mb-3 text-sm text-sand-600">{t("clientPage.hint", locale)}</p>

      {freshUrl ? (
        <div className="mb-3 flex flex-col gap-3 rounded-xl border border-brand-200 bg-brand-tint/50 p-3" data-client-link-fresh="">
          <p className="text-sm font-medium text-sand-900">{t("clientPage.freshTitle", locale)}</p>
          <CopyField label={t("partners.linkLabel", locale)} value={freshUrl} copyLabel={t("clientPage.copy", locale)} copiedLabel={t("clientPage.copied", locale)} />
          <div className="flex flex-wrap gap-2">
            {whatsapp ? (
              <a href={waHref(whatsapp, message) ?? "#"} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <ChatIcon className="text-base" /> {t("clientPage.sendWhatsapp", locale)}
              </a>
            ) : null}
            {email ? (
              <a href={mailtoHref(email, t("clientPage.emailSubject", locale), message) ?? "#"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <MailIcon className="text-base" /> {t("clientPage.sendEmail", locale)}
              </a>
            ) : null}
            <form action={putAwayClientLink}>
              <input type="hidden" name="client_id" value={clientId} />
              <SubmitButton size="sm" variant="ghost">{t("clientPage.done", locale)}</SubmitButton>
            </form>
          </div>
          <p className="text-xs text-sand-500">{t("clientPage.freshHint", locale)}</p>
        </div>
      ) : null}

      {link ? (
        <>
          <FactList>
            <Fact label={t("clientPage.worksUntil", locale)} value={shortDate(link.expires_at, locale)} />
            <Fact
              label={t("clientPage.lastOpened", locale)}
              value={link.last_viewed_at ? dateTime(link.last_viewed_at, locale) : t("clientPage.notOpened", locale)}
              muted={!link.last_viewed_at}
            />
          </FactList>
          <div className="mt-3">
            <ConfirmDialog
              action={endClientLink}
              triggerLabel={t("clientPage.end", locale)}
              triggerVariant="ghost"
              triggerSize="sm"
              title={t("clientPage.endTitle", locale)}
              intro={clientName}
              consequences={[t("clientPage.endConsequence", locale)]}
              confirmLabel={t("clientPage.end", locale)}
              cancelLabel={cancel}
              closeLabel={close}
            >
              <input type="hidden" name="client_id" value={clientId} />
            </ConfirmDialog>
          </div>
        </>
      ) : !freshUrl ? (
        <p className="text-sm text-sand-500">{t("clientPage.none", locale)}</p>
      ) : null}
    </Card>
  );
}

/** What the client sent from their page, newest first, with the one thing to do about it. */
export function ClientMessagesCard({ locale, clientId, messages }: { locale: Lang; clientId: string; messages: ClientMessage[] }) {
  const open = messages.filter((m) => !m.handled_at).length;
  return (
    <Card id="client-messages">
      <CardHeader>
        <CardTitle>{t("clientPage.inboxTitle", locale)}</CardTitle>
      </CardHeader>
      {messages.length === 0 ? (
        <p className="text-sm text-sand-500">{t("clientPage.inboxEmpty", locale)}</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-sand-600">
            {open === 0 ? t("clientPage.inboxAllDone", locale) : t("clientPage.inboxOpen", locale).replace("{n}", String(open))}
          </p>
          <ul className="flex flex-col gap-2">
            {messages.map((m) => (
              <li
                key={m.id}
                data-client-message={m.kind}
                className={`flex flex-col gap-1.5 rounded-lg border px-3 py-2 ${m.handled_at ? "border-sand-200 bg-sand-50" : "border-brand-200 bg-surface"}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={m.kind === "payment" ? "ok" : m.kind === "question" ? "warning" : "neutral"}>
                    {t(`clientMessageKind.${m.kind}`, locale)}
                  </Badge>
                  {!m.read_at ? <Badge tone="brand">{t("clientPage.new", locale)}</Badge> : null}
                  <span className="text-sm text-sand-600">
                    {[m.sender_name, dateTime(m.created_at, locale)].filter(Boolean).join(" · ")}
                  </span>
                </div>
                {m.vehicleName || m.documentNumber ? (
                  <p className="text-sm text-sand-600">{[m.vehicleName, m.documentNumber].filter(Boolean).join(" · ")}</p>
                ) : null}
                {m.body ? <p className="whitespace-pre-line break-words text-sand-900">{m.body}</p> : null}
                {m.fileUrl ? (
                  <DownloadLink href={m.fileUrl} labels={downloadLabels(locale)} filename={m.file_name ?? undefined} className={`${buttonVariants({ variant: "secondary", size: "sm" })} self-start`}>
                    <DownloadIcon className="text-base" /> {m.file_name ?? t("clientPage.file", locale)}
                  </DownloadLink>
                ) : null}
                <form action={markClientMessage} className="flex flex-wrap items-center gap-2 pt-1">
                  <input type="hidden" name="client_id" value={clientId} />
                  <input type="hidden" name="message_id" value={m.id} />
                  <input type="hidden" name="handled" value={m.handled_at ? "0" : "1"} />
                  {/* The document the client named, one tap away (9 Dec 2026): "I have paid
                      INV-0003" used to leave the partner to go and find INV-0003 to record it. */}
                  {m.document_id && m.documentNumber && !m.handled_at ? (
                    <Link
                      href={`/documents/${m.document_id}?from=${encodeURIComponent(`/contractor/clients/${clientId}`)}`}
                      className={buttonVariants({ variant: m.kind === "payment" ? "primary" : "secondary", size: "sm" })}
                    >
                      {t(m.kind === "payment" ? "clientPage.recordPaymentOn" : "clientPage.openDocument", locale)
                        .replace("{number}", m.documentNumber)}
                    </Link>
                  ) : null}
                  {m.handled_at ? (
                    <>
                      <span className="text-sm text-sand-500">{t("clientPage.dealtWithOn", locale).replace("{date}", shortDate(m.handled_at, locale))}</span>
                      <SubmitButton size="sm" variant="ghost">{t("clientPage.reopen", locale)}</SubmitButton>
                    </>
                  ) : (
                    <SubmitButton size="sm" variant="secondary">{t("clientPage.dealtWith", locale)}</SubmitButton>
                  )}
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Where one vehicle stands, as the client will read it on their page. */
export function VehicleStatusDialog({
  locale, clientId, vehicle,
}: {
  locale: Lang; clientId: string; vehicle: { id: string; name: string; status: string | null; status_note: string | null };
}) {
  return (
    <DialogForm
      triggerLook="menuItem"
      trigger={t("clientPage.setStatus", locale)}
      title={t("clientPage.statusTitle", locale).replace("{name}", () => vehicle.name)}
      description={t("clientPage.statusHint", locale)}
      closeLabel={t("ui.close", locale)}
    >
      <form action={setClientVehicleStatus}>
        <input type="hidden" name="client_id" value={clientId} />
        <input type="hidden" name="vehicle_id" value={vehicle.id} />
        <DialogFields columns={1}>
          <SelectField name="status" label={t("clientPage.status", locale)} defaultValue={vehicle.status ?? ""}>
            <option value="">{t("clientPage.statusNone", locale)}</option>
            {VEHICLE_STATUSES.map((s) => (
              <option key={s} value={s}>{t(`vehicleStatus.${s}`, locale)}</option>
            ))}
          </SelectField>
          <TextareaField
            name="status_note"
            rows={2}
            maxLength={500}
            label={t("clientPage.statusNote", locale)}
            hint={t("clientPage.statusNoteHint", locale)}
            defaultValue={vehicle.status_note ?? ""}
          />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
