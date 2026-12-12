/**
 * Assistant chats (20261212100000): the exchanges that share one `ai_interactions.chat_id`.
 *
 * There is no chats table. The list is read from the person's own exchanges, newest first, and
 * a chat is titled by its first question. Exchanges with no chat id (asked before chats, or on
 * WhatsApp) make one more entry, the earlier conversation, which keeps working as it always did.
 *
 * Pure and client-safe: the page reads the rows, this shapes them.
 */

/** The `?chat=` value of the earlier conversation (exchanges with no chat id). */
export const EARLIER_CHAT = "earlier";

/** Which conversation the page shows: one chat, or the earlier conversation. */
export type ChatRef = { kind: "chat"; id: string } | { kind: "earlier" };

export type ChatSummary = {
  /** The chat id, or EARLIER_CHAT. */
  key: string;
  /** The first question asked in it, shortened; null when it had no words (a lost recording). */
  title: string | null;
  /** When it was last used. */
  lastAt: string;
  /** How many exchanges of it were read (at least this many). */
  count: number;
  /** It holds exchanges from WhatsApp. */
  whatsapp: boolean;
};

export type ChatListRow = {
  chat_id: string | null;
  channel: string;
  input_text: string | null;
  created_at: string;
};

/** How many of the person's newest exchanges the chat list is built from. */
export const CHAT_LIST_ROWS = 400;
/** How many chats the list shows. */
export const CHAT_LIST_LIMIT = 40;
/** How many exchanges of one chat the page opens with. */
export const CHAT_THREAD_LIMIT = 60;
const TITLE_CHARS = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `?chat=` value as a conversation, or null for a new chat (missing or not one of ours). */
export function parseChatParam(value: string | string[] | undefined): ChatRef | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  if (raw === EARLIER_CHAT) return { kind: "earlier" };
  return UUID.test(raw) ? { kind: "chat", id: raw.toLowerCase() } : null;
}

/** A chat's title: its first question on one line, cut at a word near TITLE_CHARS. */
export function chatTitle(input: string | null): string | null {
  const line = (input ?? "").replace(/\s+/g, " ").trim();
  if (!line) return null;
  if (line.length <= TITLE_CHARS) return line;
  const cut = line.slice(0, TITLE_CHARS);
  const space = cut.lastIndexOf(" ");
  return (space > TITLE_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd() + "...";
}

/**
 * The chats in `rows` (newest first, as read), most recently used first. A chat's title is the
 * OLDEST of its rows that were read: for a chat longer than the read, that is not its very first
 * question, but it is still one of its own.
 */
export function summariseChats(rows: ChatListRow[], limit = CHAT_LIST_LIMIT): ChatSummary[] {
  const byKey = new Map<string, ChatSummary>();
  for (const row of rows) {
    const key = row.chat_id ?? EARLIER_CHAT;
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, {
        key,
        title: chatTitle(row.input_text),
        lastAt: row.created_at,
        count: 1,
        whatsapp: row.channel === "whatsapp",
      });
      continue;
    }
    seen.count += 1;
    if (row.channel === "whatsapp") seen.whatsapp = true;
    // Newest first, so each later row is older: the title follows it back to the first question.
    if (row.created_at <= seen.lastAt) seen.title = chatTitle(row.input_text) ?? seen.title;
    if (row.created_at > seen.lastAt) seen.lastAt = row.created_at;
  }
  return [...byKey.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0)).slice(0, limit);
}
