-- Read ticks in staff chat, as WhatsApp shows them (16 December 2026).
--
-- The founder asked for the staff chat to follow WhatsApp's layout and rules. A sent message in
-- WhatsApp shows one tick, and two blue ticks once everyone in the conversation has read it. Each
-- member's read position is already kept (chat_members.last_read, moved by chat_mark_read when
-- they open the conversation); the conversation's member list now carries it, so the sender's
-- app can draw the ticks. Nothing else changes: the same members, the same checks, the same
-- grants. A member who joined later counts from where they joined (visible_after).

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
        'read',greatest(m.last_read,m.visible_after)) order by u.name),'[]')
      from public.chat_members m join public.users u on u.id=m.user_id
      where m.conversation_id=c.id and m.removed_at is null and app.chat_staff(u.id,c.farm_id)));
end $$;

revoke all on function public.chat_room(uuid) from public,anon,authenticated,service_role;
grant execute on function public.chat_room(uuid) to authenticated;
comment on function public.chat_room(uuid) is
  'A conversation and its members, each with how far they have read, for read ticks (20261216100000).';
