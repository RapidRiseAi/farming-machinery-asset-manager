-- The last message under each conversation, as WhatsApp shows it (29 Dec 2026, open request 48): every direct
-- conversation said only "Direct message" under its name.
--
-- Only what this reader may open. The members' own rule (`app.chat_message_readable`) is a range here, not a call per
-- message: a conversation is in the list only when `app.chat_can_read` allows it, and somebody added to a group later
-- starts after `visible_after`, so the line sent before they joined is never shown to them.
create or replace function public.chat_list(p_farm uuid,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not (app.chat_staff(auth.uid(),p_farm) or app.chat_support(p_farm)) or not app.chat_ready(p_farm) then
    raise exception 'forbidden' using errcode='42501'; end if;
  perform app.require_open_farm(p_farm,false);
  return (select coalesce(jsonb_agg(r order by r.updated_at desc,r.id),'[]') from (
    select c.id,c.title,c.kind,c.updated_at,
      (select coalesce(jsonb_agg(u.name order by u.name),'[]') from public.chat_members cm join public.users u on u.id=cm.user_id
        where cm.conversation_id=c.id and cm.removed_at is null and cm.user_id<>auth.uid()) as people,
      (select count(*) from public.chat_messages x join public.chat_members m on m.conversation_id=x.conversation_id
        where x.conversation_id=c.id and m.user_id=auth.uid() and m.removed_at is null
          and x.sequence>greatest(m.last_read,m.visible_after) and x.published_at is not null
          and x.sender_id<>auth.uid() and x.deleted_at is null) as unread,
      (select jsonb_build_object(
          'text',case when x.deleted_at is null then left(x.body,140) else '' end,
          'deleted',x.deleted_at is not null,
          'mine',x.sender_id=auth.uid(),
          'by',(select u.name from public.users u where u.id=x.sender_id),
          'file',case when x.deleted_at is null then
            (select a.media_class from public.chat_attachments a where a.message_id=x.id order by a.id limit 1) end)
        from public.chat_messages x
        where x.conversation_id=c.id and x.published_at is not null
          and x.sequence>coalesce((select m.visible_after from public.chat_members m
            where m.conversation_id=c.id and m.user_id=auth.uid() and m.removed_at is null),0)
        order by x.sequence desc limit 1) as last
    from public.chat_conversations c where c.farm_id=p_farm and app.chat_can_read(c.id)
    order by c.updated_at desc,c.id limit 50 offset greatest(0,least(coalesce(p_offset,0),100000))) r);
end $$;
comment on function public.chat_list(uuid,integer) is
  'Conversations this person may read, newest first, with unread counts and the last message they may see (20261229090000).';
