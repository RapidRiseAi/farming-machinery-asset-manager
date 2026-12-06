/**
 * Warranty + licence expiry status, the client/server mirror of the SQL helpers in
 * `0263_expiry_notifications.sql` (app.expiry_status_of / app.worse_expiry), so the UI
 * badges and the notification engine always agree.
 *
 * Status:
 *   - "expired" , the date is in the past (or the hours meter has passed the limit)
 *   - "expiring", within `leadDays` of expiry (or within `leadHours` of the hours limit)
 *   - "ok"      , comfortably in date
 *   - null      , no expiry recorded on this basis
 */
import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";

export type ExpiryStatus = "ok" | "expiring" | "expired";

export const DEFAULT_WARRANTY_LEAD_DAYS = 30;
export const DEFAULT_WARRANTY_HOURS_LEAD = 50;
export const DEFAULT_LICENCE_LEAD_DAYS = 30;

const todayYmd = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

/** Add `days` to today, returned as a YYYY-MM-DD string (UTC, dates are date-only). */
function addDaysYmd(days: number, now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Status of a date-based expiry (warranty date, licence date). */
export function dateExpiryStatus(
  expiry: string | null | undefined,
  leadDays = DEFAULT_LICENCE_LEAD_DAYS,
  // The moment "today" is decided at: the caller's clock (a dashboard's own now), else the real one.
  now: Date = new Date(),
): ExpiryStatus | null {
  if (!expiry) return null;
  const day = expiry.slice(0, 10);
  const today = todayYmd(now);
  if (day < today) return "expired";
  if (day <= addDaysYmd(Math.max(0, leadDays), now)) return "expiring";
  return "ok";
}

/** Status of an hours-based warranty limit vs the current meter reading. */
function hoursExpiryStatus(
  current: number | null | undefined,
  limit: number | null | undefined,
  leadHours = DEFAULT_WARRANTY_HOURS_LEAD
): ExpiryStatus | null {
  if (limit == null || current == null) return null;
  if (current >= limit) return "expired";
  if (current >= limit - Math.max(0, leadHours)) return "expiring";
  return "ok";
}

/** The more severe of two statuses (null = no signal on that basis). */
function worseExpiry(a: ExpiryStatus | null, b: ExpiryStatus | null): ExpiryStatus | null {
  if (a === "expired" || b === "expired") return "expired";
  if (a === "expiring" || b === "expiring") return "expiring";
  if (a === "ok" || b === "ok") return "ok";
  return null;
}

/** Combined warranty status from the date basis and (hours meters only) the hours basis. */
export function warrantyStatus(m: {
  warranty_expiry_date: string | null;
  warranty_expiry_hours: number | null;
  meter_type: string;
  current_reading: number | null;
}, leadDays = DEFAULT_WARRANTY_LEAD_DAYS, leadHours = DEFAULT_WARRANTY_HOURS_LEAD, now: Date = new Date()): ExpiryStatus | null {
  const byDate = dateExpiryStatus(m.warranty_expiry_date, leadDays, now);
  const byHours = m.meter_type === "hours"
    ? hoursExpiryStatus(m.current_reading, m.warranty_expiry_hours, leadHours)
    : null;
  return worseExpiry(byDate, byHours);
}

/** How long an ended warranty stays on the lists that ask for attention. */
export const WARRANTY_ENDED_SHOWN_DAYS = 30;

/**
 * A warranty on a "needs attention" list: ending soon, or ended within the last
 * WARRANTY_ENDED_SHOWN_DAYS (or the last `leadHours` of meter), else null.
 *
 * An expired licence must be renewed, so it stays listed until it is. An ended warranty is a
 * fact with nothing left to do: on 6 Dec 2026 a tractor's warranty that ended in March 2022
 * led the dashboard's "Needs your attention" and "Expiring papers", above a licence that
 * really had lapsed. The machine page and the packs still show every warranty as it is.
 */
export function warrantyNeedsAttention(m: {
  warranty_expiry_date: string | null;
  warranty_expiry_hours: number | null;
  meter_type: string;
  current_reading: number | null;
}, now: Date = new Date(), leadDays = DEFAULT_WARRANTY_LEAD_DAYS, leadHours = DEFAULT_WARRANTY_HOURS_LEAD): "expiring" | "expired" | null {
  const st = warrantyStatus(m, leadDays, leadHours, now);
  if (st === "expiring") return st;
  if (st !== "expired") return null;
  const byDate = dateExpiryStatus(m.warranty_expiry_date, leadDays, now);
  if (byDate === "expired") {
    // Ended by date: listed for a while after, never again.
    return (m.warranty_expiry_date ?? "").slice(0, 10) >= addDaysYmd(-WARRANTY_ENDED_SHOWN_DAYS, now) ? "expired" : null;
  }
  // Ended by hours (the date has not passed, or there is none): listed while the meter is
  // still within `leadHours` past the limit.
  const over = m.current_reading != null && m.warranty_expiry_hours != null ? m.current_reading - m.warranty_expiry_hours : null;
  return over != null && over <= Math.max(0, leadHours) ? "expired" : null;
}

/** Badge tone (maps to the traffic-light status colours used across the kit). */
export function expiryTone(s: ExpiryStatus | null): "ok" | "warning" | "danger" | "neutral" {
  if (s === "expired") return "danger";
  if (s === "expiring") return "warning";
  if (s === "ok") return "ok";
  return "neutral";
}

/** Localised label for a status. */
export function expiryLabel(s: ExpiryStatus | null, locale: Lang): string {
  if (s == null) return t("compliance.statusNone", locale);
  return t(`compliance.status.${s}`, locale);
}

export const LICENCE_TYPES = [
  "vehicle_licence",
  "roadworthy",
  "permit",
  "crossborder",
  "insurance",
  "cof",
  "operator_card",
  "dangerous_goods",
  "abnormal_load",
  "operating_licence",
  "other",
] as const;

export function licenceTypeLabel(type: string, locale: Lang): string {
  return t(`licenceType.${type}`, locale);
}
