-- Delivered ticks in staff chat, as WhatsApp shows them (16 December 2026, the founder: "the same
-- double tick and green ticks to show when a message is delivered and read in the fleetwise chat").
--
-- One tick: sent. Two grey ticks: it has reached everyone's phone. Two green ticks: everyone read it.
-- Read was already kept (chat_members.last_read, 20261216100000). Delivered is new: a member's
-- delivered position moves to the newest message of each of their conversations whenever their
-- FLEETWISE comes to the front (any page), when they open their chats, and when a chat notification
-- reaches their phone (the service worker reports it). public.chat_mark_delivered moves only the
-- caller's own positions, never past what is published, never back.

alter table public.chat_members add column if not exists delivered_seq bigint not null default 0;

create or replace function public.chat_mark_delivered() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if auth.uid() is null or auth.jwt()->>'fw_channel' = 'whatsapp' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.chat_members m
     set delivered_seq = x.edge
    from (select mm.conversation_id,
                 coalesce((select max(msg.sequence) from public.chat_messages msg
                            where msg.conversation_id = mm.conversation_id and msg.published_at is not null), 0) as edge
            from public.chat_members mm
           where mm.user_id = auth.uid() and mm.removed_at is null) x
   where m.conversation_id = x.conversation_id and m.user_id = auth.uid() and m.removed_at is null
     and m.delivered_seq < x.edge;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.chat_mark_delivered() from public, anon, service_role;
grant execute on function public.chat_mark_delivered() to authenticated;
comment on function public.chat_mark_delivered() is
  'Marks the newest message of each of the caller''s conversations as delivered to them, for '
  'delivered ticks (20261216160000).';

create or replace function public.chat_room(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.chat_conversations;
begin
  select * into c from public.chat_conversations where id=p_conversation;
  if not found or not app.chat_can_read(c.id) then raise exception 'forbidden' using errcode='42501'; end if;
  perform app.require_open_farm(c.farm_id,false);
  return jsonb_build_object('id',c.id,'farm_id',c.farm_id,'title',c.title,'kind',c.kind,
    'can_write',app.farm_billing_gate(c.farm_id)='ok' and app.chat_staff(auth.uid(),c.farm_id),
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',u.name,'admin',m.is_admin,
        'read',greatest(m.last_read,m.visible_after),
        'delivered',greatest(m.delivered_seq,m.last_read,m.visible_after)) order by u.name),'[]')
      from public.chat_members m join public.users u on u.id=m.user_id
      where m.conversation_id=c.id and m.removed_at is null and app.chat_staff(u.id,c.farm_id)));
end $$;
revoke all on function public.chat_room(uuid) from public,anon,authenticated,service_role;
grant execute on function public.chat_room(uuid) to authenticated;
comment on function public.chat_room(uuid) is
  'A conversation and its members, each with how far they have read and received, for read and '
  'delivered ticks (20261216160000).';
