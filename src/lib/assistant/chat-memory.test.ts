import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_MEMORY_EXCHANGES, recentExchanges } from "./agent";
import type { AssistantContext } from "./context";

/** A stand-in query builder that records every filter and answers with `rows`. */
function recorder(rows: Array<{ input_text: string | null; response_text: string | null }>) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["from", "select", "eq", "is", "gte", "in", "not", "order", "limit"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => void) => resolve({ data: rows, error: null });
  return { calls, supabase: builder };
}

function context(supabase: unknown, chatId?: string): AssistantContext {
  return {
    profile: { id: "dddddddd-0000-4000-8000-000000000001" },
    farmId: "eeeeeeee-0000-4000-8000-000000000001",
    role: "owner",
    chatId,
    supabase,
  } as unknown as AssistantContext;
}

test("in a chat, the memory is that chat's own exchanges, however old", async () => {
  const chat = "aaaaaaaa-0000-4000-8000-000000000001";
  const { calls, supabase } = recorder([
    { input_text: "and last month?", response_text: "R 4 100" },
    { input_text: "Diesel this month?", response_text: "R 3 900" },
  ]);
  const history = await recentExchanges(context(supabase, chat));
  assert.ok(calls.some(([name, column, value]) => name === "eq" && column === "chat_id" && value === chat));
  assert.ok(!calls.some(([name]) => name === "gte"), "no twenty-minute window inside a chat");
  assert.ok(calls.some(([name, n]) => name === "limit" && n === CHAT_MEMORY_EXCHANGES));
  assert.deepEqual(history.map((h) => h.user), ["Diesel this month?", "and last month?"], "oldest first");
});

test("without a chat (WhatsApp, the earlier conversation), only unfiled exchanges of the last twenty minutes", async () => {
  const { calls, supabase } = recorder([]);
  await recentExchanges(context(supabase));
  assert.ok(calls.some(([name, column, value]) => name === "is" && column === "chat_id" && value === null));
  assert.ok(calls.some(([name, column]) => name === "gte" && column === "created_at"));
  assert.ok(!calls.some(([name, column]) => name === "eq" && column === "chat_id"));
  assert.ok(calls.some(([name, n]) => name === "limit" && n === 3));
});

test("the memory is always the person's own, on this business", async () => {
  for (const chatId of [undefined, "aaaaaaaa-0000-4000-8000-000000000001"]) {
    const { calls, supabase } = recorder([]);
    await recentExchanges(context(supabase, chatId));
    assert.ok(calls.some(([name, column, value]) => name === "eq" && column === "user_id" && value === "dddddddd-0000-4000-8000-000000000001"));
    assert.ok(calls.some(([name, column, value]) => name === "eq" && column === "farm_id" && value === "eeeeeeee-0000-4000-8000-000000000001"));
  }
});
