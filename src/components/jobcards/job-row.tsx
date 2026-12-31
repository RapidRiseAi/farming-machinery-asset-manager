import { shortDate, todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { jobWords } from "@/lib/job-list";
import { rands } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { LinkRow } from "@/components/ui/link-row";
import { JobStatus } from "@/components/ui/status";
import { keepWords } from "@/components/ui/keep-words";

export type JobRowCard = {
  id: string; type: string; status: string; date_in: string | null; total_cents: number | null;
  reported_problem?: string | null; work_performed?: string | null;
};

/**
 * One job card in a list: which vehicle, what is wrong with it, and whose job it is (30 Dec 2026).
 *
 * It said "Repair, Our team" for every job on the farm, so finding the brakes of the Hilux meant opening them one by one.
 * On a vehicle's own page, `machine` is left out and what is wrong is the title.
 */
export function JobRow({ card, machine, who, showStatus, locale }: {
  card: JobRowCard;
  machine?: string;
  /** Who has it: a person, "You", a company, "Nobody yet"; for a contractor, whose vehicle it is. */
  who?: string | null;
  /** Where the list has no headings that say it. */
  showStatus?: boolean;
  locale: Lang;
}) {
  const kind = t(`jobType.${card.type}`, locale);
  const words = jobWords(card);
  const booked = card.date_in != null && card.date_in > todayLocal() && ["reported", "open"].includes(card.status);
  const sub = machine ? words ?? kind : words ? kind : undefined;
  return (
    <LinkRow
      href={`/jobcards/${card.id}`}
      title={machine ?? (words ? <span className="line-clamp-2">{keepWords(words)}</span> : kind)}
      figure={card.total_cents ? rands(card.total_cents) : undefined}
      sub={sub}
      badges={
        showStatus || card.status === "waiting_parts" ? <JobStatus value={card.status} locale={locale} />
          : booked ? <Badge tone="info">{t("jobview.bookedFor", locale).replace("{date}", shortDate(card.date_in, locale))}</Badge>
            : undefined
      }
      meta={[machine && words ? kind : null, who, card.date_in && !(booked && !showStatus) ? shortDate(card.date_in, locale) : null].filter(Boolean).join(" · ")}
    />
  );
}
