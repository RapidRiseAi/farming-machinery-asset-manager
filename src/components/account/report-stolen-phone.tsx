import { t, type Lang } from "@/lib/i18n";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LockIcon } from "@/components/ui/icons";
import { reportPhoneStolen } from "@/app/(app)/account/actions";

/**
 * Block a lost or stolen phone at once (20261216120000): WhatsApp disconnects, phone notifications
 * stop and every other sign-in ends. As a card for one's own phone (account, WhatsApp), or as a
 * menu item on a team member's row for an owner or manager.
 */
export function ReportStolenPhone({
  locale,
  back,
  person,
}: {
  locale: Lang;
  back: "/account" | "/account/whatsapp" | "/team";
  /** A team member's phone, reported by an owner or manager. */
  person?: { id: string; name: string };
}) {
  const closeLabel = t("ui.close", locale);
  if (person) {
    const first = person.name.split(" ")[0] || person.name;
    return (
      <ConfirmDialog
        action={reportPhoneStolen}
        triggerLook="menuItem"
        triggerIcon={<LockIcon />}
        triggerLabel={t("team.stolenMenu", locale)}
        title={t("team.stolenTitle", locale).replace("{name}", () => person.name)}
        intro={t("team.stolenIntro", locale).replace("{name}", () => first)}
        consequencesTitle={t("confirm.whatHappens", locale)}
        consequences={[t("team.stolenEffect1", locale), t("team.stolenEffect2", locale), t("team.stolenEffect3", locale)]}
        confirmLabel={t("account.stolenConfirm", locale)}
        cancelLabel={t("common.cancel", locale)}
        closeLabel={closeLabel}
      >
        <input type="hidden" name="user_id" value={person.id} />
        <input type="hidden" name="back" value={back} />
      </ConfirmDialog>
    );
  }
  return (
    <Card id="stolen-phone">
      <CardHeader>
        <CardTitle>{t("account.stolenTitle", locale)}</CardTitle>
      </CardHeader>
      <p className="text-sm text-ink-muted">{t("account.stolenWhy", locale)}</p>
      <div className="mt-3">
        <ConfirmDialog
          action={reportPhoneStolen}
          triggerVariant="secondary"
          triggerIcon={<LockIcon />}
          triggerLabel={t("account.stolenButton", locale)}
          title={t("account.stolenConfirmTitle", locale)}
          consequencesTitle={t("confirm.whatHappens", locale)}
          consequences={[t("account.stolenEffect1", locale), t("account.stolenEffect2", locale), t("account.stolenEffect3", locale)]}
          confirmLabel={t("account.stolenConfirm", locale)}
          cancelLabel={t("common.cancel", locale)}
          closeLabel={closeLabel}
        >
          <input type="hidden" name="back" value={back} />
        </ConfirmDialog>
      </div>
    </Card>
  );
}
