"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LengthPicker, describeHours, type Length } from "./length-picker";

/**
 * The owner sets the longest a team member's WhatsApp may answer (20261216150000, the founder: "the
 * main user must be able to decide what the max is for the employee accounts"). The standard is a
 * month; "no limit" is the business's own risk, accepted in so many words and kept with who and when.
 * Lowering it shortens the team's current windows at once.
 */
export function TeamLimitCard({ locale, farmId, staffMaxHours, staffRiskAt }: {
  locale: Lang; farmId: string; staffMaxHours: number | null; staffRiskAt: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState<Length>({ hours: staffMaxHours, acceptRisk: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const current = staffMaxHours === 0
    ? t("whatsapp.teamNoLimitSince", locale).replace("{date}", staffRiskAt ? new Date(staffRiskAt).toLocaleDateString(locale.startsWith("af") ? "af-ZA" : "en-ZA", { timeZone: "Africa/Johannesburg" }) : "")
    : describeHours(staffMaxHours, locale);
  async function save() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/whatsapp/link", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "policy", farmId, hours: value.hours, acceptRisk: value.acceptRisk }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setMessage(t(result.error === "risk_needed" ? "whatsapp.noEndRiskNeeded" : "whatsapp.failed", locale)); return; }
      setMessage(t("whatsapp.teamSaved", locale)); router.refresh();
    } catch { setMessage(t("whatsapp.failed", locale)); }
    finally { setBusy(false); }
  }
  return (
    <Card id="whatsapp-team">
      <CardHeader><CardTitle>{t("whatsapp.teamTitle", locale)}</CardTitle></CardHeader>
      <p className="text-sm text-sand-600">{t("whatsapp.teamWhy", locale)}</p>
      <p className="mt-2 text-sm font-medium text-ink">{t("whatsapp.teamNow", locale).replace("{limit}", current)}</p>
      <div className="mt-3">
        <LengthPicker id="wa-team-limit" locale={locale} label={t("whatsapp.teamLongest", locale)} value={value} onChange={setValue}
          maxHours={8760} allowNoEnd noEndLabel={t("whatsapp.teamNoLimit", locale)} riskLabel={t("whatsapp.teamNoLimitRisk", locale)}
          standard={t("whatsapp.teamStandard", locale)} disabled={busy} />
      </div>
      <div className="mt-3">
        <Button disabled={busy || (value.hours === 0 && !value.acceptRisk) || (value.hours !== null && value.hours < 0)} onClick={() => void save()}>
          {t("whatsapp.teamSave", locale)}
        </Button>
      </div>
      {message ? <p className="mt-3 text-sm" role="status">{message}</p> : null}
    </Card>
  );
}
