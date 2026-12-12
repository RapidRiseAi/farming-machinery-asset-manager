-- Assistant chats (12 December 2026). The founder: "have the chat as a chat like in ChatGPT, I
-- want to be able to have multiple chats with context".
--
-- A chat is the exchanges that share one chat_id. There is no chats table: the id is made when a
-- chat starts, every exchange asked in it carries it, the list of chats is read from the person's
-- own exchanges, and a chat's title is its first question. So a chat is as private as the
-- exchanges it is made of (ai_interactions_sel: the person's own rows only), it is erased with
-- them (the POPIA erasure clears the row), and no second record of what was asked exists to fence,
-- gate or export.
--
-- The assistant's memory of the conversation (agent.ts recentExchanges) reads the exchanges of the
-- SAME chat, so a new chat starts fresh and an old one picks up where it stopped. An exchange from
-- before chats, or one from WhatsApp, has no chat_id: the app shows them together as one earlier
-- conversation, and WhatsApp keeps its twenty-minute memory.
--
-- The id comes from the person's browser. It is only a label on that person's own rows: another
-- person's chat id used here files this person's exchange under a label only they can read back.

alter table public.ai_interactions add column if not exists chat_id uuid;

comment on column public.ai_interactions.chat_id is
  'The assistant chat this exchange belongs to (20261212100000). Null: asked before chats, or on WhatsApp.';

-- The chat list and a chat's own exchanges are both "this person, this business, newest first".
create index if not exists ai_interactions_chat_idx
  on public.ai_interactions (user_id, farm_id, chat_id, created_at desc)
  where deleted_at is null;
