import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { CompleteExport } from "@/components/export/complete-export";
import type { FarmLifecycle } from "@/lib/billing/service";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { downloadLabels } from "@/lib/interaction-labels";

/**
 * The records of a business that is stopped: nothing is gone, who may still take them, until when, and the download
 * (decisions 38 and 41, 20261115120000). Said from the lifecycle the database answers, so the screen and the rule cannot
 * disagree: the owner alone, for 90 days; after that nobody, until it is paid or started again.
 *
 * It says "download" and not "read": every page of the app leads back to the stopped page, so the copy is how the owner
 * reads them (31 Dec 2026).
 */
export function RecordsCard({ life, isOwner, farmId, locale }: { life: FarmLifecycle | null; isOwner: boolean; farmId: string; locale: Lang }) {
  const mine = mayExport(life, isOwner);
  const last = life?.retrieval_ends_on ? shortDate(life.retrieval_ends_on, locale) : null;
  const over = life?.state === "closed" && life.reason !== "rapid_rise" && last !== null;
  const line = over ? t("lifecycle.readingEnded", locale).replace("{date}", last)
    : !mine ? t("lifecycle.staffOwnerOnly", locale)
      : life?.state === "retrieval" && last ? t("lifecycle.ownerUntil", locale).replace("{date}", last) : null;
  return (
    <Card>
      <CardHeader><CardTitle>{t("exportJob.title", locale)}</CardTitle></CardHeader>
      <p className="text-sm text-ink">{t("gate.dataSafe", locale)}</p>
      {line ? <p className={cn("mt-2 text-sm font-medium", over ? "text-status-overdue" : "text-ink")}>{line}</p> : null}
      {mine ? (
        <div className="mt-4 border-t border-edge-soft pt-4">
          <CompleteExport farmId={farmId} locale={locale} labels={downloadLabels(locale)} quiet />
        </div>
      ) : null}
    </Card>
  );
}

/** May this person export the records now: the owner, while reading is open. */
export function mayExport(life: FarmLifecycle | null, isOwner: boolean): boolean {
  if (!life) return isOwner;
  if (life.state === "active" || life.state === "grace") return true;
  if (life.state === "pending") return false;
  if (!isOwner) return false;
  return life.state === "retrieval" || life.reason === "rapid_rise";
}
