import QRCode from "qrcode";

import { currentFarmId, requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { num } from "@/lib/format";
import { rands } from "@/lib/money";
import { siteUrl } from "@/lib/public-url";
import { REFERRAL_COOKIE_DAYS, REFERRAL_PERCENT_BPS, referralLink } from "@/lib/referrals";
import { errorCode } from "@/lib/action-errors";
import { errorMessage } from "@/lib/errors";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { Stat, StatGrid } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-field";

export const dynamic = "force-dynamic";

type ReferralRow = { id: string; status: "signed_up" | "rewarded" | "void" };
type CreditRow = { referral_id: string; invoice_id: string | null; applied_cents: number | null };

/**
 * Refer a business (20261210100000). The founder's decision of 9 December 2026: every customer
 * has a personal link, like Rapid Rise AI's own programme; a business that signs up through it
 * and pays its first bill earns them 10% off one regular bill.
 *
 * The link is made the first time anyone asks for it (public.my_referral_link). A farm's owners
 * and managers share their business's link (its billing root); a partner's people share the
 * partner's. Who signed up is not named here (referrals_sel lets the referrer see THAT someone
 * joined and paid, not who): a referral is between the new business and Rapid Rise.
 */
export default async function ReferPage() {
  const profile = await requireRole(["owner", "manager", "workshop"]);
  const locale = profile.lang;
  const supabase = await createClient();
  const farm = profile.role === "workshop" ? null : await currentFarmId(profile);

  const { data: code, error } = await supabase.rpc("my_referral_link", { p_farm: farm });
  if (error || typeof code !== "string") {
    return (
      <PageContainer size="narrow">
        <PageHeader title={t("refer.title", locale)} />
        <Flash tone="error" message={errorMessage(errorCode(error ?? new Error("my_referral_link returned no code"), "refer:link", "refer-failed"), locale)} />
      </PageContainer>
    );
  }

  const [codeRes, refRes] = await Promise.all([
    supabase.from("referral_codes").select("clicks").eq("code", code).maybeSingle(),
    supabase.from("referrals").select("id, status").eq("code", code).limit(1000),
  ]);
  mustAll([codeRes, refRes], "refer");
  const clicks = (codeRes.data as { clicks: number } | null)?.clicks ?? 0;
  const referrals = (refRes.data ?? []) as ReferralRow[];
  const ids = referrals.filter((r) => r.status === "rewarded").map((r) => r.id);
  const credits = ids.length
    ? ((must(
        await supabase.from("referral_credits").select("referral_id, invoice_id, applied_cents").in("referral_id", ids),
        "refer:credits",
      ) as CreditRow[] | null) ?? [])
    : [];

  const joined = referrals.filter((r) => r.status !== "void").length;
  const paid = referrals.filter((r) => r.status === "rewarded").length;
  const waiting = credits.filter((c) => c.invoice_id == null).length;
  const saved = credits.reduce((s, c) => s + (c.invoice_id ? c.applied_cents ?? 0 : 0), 0);

  const link = referralLink(siteUrl(), code);
  const svg = await QRCode.toString(link, { type: "svg", margin: 1, width: 200 });
  const percent = String(REFERRAL_PERCENT_BPS / 100);
  const shareText = t("refer.shareText", locale).replace("{link}", link);
  const isPartner = profile.role === "workshop";

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={t("refer.title", locale)}
        lead={t("refer.lead", locale).replace("{percent}", percent)}
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("refer.yourLink", locale)}</CardTitle>
        </CardHeader>
        {/* Whole, wrapped: a box cut it short with the button beside it. */}
        <p className="select-all break-all rounded-xl bg-surface-sunken px-3 py-2.5 font-medium text-ink">{link}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyButton value={link} label={t("refer.copy", locale)} copiedLabel={t("refer.copied", locale)} size="md" />
          <a
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("refer.whatsapp", locale)}
          </a>
          <a
            href={`mailto:?subject=${encodeURIComponent(t("refer.emailSubject", locale))}&body=${encodeURIComponent(shareText)}`}
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("refer.email", locale)}
          </a>
        </div>
        <div className="mt-4 flex flex-col items-center gap-1">
          <div className="w-[200px]" aria-label={t("refer.qr", locale)} role="img" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="text-xs text-sand-500">{t("refer.qrHint", locale)}</p>
        </div>
      </Card>

      <StatGrid columns={4}>
        <Stat size="md" label={t("refer.statOpened", locale)} value={num(clicks)} />
        <Stat size="md" label={t("refer.statJoined", locale)} value={num(joined)} />
        <Stat size="md" label={t("refer.statPaid", locale)} value={num(paid)} />
        <Stat
          size="md"
          label={t("refer.statWaiting", locale)}
          value={num(waiting)}
          delta={saved > 0 ? t("refer.statSaved", locale).replace("{amount}", rands(saved)) : undefined}
          tone={waiting > 0 ? "ok" : "default"}
        />
      </StatGrid>

      <Card>
        <CardHeader>
          <CardTitle>{t("refer.howTitle", locale)}</CardTitle>
        </CardHeader>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-sand-700">
          <li>{t("refer.how1", locale).replace("{days}", String(REFERRAL_COOKIE_DAYS))}</li>
          <li>{t("refer.how2", locale).replace("{percent}", percent)}</li>
          <li>{t("refer.how3", locale)}</li>
          <li>{t("refer.how4", locale)}</li>
          {isPartner ? <li>{t("refer.howPartner", locale)}</li> : null}
        </ol>
      </Card>
    </PageContainer>
  );
}
