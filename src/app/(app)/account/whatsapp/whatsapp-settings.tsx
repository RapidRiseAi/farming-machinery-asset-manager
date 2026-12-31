"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { LengthPicker, MAX_HOURS, type Length } from "./length-picker";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogForm } from "@/components/ui/dialog-form";
import { Fact, FactList } from "@/components/ui/facts";
import { phoneNumber } from "@/lib/whatsapp/phone";
import { dateTag } from "@/lib/days";

type Challenge = { challengeId: string; url: string; phone: string; to?: string; text?: string; qrSvg?: string };

/** Android opens a chosen WhatsApp app by package: com.whatsapp or com.whatsapp.w4b (Business). */
function androidIntent(c: Challenge, pkg: "com.whatsapp" | "com.whatsapp.w4b"): string | null {
  if (!c.to || !c.text) return null;
  const phone = c.to.replace(/[^0-9]/g, "");
  return `intent://send?phone=${phone}&text=${encodeURIComponent(c.text)}#Intent;scheme=whatsapp;package=${pkg};end`;
}

export type LinkStatus = { id: string; farmId: string; farmName: string; phone: string; notifications: boolean; assistant: boolean; expiresAt: string; assistantUntil: string; spanHours?: number; assistantHours?: number | null; riskAcceptedAt?: string | null };

/** What the business allows (public.whatsapp_policy, 20261216150000). */
export type WhatsAppPolicy = { isOwner: boolean; staffMaxHours: number | null; staffRiskAt: string | null; defaultHours: number };

export function WhatsAppSettings({ locale, status, enabled, farmName, defaultHours, policy }: {
  locale: Lang; status: LinkStatus | null; enabled: boolean; farmName: string | null;
  /** The account's default length: a month on a real account, 12 hours on a test one. */
  defaultHours: number;
  policy: WhatsAppPolicy | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [connected, setConnected] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // People choose how long WhatsApp may answer for them (16 Dec 2026, the founder).
  const [length, setLength] = useState<Length>({ hours: status?.assistantHours ?? status?.spanHours ?? defaultHours, acceptRisk: false });
  // The owner may choose anything, no end included; the team up to the owner's limit (a month by
  // default), and no end only when the owner set no limit for the business (20261216150000).
  const owner = policy?.isOwner ?? false;
  const unlimited = owner || policy?.staffMaxHours === 0;
  const maxHours = unlimited ? MAX_HOURS : (policy?.staffMaxHours ?? 720);
  const needsRisk = length.hours === 0 && !length.acceptRisk;
  const picker = (id: string, disabled: boolean) => (
    <LengthPicker id={id} locale={locale} label={t("whatsapp.howLong", locale)} hint={t("whatsapp.howLongHint", locale)}
      value={length} onChange={setLength} maxHours={maxHours} allowNoEnd={unlimited}
      noEndLabel={t("whatsapp.noEnd", locale)} riskLabel={t("whatsapp.noEndRisk", locale)} disabled={disabled} />
  );
  const sast = (iso: string) => new Date(iso).toLocaleString(dateTag(locale), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" });
  const noEnd = (iso: string) => new Date(iso).getUTCFullYear() >= 9000;
  const android = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const normalizedPhone = phoneNumber(phone);
  async function submit(body: unknown) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/whatsapp/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        const errorKeys: Record<string, string> = {
          not_verified: "whatsapp.notVerified", invalid_phone: "whatsapp.invalidPhone",
          rate_limited: "whatsapp.rateLimited", link_replaced: "whatsapp.linkReplaced",
          link_expired: "whatsapp.linkExpired", message_not_verified: "whatsapp.messageNotVerified",
          number_unavailable: "whatsapp.numberUnavailable", risk_needed: "whatsapp.noEndRiskNeeded",
        };
        setMessage(t(errorKeys[result.error] ?? "whatsapp.failed", locale));
        return;
      }
      if (result.challengeId) setChallenge(result);
      else if (body && typeof body === "object" && (body as { action?: string }).action === "finish") {
        // Connected: say so plainly. The form does not come back, which read as "it failed".
        setConnected(challenge?.phone ?? ""); setChallenge(null); router.refresh();
      }
      else { setChallenge(null); setMessage(t("whatsapp.saved", locale)); router.refresh(); }
    } catch { setMessage(t("whatsapp.failed", locale)); }
    finally { setBusy(false); }
  }
  return <Card>
    <CardHeader><CardTitle>{t("whatsapp.yourNumber", locale)}</CardTitle></CardHeader>
    <p className="text-sm text-sand-600">{enabled ? t("whatsapp.explainer", locale) : t("whatsapp.notConfigured", locale)}</p>
    {farmName ? <p className="my-3 text-sm font-medium">{t("whatsapp.selectedFarm", locale)}: {farmName}</p> : null}
    {status ? <>
      <FactList>
        <Fact label={t("whatsapp.linkedFarm", locale)} value={status.farmName} />
        <Fact label={t("whatsapp.phone", locale)} value={`+${status.phone}`} />
        <Fact label={t("whatsapp.notifications", locale)} value={t(status.notifications ? "whatsapp.on" : "whatsapp.off", locale)} />
        <Fact label={t("whatsapp.assistant", locale)} value={t(status.assistant ? "whatsapp.on" : "whatsapp.off", locale)} />
        <Fact label={t("whatsapp.expires", locale)} value={noEnd(status.expiresAt) ? t("whatsapp.noEndShort", locale) : sast(status.expiresAt)} />
        {status.assistant ? <Fact label={t("whatsapp.assistantUntil", locale)} value={noEnd(status.assistantUntil) ? t("whatsapp.noEndYourRisk", locale) : sast(status.assistantUntil)} /> : null}
      </FactList>
      {status.assistant && enabled ? <div className="mt-4 flex flex-col gap-2">
        {picker("wa-hours-now", busy)}
      </div> : null}
      <div className="my-4 flex flex-wrap gap-3">
        {status.assistant && enabled ? <Button disabled={busy || needsRisk || length.hours === null} onClick={() => submit({ action: "authorize", hours: length.hours ?? undefined, acceptRisk: length.acceptRisk })}>{t("whatsapp.allowAgain", locale)}</Button> : null}
        <Button variant="secondary" disabled={busy} onClick={() => submit({ action: "disconnect" })}>{t("whatsapp.disconnect", locale)}</Button>
      </div>
    </> : null}
    {enabled && farmName ? <DialogForm trigger={t(status ? "whatsapp.replace" : "whatsapp.connect", locale)} title={t("whatsapp.connect", locale)} closeLabel={t("ui.close", locale)}>
      {connected !== null ? <div className="flex flex-col gap-2 rounded-xl border border-callout-ok-edge bg-callout-ok-bg p-4" role="status" data-whatsapp-connected="">
        <p className="font-semibold text-callout-ok-ink">{t("whatsapp.connectedTitle", locale)}</p>
        <p className="text-sm text-sand-700">{t("whatsapp.connectedBody", locale).replace("{phone}", connected)}</p>
      </div> : null}
      {connected !== null ? null : <form className="flex flex-col gap-4" onSubmit={event => {
        event.preventDefault();
        if (busy || challenge) return;
        const data = new FormData(event.currentTarget);
        void submit({ action: "begin", phone: data.get("phone"), notifications: data.get("notifications") === "on", assistant: data.get("assistant") === "on" });
      }}>
        <TextField label={t("whatsapp.phone", locale)} name="phone" type="tel" required placeholder="082 123 4567" autoComplete="tel"
          value={phone} onChange={event => setPhone(event.target.value)} disabled={busy || Boolean(challenge)}
          hint={normalizedPhone ? `${t("whatsapp.numberToConnect", locale)}: +${normalizedPhone}` : t("whatsapp.phoneHint", locale)} />
        <Checkbox name="notifications" disabled={busy || Boolean(challenge)} label={t("whatsapp.notificationsConsent", locale)} />
        <Checkbox name="assistant" disabled={busy || Boolean(challenge)} label={t("whatsapp.assistantConsent", locale)} />
        {picker("wa-hours-link", busy || Boolean(challenge))}
        {/* What to do if this phone is ever lost or stolen, said before it is linked (16 Dec 2026). */}
        <p className="rounded-xl bg-callout-warn-bg p-3 text-sm text-callout-warn-ink">{t("whatsapp.stolenNote", locale)}</p>
        <p className="text-sm text-sand-600">{t("whatsapp.privacy", locale)}</p>
        {!challenge ? <Button type="submit" disabled={busy}>{t("whatsapp.begin", locale)}</Button> : null}
        {challenge ? <div className="flex flex-col gap-3" aria-live="polite">
          <p className="font-medium">{t("whatsapp.numberToConnect", locale)}: {challenge.phone}</p>
          <p className="text-sm text-sand-700">{t("whatsapp.verifyInstructions", locale)}</p>
          <p className="text-sm text-sand-700">{t("whatsapp.whichApp", locale)}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {android && androidIntent(challenge, "com.whatsapp") ? <>
              <a href={androidIntent(challenge, "com.whatsapp")!} className={buttonVariants({ variant: "primary" })}>{t("whatsapp.openIn", locale)}</a>
              <a href={androidIntent(challenge, "com.whatsapp.w4b")!} className={buttonVariants({ variant: "secondary" })}>{t("whatsapp.openInBusiness", locale)}</a>
            </> : <a href={challenge.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "primary" })}>{t("whatsapp.open", locale)}</a>}
          </div>
          {challenge.qrSvg ? <div className="flex items-center gap-3 rounded-xl border border-sand-200 p-3">
            <span className="h-[120px] w-[120px] shrink-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: challenge.qrSvg }} />
            <p className="text-sm text-sand-700">{t("whatsapp.scanQr", locale)}</p>
          </div> : null}
          {challenge.text && challenge.to ? <div className="rounded-xl bg-sand-50 p-3 text-sm">
            <p className="text-sand-700">{t("whatsapp.orCopy", locale).replace("{to}", challenge.to)}</p>
            <p className="mt-1 break-all font-mono text-xs text-sand-900">{challenge.text}</p>
            <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => {
              void navigator.clipboard?.writeText(challenge.text ?? "").then(() => setCopied(true)).catch(() => undefined);
            }}>{copied ? t("whatsapp.copied", locale) : t("whatsapp.copy", locale)}</Button>
          </div> : null}
          <Button type="button" disabled={busy || needsRisk} onClick={() => submit({ action: "finish", challengeId: challenge.challengeId, hours: length.hours ?? undefined, acceptRisk: length.acceptRisk })}>{t("whatsapp.finish", locale)}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { setChallenge(null); setMessage(""); setCopied(false); }}>{t("whatsapp.startAgain", locale)}</Button>
        </div> : null}
        {message ? <p role="status">{message}</p> : null}
      </form>}
    </DialogForm> : null}
    <p className="mt-4 text-sm text-sand-600">{t("whatsapp.stop", locale)}</p>
    {message ? <p className="mt-3" role="status">{message}</p> : null}
  </Card>;
}
