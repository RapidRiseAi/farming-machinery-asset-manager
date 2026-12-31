import { t, type Lang } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { isWeekdays } from "@/lib/support/sla";
import { Badge, StatusBadge, type StatusLook } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { fill } from "@/lib/fill";
import { ContactButtons } from "@/components/contact-buttons";
import { keepWords } from "@/components/ui/keep-words";

/**
 * Pieces the customer's help pages and Rapid Rise's support desk share. Server components:
 * no state, nothing to attach.
 */

export type SupportContact = {
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  timezone: string | null;
  opens_at: string | null;
  closes_at: string | null;
  same_day_cutoff: string | null;
  next_day_due: string | null;
  working_days: number[] | null;
};

/** "Weekdays, 09:00 to 17:00, South African time" from the support settings row. */
export function hoursLine(c: SupportContact | null, locale: Lang): string {
  const opens = c?.opens_at ?? "09:00";
  const closes = c?.closes_at ?? "17:00";
  const days = c?.working_days?.length ? c.working_days.map(Number) : [1, 2, 3, 4, 5];
  const dayWords = isWeekdays(days)
    ? t("support.weekdays", locale)
    : days
        .slice()
        .sort((a, b) => a - b)
        .map((d) => t(`support.day.d${d}`, locale))
        .join(", ");
  return fill(t("support.hoursLine", locale), { days: dayWords, opens, closes });
}

/** When somebody hears from us. */
export const promiseLine = (locale: Lang): string => t("support.promiseLine", locale);

/**
 * How to reach a person. Phone and WhatsApp appear only once Rapid Rise has confirmed and
 * entered them (support settings); until then email, this app and the hours.
 */
export function ContactCard({ contact, fallbackEmail, locale }: { contact: SupportContact | null; fallbackEmail: string; locale: Lang }) {
  const email = contact?.email || fallbackEmail;
  return (
    <Card>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0 text-sm">
          <CardTitle>{t("support.contactTitle", locale)}</CardTitle>
          <p className="mt-1 text-ink">{hoursLine(contact, locale)} {t("support.holidaysClosed", locale)}</p>
          <p className="mt-1 text-ink-muted">{promiseLine(locale)}</p>
          {/* The address and the number as words too: on a computer without a mail program the button opens nothing. */}
          <p className="mt-1 break-words text-ink-muted">{keepWords([email, contact?.phone, contact?.whatsapp !== contact?.phone ? contact?.whatsapp : null].filter(Boolean).join(" · "))}</p>
        </div>
        <ContactButtons phone={contact?.phone} whatsapp={contact?.whatsapp} email={email} locale={locale} />
      </div>
    </Card>
  );
}

/** A case's state, the same shape and colour for the customer and for Rapid Rise; the words differ. */
const CASE_LOOK: Record<string, StatusLook> = {
  open: { tone: "info", shape: "ring" },
  waiting: { tone: "warning", shape: "half" },
  resolved: { tone: "ok", shape: "check" },
  closed: { tone: "neutral", shape: "dash" },
};
const CUSTOMER_WORD: Record<string, string> = { open: "help.statusOpen", waiting: "help.statusWaiting", resolved: "help.statusResolved", closed: "help.statusClosed" };

export function CustomerStatusBadge({ status, locale }: { status: string; locale: Lang }) {
  const state = status in CASE_LOOK ? status : "open";
  return <StatusBadge {...CASE_LOOK[state]} label={t(CUSTOMER_WORD[state], locale)} />;
}

export function StaffStatusBadge({ status, locale }: { status: string; locale: Lang }) {
  const state = status in CASE_LOOK ? status : "open";
  return <StatusBadge {...CASE_LOOK[state]} label={t(`support.status.${state}`, locale)} />;
}

export type ThreadMessage = {
  id: string;
  author_kind: "customer" | "staff" | "system";
  author_name?: string | null;
  visibility?: "public" | "internal";
  channel?: string | null;
  mine?: boolean;
  body: string;
  created_at: string;
  emailed_at?: string | null;
  email_error?: string | null;
};

/**
 * One conversation, oldest first. `staffView` shows internal notes (marked), the channel a
 * logged conversation came by, the staff member's name and whether the reply email went.
 * The customer's view names Rapid Rise as FLEETWISE support and never a staff member.
 */
export function MessageThread({ messages, locale, staffView = false }: { messages: ThreadMessage[]; locale: Lang; staffView?: boolean }) {
  return (
    <ol className="flex flex-col gap-3">
      {messages.map((m) => {
        const internal = m.visibility === "internal";
        const staff = m.author_kind !== "customer";
        const who = staff
          ? staffView
            ? m.author_name || t("support.authorStaff", locale)
            : t("support.authorStaff", locale)
          : m.mine
            ? t("support.authorYou", locale)
            : m.author_name || t("support.authorCustomer", locale);
        return (
          <li
            key={m.id}
            className={cn(
              "rounded-xl border p-3 sm:p-4",
              internal
                ? "border-callout-warn-edge bg-callout-warn-bg"
                : staff
                  ? "border-sand-200 bg-surface"
                  : "border-sand-200 bg-surface-hover",
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sand-600">
              <span className="font-semibold text-ink">{who}</span>
              {internal ? <Badge tone="warning">{t("support.internalNote", locale)}</Badge> : null}
              {staffView && m.channel && m.channel !== "in_app" ? (
                <Badge tone="info">{t(`support.channel.${m.channel}`, locale)}</Badge>
              ) : null}
              <span>{dateTime(m.created_at, locale)}</span>
            </div>
            <p className={cn("mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed", internal ? "text-callout-warn-ink" : "text-ink")}>{m.body}</p>
            {staffView && m.author_kind === "staff" && !internal ? (
              <p className="mt-2 text-xs text-sand-600">
                {m.emailed_at
                  ? fill(t("support.emailedAt", locale), { when: dateTime(m.emailed_at, locale) })
                  : m.email_error
                    ? fill(t("support.emailFailed", locale), { reason: m.email_error })
                    : t("support.emailPending", locale)}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
