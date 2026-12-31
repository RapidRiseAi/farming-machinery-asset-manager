import type { Metadata } from "next";
import Link from "next/link";

import { unsubscribeKind, verifyUnsubscribe } from "@/lib/email/unsubscribe";
import { errorMessage } from "@/lib/errors";
import { t, type Lang } from "@/lib/i18n";
import { deviceLocale, isLocale } from "@/lib/locale";
import { soft } from "@/lib/supabase/must";
import { createServiceClient } from "@/lib/supabase/service";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { confirmUnsubscribe } from "./actions";
import { buttonVariants } from "@/components/ui/button";
import { PublicNotice } from "@/components/public-notice";

/**
 * Where "Turn these emails off" in an alert email lands. Opening it changes nothing, because
 * mail scanners open every link they see: the person presses the button. No sign-in, the
 * signed link is the authority (lib/email/unsubscribe.ts), and a link that does not check
 * out gets a neutral page that names nobody. Mail apps that offer their own unsubscribe
 * button post to /unsubscribe/one-click instead.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Alert emails",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string; s?: string; k?: string; done?: string; error?: string }>;
}) {
  const sp = await searchParams;
  // "tips" is the link in a Tip from FLEETWISE (20261210120000); anything else is an alert email's.
  const kind = unsubscribeKind(sp.k);
  const tips = kind === "tips";
  const valid = verifyUnsubscribe(sp.u, sp.s, kind);

  // The person's own language when the link is theirs, the device's otherwise. A failed read
  // only costs the language, so it is reported and the device's is used.
  let locale: Lang = await deviceLocale();
  if (valid) {
    const row = soft(
      await createServiceClient().from("users").select("language").eq("id", String(sp.u).toLowerCase()).maybeSingle(),
      "unsubscribe:language",
    ) as { language?: string } | null;
    if (isLocale(row?.language)) locale = row.language;
  }

  const done = valid && sp.done === "1";
  // Where every alert is switched on and off; signing in comes back to it.
  const toAlerts = (
    <Link href="/account#alerts" className={buttonVariants({ variant: "secondary", size: "lg", fullWidth: true })}>
      {t("notifications.alertSettings", locale)}
    </Link>
  );

  if (!valid || done) {
    const [title, body] = !valid
      ? [t("unsubscribe.invalidTitle", locale), t(tips ? "unsubscribe.tipsInvalidBody" : "unsubscribe.invalidBody", locale)]
      : [t(tips ? "unsubscribe.tipsDoneTitle" : "unsubscribe.doneTitle", locale), t(tips ? "unsubscribe.tipsDoneBody" : "unsubscribe.doneBody", locale)];
    return <PublicNotice tone={valid ? "ok" : "warn"} title={title} action={toAlerts} locale={locale} languageSwitch={false}>{body}</PublicNotice>;
  }

  return (
    <PublicNotice
      title={t(tips ? "unsubscribe.tipsTitle" : "unsubscribe.title", locale)} locale={locale} languageSwitch={false}
      action={(
        <form action={confirmUnsubscribe}>
          <input type="hidden" name="u" value={sp.u} />
          <input type="hidden" name="s" value={sp.s} />
          {tips ? <input type="hidden" name="k" value="tips" /> : null}
          <SubmitButton size="lg" fullWidth pendingText={t(tips ? "unsubscribe.tipsPending" : "unsubscribe.pending", locale)}>
            {t(tips ? "unsubscribe.tipsButton" : "unsubscribe.button", locale)}
          </SubmitButton>
        </form>
      )}
    >
      {t(tips ? "unsubscribe.tipsBody" : "unsubscribe.body", locale)}
      <Flash tone="error" message={errorMessage(sp.error, locale)} className="mt-5" />
    </PublicNotice>
  );
}
