import type { ChatMessage } from "@/lib/chat/protocol";

/**
 * How a conversation is laid out (7 Dec 2026): a divider when the day changes, and messages
 * from one person in a row grouped into a run, so the name and initials show once per run
 * instead of on every message. Pure, so the rules are tested without a browser.
 *
 * Days are decided in South Africa, like every other date in FLEETWISE, so a message sent at
 * 01:00 SAST is under that day for everyone, whatever the device's clock says.
 */
const ZONE = "Africa/Johannesburg";
/** A new run starts after this long a pause, even from the same person. */
export const RUN_GAP_MS = 5 * 60 * 1000;

const KEY = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The SAST calendar day of an instant, as YYYY-MM-DD. */
export function chatDayKey(iso: string | Date): string {
  return KEY.format(typeof iso === "string" ? new Date(iso) : iso);
}

export type ChatRow = { message: ChatMessage; newDay: boolean; startsRun: boolean; endsRun: boolean };

export function chatRows(messages: ChatMessage[]): ChatRow[] {
  const days = messages.map((m) => chatDayKey(m.published_at));
  const starts = messages.map((m, i) => {
    if (i === 0) return true;
    const prev = messages[i - 1];
    return (
      prev.sender_id !== m.sender_id ||
      days[i] !== days[i - 1] ||
      new Date(m.published_at).getTime() - new Date(prev.published_at).getTime() > RUN_GAP_MS
    );
  });
  return messages.map((message, i) => ({
    message,
    newDay: i === 0 || days[i] !== days[i - 1],
    startsRun: starts[i],
    endsRun: i === messages.length - 1 || starts[i + 1],
  }));
}

/** "Today", "Yesterday", the weekday within a week, else the date (with the year if not this one). */
export function chatDayLabel(day: string, now: Date, lang: string, words: { today: string; yesterday: string }): string {
  const today = chatDayKey(now);
  if (day === today) return words.today;
  const [y, m, d] = day.split("-").map(Number);
  // Noon UTC on that day is the same calendar day in SAST (UTC+2), and keeps the arithmetic
  // clear of midnight on either side.
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  const [ty, tm, td] = today.split("-").map(Number);
  const days = Math.round((Date.UTC(ty, tm - 1, td, 12) - at.getTime()) / 86_400_000);
  if (days === 1) return words.yesterday;
  const opts: Intl.DateTimeFormatOptions =
    days > 1 && days < 7
      ? { timeZone: ZONE, weekday: "long" }
      : { timeZone: ZONE, weekday: "short", day: "numeric", month: "long", ...(y !== ty ? { year: "numeric" } : {}) };
  return new Intl.DateTimeFormat(lang, opts).format(at);
}

/** The time a message was sent, 24-hour, in SAST. */
export function chatTime(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/**
 * WhatsApp's ticks (16 Dec 2026): a sent message shows one tick, and two blue ticks once every
 * other member has read up to it. A conversation with nobody else in it never reads as read.
 */
/** Two grey ticks: the message has reached every other member's FLEETWISE (20261216160000). */
export function deliveredToEveryone(sequence: number, members: { id: string; delivered?: number; read?: number }[], sender: string): boolean {
  const others = members.filter((m) => m.id !== sender);
  return others.length > 0 && others.every((m) => Math.max(m.delivered ?? 0, m.read ?? 0) >= sequence);
}

export function readByEveryone(sequence: number, members: { id: string; read?: number }[], sender: string): boolean {
  const others = members.filter((m) => m.id !== sender);
  return others.length > 0 && others.every((m) => (m.read ?? 0) >= sequence);
}
