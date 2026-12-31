import { t, type Lang } from "@/lib/i18n";
import { shareMailHref, waSendHref } from "@/lib/contact";
import { buttonVariants } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-field";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { ChatIcon, CheckIcon, MailIcon, SendIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { setOrderStatus } from "@/app/(app)/orders/actions";

/**
 * Send the order to the supplier: on WhatsApp or by email with everything already written out, or copied for anything
 * else (30 Dec 2026, open request 48). "Send it to the supplier" only changed the word at the top of the screen before.
 *
 * FLEETWISE cannot see that a message went out, so the person says so with the button at the bottom; that is what puts
 * the order with the supplier. Sending it once more changes nothing on the order.
 */
export function SendOrder({ orderId, text, subject, phone, email, again = false, locale }: {
  orderId: string;
  /** The order written out (`orderText`). */
  text: string;
  subject: string;
  phone: string | null;
  email: string | null;
  /** It is with them already. */
  again?: boolean;
  locale: Lang;
}) {
  const way = buttonVariants({ variant: "secondary", fullWidth: true });
  const message = (
    <>
      <div className="flex flex-col gap-2">
        <a href={waSendHref(phone, text)} target="_blank" rel="noreferrer" className={way}><ChatIcon /> {t("email.whatsapp", locale)}</a>
        <div className="grid grid-cols-2 gap-2">
          <a href={shareMailHref(email, subject, text)} className={way}><MailIcon /> {t("email.send", locale)}</a>
          <CopyButton value={text} label={t("po.sendCopy", locale)} copiedLabel={t("partners.copied", locale)} variant="secondary" size="md" fullWidth />
        </div>
      </div>
      <p className="mb-1.5 mt-5 text-sm font-medium text-ink">{t("po.sendText", locale)}</p>
      <p className="whitespace-pre-line break-words rounded-xl bg-surface-sunken px-3.5 py-3 text-sm text-ink">{text}</p>
    </>
  );
  return (
    <DialogForm
      trigger={t(again ? "email.sendAgain" : "po.markSent", locale)}
      triggerIcon={<SendIcon />}
      triggerVariant={again ? "secondary" : "primary"}
      title={t("po.markSent", locale)}
      description={again ? undefined : t("po.sendHint", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      {again ? message : (
        <form action={setOrderStatus}>
          <input type="hidden" name="order_id" value={orderId} />
          <input type="hidden" name="status" value="sent" />
          {message}
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary" leftIcon={<CheckIcon />}>{t("po.sendDone", locale)}</SubmitButton>
          </DialogActions>
        </form>
      )}
    </DialogForm>
  );
}
