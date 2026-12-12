import assert from "node:assert/strict";
import { test } from "node:test";
import { EARLIER_CHAT, chatTitle, parseChatParam, summariseChats, type ChatListRow } from "./chats";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

test("the ?chat= value: a chat id, the earlier conversation, or a new chat", () => {
  assert.deepEqual(parseChatParam(A), { kind: "chat", id: A });
  assert.deepEqual(parseChatParam(A.toUpperCase()), { kind: "chat", id: A });
  assert.deepEqual(parseChatParam(EARLIER_CHAT), { kind: "earlier" });
  assert.deepEqual(parseChatParam([B, A]), { kind: "chat", id: B });
  assert.equal(parseChatParam(undefined), null);
  assert.equal(parseChatParam(""), null);
  assert.equal(parseChatParam("not-a-chat"), null);
  assert.equal(parseChatParam(A + "x"), null);
});

test("a chat's title is its question on one line, cut at a word", () => {
  assert.equal(chatTitle("  When is the\n John Deere due? "), "When is the John Deere due?");
  assert.equal(chatTitle(null), null);
  assert.equal(chatTitle("   "), null);
  const long = "How much diesel did the Massey Ferguson use last month compared with the month before that one";
  const title = chatTitle(long)!;
  assert.ok(title.endsWith("..."));
  assert.ok(title.length <= 63, title);
  assert.ok(long.startsWith(title.slice(0, -3)), title);
  assert.ok(!title.slice(0, -3).endsWith(" "), "cut at a word, not before a space");
});

test("chats are grouped by id, titled by their first question, newest first", () => {
  // As read: newest first.
  const rows: ChatListRow[] = [
    { chat_id: A, channel: "typed", input_text: "and last month?", created_at: "2026-12-12T09:05:00Z" },
    { chat_id: null, channel: "whatsapp", input_text: "fault on bakkie", created_at: "2026-12-12T08:00:00Z" },
    { chat_id: B, channel: "voice", input_text: "log 4323 hours", created_at: "2026-12-11T10:00:00Z" },
    { chat_id: A, channel: "typed", input_text: "Diesel used this month?", created_at: "2026-12-12T09:00:00Z" },
    { chat_id: null, channel: "typed", input_text: "when is the tractor due", created_at: "2026-12-01T07:00:00Z" },
  ];
  const chats = summariseChats(rows);
  assert.deepEqual(chats.map((c) => c.key), [A, EARLIER_CHAT, B]);
  assert.equal(chats[0].title, "Diesel used this month?", "the first question, not the latest");
  assert.equal(chats[0].lastAt, "2026-12-12T09:05:00Z");
  assert.equal(chats[0].count, 2);
  assert.equal(chats[1].title, "when is the tractor due");
  assert.equal(chats[1].whatsapp, true);
  assert.equal(chats[2].whatsapp, false);
});

test("an exchange with no words keeps the title found so far", () => {
  const chats = summariseChats([
    { chat_id: A, channel: "typed", input_text: "second", created_at: "2026-12-12T09:05:00Z" },
    { chat_id: A, channel: "voice", input_text: null, created_at: "2026-12-12T09:00:00Z" },
  ]);
  assert.equal(chats[0].title, "second");
});

test("the list is cut to its limit, most recent kept", () => {
  const rows: ChatListRow[] = Array.from({ length: 5 }, (_, i) => ({
    chat_id: `cccccccc-0000-4000-8000-00000000000${i}`,
    channel: "typed",
    input_text: `q${i}`,
    created_at: `2026-12-0${i + 1}T00:00:00Z`,
  }));
  const chats = summariseChats(rows, 2);
  assert.deepEqual(chats.map((c) => c.title), ["q4", "q3"]);
});
