"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t, localeOf, type Lang } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { CHAT_BODY, CHAT_PAGE, draftKey, readDraft, mergeMessages, type Draft, type ChatRoom, type ChatMessage, type ChatAttachment } from "@/lib/chat/protocol";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input, controlBase } from "@/components/ui/input";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import Link from "next/link";
import { Photo } from "@/components/ui/photo";
import { cn } from "@/components/ui/cn";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChatIcon, DocumentsIcon, DoubleCheckIcon, SearchIcon, SettingsIcon } from "@/components/ui/icons";
import { UploadField } from "@/components/upload/upload-field";
import { ChatAvatar, chatRequest, PeoplePicker, personTone, TaskState, useChatTask } from "./shared";
import { MessageBar } from "./message-bar";
import { chatDayKey, chatDayLabel, chatRows, chatTime, readByEveryone } from "./timeline";

/**
 * A file in a message, shown the way WhatsApp shows it (16 Dec 2026): a photo as the picture, a
 * voice note as a player, a PDF as a document row to open. Until then every file was a "Load
 * attachment" button. Files are fetched with the person's own session (chat-files is private),
 * when they come into view, and kept as a local object URL.
 */
function Attachment({file,locale,mine}:{file:ChatAttachment;locale:Lang;mine:boolean}) {
  const [url,setUrl]=useState<string|null>(null),task=useChatTask(),box=useRef<HTMLDivElement>(null);
  const {run}=task;
  // Photos and voice notes load by themselves (both are size-capped on upload, limits.ts); a PDF on a tap.
  const auto=file.media_class!=="pdf";
  const load=useCallback(()=>run(async()=>{
    const result=await createClient().storage.from("chat-files").download(file.storage_path);
    if(result.error||!result.data)throw new Error("chat-file");
    setUrl(URL.createObjectURL(result.data));
  }),[run,file.storage_path]);
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  useEffect(()=>{
    if(!auto||url)return;
    const el=box.current;
    if(!el||typeof IntersectionObserver==="undefined"){void load();return;}
    const seen=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){seen.disconnect();void load();}},{rootMargin:"300px"});
    seen.observe(el);
    return()=>seen.disconnect();
  },[auto,url,load]);
  const size=`${Math.max(1,Math.ceil(file.bytes/1000))} kB`;
  const retry=<Button size="sm" variant="secondary" loading={task.busy} onClick={()=>void load()}>{t("chat.openFile",locale)}</Button>;
  return <div ref={box} className="mt-1 flex min-w-0 flex-col gap-1.5">
    {file.media_class==="photo"?(
      url?<a href={url} target="_blank" rel="noreferrer" className="focus-ring block overflow-hidden rounded-xl">
        <Photo src={url} alt={t("chat.photoDocument",locale)} size="card" priority className="max-h-72 w-[240px] max-w-full sm:w-[280px]" imgClassName="h-full w-full object-cover"/>
      </a>:task.error?retry:<div aria-busy className={`h-44 w-[240px] max-w-full animate-pulse rounded-xl ${mine?"bg-white/20":"bg-surface-sunken"}`}/>
    ):file.media_class==="voice"?(
      url?<audio controls preload="metadata" src={url} className="h-10 w-[260px] max-w-full" aria-label={t("chat.voice",locale)}/>
        :task.error?retry:<div aria-busy className={`h-10 w-[240px] max-w-full animate-pulse rounded-full ${mine?"bg-white/20":"bg-surface-sunken"}`}/>
    ):(
      <div className={`flex items-center gap-3 rounded-xl p-2.5 ${mine?"bg-white/15":"bg-surface-sunken"}`}>
        <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-lg text-xl ${mine?"bg-white/20":"bg-surface"}`}><DocumentsIcon/></span>
        <span className="min-w-0 flex-1 text-sm"><span className="block font-semibold">PDF</span><span className="block text-xs opacity-80">{size}</span></span>
        {url?<a href={url} target="_blank" rel="noreferrer" className="text-sm font-semibold underline underline-offset-2">{t("chat.viewFile",locale)}</a>
          :<Button size="sm" variant="secondary" loading={task.busy} onClick={()=>void load()}>{t("chat.openFile",locale)}</Button>}
      </div>
    )}
    <TaskState {...task} locale={locale}/>
  </div>;
}
function Manage({room,locale,onChange}:{room:ChatRoom;locale:Lang;onChange:()=>Promise<void>}) {
  const [title,setTitle]=useState(room.title),[people,setPeople]=useState<string[]>([]),task=useChatTask();
  const change=(operation:string,person?:string)=>task.run(async()=>{
    await chatRequest("",{action:"manage",room:room.id,operation,person,title});await onChange();
  });
  return <div className="flex flex-col gap-4 p-4">
    <label>{t("chat.titleLabel",locale)}<Input value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></label>
    <Button variant="secondary" loading={task.busy} onClick={()=>void change("rename")}>{t("chat.rename",locale)}</Button>
    <p className="text-sm text-sand-600">{t("chat.history",locale)}</p>
    <PeoplePicker farm={room.farm_id} locale={locale} selected={people} onChange={setPeople}/>
    <Button loading={task.busy} onClick={()=>void task.run(async()=>{
      for(const person of people)await chatRequest("",{action:"manage",room:room.id,operation:"add",person});
      setPeople([]);await onChange();
    })}>{t("chat.addMembers",locale)}</Button>
    <ul className="flex flex-col gap-2">{room.members.map(member=><li className="flex flex-wrap items-center justify-between gap-2" key={member.id}>
      <span className="flex items-center gap-2"><ChatAvatar id={member.id} name={member.name} index={[...room.members].sort((x,y)=>x.id<y.id?-1:1).findIndex(x=>x.id===member.id)}/>{member.name}</span>{!member.admin?<Button variant="danger" size="sm" loading={task.busy} onClick={()=>void change("remove",member.id)}>{t("chat.removeMember",locale)}</Button>:null}
    </li>)}</ul><TaskState {...task} locale={locale}/>
  </div>;
}
function EditMessage({message,room,locale,onChange}:{message:ChatMessage;room:string;locale:Lang;onChange:()=>Promise<void>}) {
  const [body,setBody]=useState(message.body),task=useChatTask(),{close}=useDialogForm();
  const [saved,setSaved]=useState(false);
  useEffect(()=>{if(saved&&!task.busy){const timer=setTimeout(close,0);return()=>clearTimeout(timer);}},[saved,task.busy,close]);
  return <div className="flex flex-col gap-3 p-4">
    <label>{t("chat.message",locale)}<textarea className={`${controlBase} min-h-[120px] py-3`} maxLength={CHAT_BODY} value={body} onChange={e=>setBody(e.target.value)}/></label>
    <TaskState {...task} locale={locale}/>
    <Button loading={task.busy} onClick={()=>void task.run(async()=>{await chatRequest("",{action:"edit",room,id:message.id,body});setSaved(true);await onChange();})}>{t("common.save",locale)}</Button>
    <Button variant="danger" loading={task.busy} onClick={()=>void task.run(async()=>{await chatRequest("",{action:"delete",room,id:message.id,body:""});setSaved(true);await onChange();})}>{t("chat.deleteMessage",locale)}</Button>
  </div>;
}
export function ChatRoomClient({id,user,locale}:{id:string;user:string;locale:Lang}) {
  const [room,setRoom]=useState<ChatRoom|null>(null),[messages,setMessages]=useState<ChatMessage[]>([]),[files,setFiles]=useState<ChatAttachment[]>([]);
  const [draft,setDraftState]=useState<Draft|null>(null),[more,setMore]=useState(false),[search,setSearch]=useState(""),[filter,setFilter]=useState("");
  const [denied,setDenied]=useState(false),[readError,setReadError]=useState(false),task=useChatTask(),requestVersion=useRef(0);
  const invalidate=useCallback(()=>{requestVersion.current++;},[]);
  useEffect(()=>{
    let saved:Draft|null=null;try{saved=readDraft(sessionStorage.getItem(draftKey(user,id)));}catch{}
    setDraftState(saved??{id:crypto.randomUUID(),body:""});
  },[id,user]);
  const setDraft=useCallback((value:Draft)=>{setDraftState(value);try{sessionStorage.setItem(draftKey(user,id),JSON.stringify(value));}catch{}},[id,user]);
  const load=useCallback(async(before=0,replace=false)=>{
    const version=++requestVersion.current;
    try{
      const result=await chatRequest(`?room=${id}&before=${before}&search=${encodeURIComponent(filter)}`);
      if(version!==requestVersion.current)return;
      setRoom(result.room);setDenied(false);setReadError(false);
      setMessages(old=>replace?mergeMessages([],result.messages):mergeMessages(old,result.messages));
      setFiles(old=>[...(replace?[]:old.filter(f=>!result.messages.some((m:ChatMessage)=>m.id===f.message_id))),...result.attachments]);
      if(before||replace)setMore(result.messages.length===CHAT_PAGE);
      if(!before&&!filter&&document.visibilityState==="visible"&&result.messages.length)
        await chatRequest("",{action:"read",room:id,sequence:Math.max(...result.messages.map((m:ChatMessage)=>m.sequence))});
    }catch(error){
      if(version!==requestVersion.current)return;
      if(error instanceof Error&&error.message==="forbidden"){setRoom(null);setMessages([]);setFiles([]);setDenied(true);}
      setReadError(true);
      throw error;
    }
  },[id,filter]);
  useEffect(()=>{
    if(denied)return;
    void load(0,true).catch(()=>{});
    const db=createClient();
    const channel=db.channel(`chat:${id}`).on("postgres_changes",{event:"UPDATE",schema:"public",table:"chat_conversations",filter:`id=eq.${id}`},()=>{void load().catch(()=>{});}).subscribe();
    const refresh=()=>{if(document.visibilityState==="visible")void load().catch(()=>{});};
    const timer=setInterval(refresh,15000);window.addEventListener("online",refresh);document.addEventListener("visibilitychange",refresh);
    const auth=db.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT"){
      invalidate();
      setRoom(null);setMessages([]);setFiles([]);setDraftState(null);setDenied(true);
      try{sessionStorage.removeItem(draftKey(user,id));}catch{}
    }});
    return()=>{invalidate();clearInterval(timer);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh);auth.data.subscription.unsubscribe();void db.removeChannel(channel);};
  },[id,user,load,denied,invalidate]);
  const refresh=useCallback(()=>load(0,true),[load]);

  // Newest at the bottom, as in any messaging app: open on the latest message, and follow a new
  // one when it is yours or you were already reading at the bottom. Loading earlier messages
  // adds at the top and leaves the place you were reading where it is.
  const lastShown=useRef<string|null>(null),atBottom=useRef(true),listRef=useRef<HTMLOListElement>(null);
  const hasRoom=room!==null;
  useEffect(()=>{
    const look=()=>{atBottom.current=window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-240;};
    look();window.addEventListener("scroll",look,{passive:true});
    // A photo or voice note that loads after the scroll made the conversation taller and slid the
    // newest message under the type bar (16 Dec 2026): while reading at the bottom, stay there.
    const list=listRef.current;
    const grow=list&&typeof ResizeObserver!=="undefined"?new ResizeObserver(()=>{
      if(atBottom.current){const root=document.scrollingElement??document.documentElement;root.scrollTo({top:root.scrollHeight});}
    }):null;
    if(list&&grow)grow.observe(list);
    return()=>{window.removeEventListener("scroll",look);grow?.disconnect();};
  },[hasRoom]);
  useEffect(()=>{
    const last=messages[messages.length-1];
    if(!last||last.id===lastShown.current)return;
    const first=lastShown.current===null;lastShown.current=last.id;
    if(first||last.sender_id===user||atBottom.current)
      document.getElementById(`chat-message-${last.id}`)?.scrollIntoView({block:"end",behavior:first?"auto":"smooth"});
  },[messages,user]);

  const lang=localeOf(locale)==="af"?"af-ZA":"en-ZA";
  const rows=useMemo(()=>chatRows(messages),[messages]);
  const names=useMemo(()=>new Map(room?.members.map(m=>[m.id,m.name])??[]),[room]);
  const order=useMemo(()=>new Map([...(room?.members??[])].sort((a,b)=>a.id<b.id?-1:1).map((m,i)=>[m.id,i])),[room]);
  const others=room?.members.filter(m=>m.id!==user)??[];
  const title=room?.kind==="direct"?others.map(m=>m.name).join(", ")||t("chat.direct",locale):room?.title??t("chat.title",locale);
  const group=room?.kind==="group";
  const isAdmin=!!room&&room.kind==="group"&&room.can_write&&room.members.some(m=>m.id===user&&m.admin);

  return <div className="flex min-w-0 flex-col gap-4">
    {/* The conversation's own bar, as WhatsApp has it (16 Dec 2026): back, who, and the two
        tools, in one slim row instead of a page title with a lead paragraph. */}
    <header className="-mx-4 -mt-2 flex items-center gap-2 border-b border-edge-soft bg-surface px-2 py-2 sm:mx-0 sm:mt-0 sm:rounded-2xl sm:border">
      <Link href="/chat" aria-label={t("chat.back",locale)} className="focus-ring grid size-11 shrink-0 place-items-center rounded-full text-xl text-ink-muted hover:bg-surface-sunken hover:text-ink">
        <ChevronLeftIcon/>
      </Link>
      {group?<span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-tint text-lg text-brand-ink ring-1 ring-inset ring-brand-ink/20"><ChatIcon/></span>
        :room?<ChatAvatar id={others[0]?.id??room.id} name={title} size="lg"/>:null}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
        {room?<p className="truncate text-xs text-ink-muted">{group?room.members.map(m=>m.id===user?t("chat.you",locale):m.name).join(", "):t("chat.direct",locale)}</p>:null}
      </div>
      {room?<div className="flex shrink-0 items-center">
        <DialogForm trigger={<SearchIcon className="text-lg"/>} triggerLabel={t("chat.search",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="rounded-full"
          title={t("chat.search",locale)} closeLabel={t("ui.close",locale)}>
          <div className="flex flex-col gap-3 p-4"><label>{t("chat.search",locale)}<Input value={search} onChange={e=>setSearch(e.target.value)} maxLength={120}/></label><Button onClick={()=>{setMessages([]);setFiles([]);setFilter(search);}}>{t("chat.search",locale)}</Button></div>
        </DialogForm>
        {isAdmin?<DialogForm trigger={<SettingsIcon className="text-lg"/>} triggerLabel={t("chat.manage",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="rounded-full"
          title={t("chat.manage",locale)} closeLabel={t("ui.close",locale)}><Manage room={room} locale={locale} onChange={refresh}/></DialogForm>:null}
      </div>:null}
    </header>
    <TaskState busy={task.busy} error={task.error||readError} locale={locale}/>
    {denied?<p role="alert">{t("chat.accessLost",locale)}</p>:null}
    {/* While the first page loads: the shape of a conversation, not a blank page for a second
        or two (6 Dec 2026 test-farm run). */}
    {!room&&!denied&&!readError?<section role="status" aria-live="polite" className="-mx-4 min-w-0 rounded-none bg-surface-sunken px-3 py-4 sm:mx-0 sm:rounded-3xl sm:px-5">
      <span className="sr-only">{t("common.loading",locale)}</span>
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-2"><Skeleton className="h-8 w-8 shrink-0 rounded-full"/><Skeleton className="h-12 w-3/5 rounded-2xl"/></div>
        <div className="flex justify-end"><Skeleton className="h-10 w-2/5 rounded-2xl"/></div>
        <div className="flex items-start gap-2"><Skeleton className="h-8 w-8 shrink-0 rounded-full"/><Skeleton className="h-16 w-1/2 rounded-2xl"/></div>
        <div className="flex justify-end"><Skeleton className="h-10 w-1/3 rounded-2xl"/></div>
      </div>
    </section>:null}
    {room?<>
      {filter?<Button variant="secondary" onClick={()=>{setFilter("");setSearch("");}}>{t("chat.clearSearch",locale)}</Button>:null}
      {/* The conversation sits on its own sunken ground, so the bubbles read as a conversation
          and not as more cards on the page. */}
      <section aria-label={t("chat.messages",locale)} className="-mx-4 min-w-0 rounded-none bg-surface-sunken px-3 py-4 [background-image:radial-gradient(rgb(127_127_127/0.12)_1px,transparent_1px)] [background-size:16px_16px] sm:mx-0 sm:rounded-3xl sm:px-5">
        {more&&messages.length?<div className="mb-3 flex justify-center"><Button variant="secondary" size="sm" loading={task.busy} onClick={()=>void task.run(()=>load(messages[0].sequence))}>{t("chat.older",locale)}</Button></div>:null}
        <ol ref={listRef} className="flex min-w-0 flex-col">
          {rows.map(row=>{
            const message=row.message,mine=message.sender_id===user;
            const name=names.get(message.sender_id)??t("chat.formerMember",locale);
            const deleted=!!message.deleted_at;
            const own=files.filter(f=>f.message_id===message.id);
            return <Fragment key={message.id}>
              {row.newDay?<li className="my-3 flex justify-center first:mt-0">
                <span className="rounded-full bg-surface px-3 py-1 text-xs font-semibold text-ink-muted shadow-xs ring-1 ring-sand-200">
                  {chatDayLabel(chatDayKey(message.published_at),new Date(),lang,{today:t("chat.today",locale),yesterday:t("chat.yesterday",locale)})}
                </span>
              </li>:null}
              <li id={`chat-message-${message.id}`} className={cn("group flex min-w-0 scroll-mb-40 gap-2",mine?"items-end justify-end":"items-start justify-start",row.startsRun?"mt-3":"mt-1")}>
                {/* In a group, who is talking: their initials at the start of each run of messages
                    and their name on its first bubble. A direct chat has only one other person. */}
                {!mine&&group?(row.startsRun?<ChatAvatar id={message.sender_id} name={name} index={order.get(message.sender_id)}/>:<span aria-hidden className="w-8 shrink-0"/>):null}
                {/* Edit is out of the way until wanted, as WhatsApp's message menu: faint on a
                    phone, on hover with a mouse. */}
                {mine&&room.can_write&&!deleted?<DialogForm trigger={<ChevronDownIcon/>} triggerLabel={t("chat.edit",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="self-center rounded-full opacity-50 hover:opacity-100 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                  title={t("chat.edit",locale)} closeLabel={t("ui.close",locale)}><EditMessage message={message} room={id} locale={locale} onChange={refresh}/></DialogForm>:null}
                <div className={cn("min-w-0 max-w-[85%] rounded-2xl px-3.5 pb-1.5 pt-2 shadow-xs sm:max-w-[70%]",
                  mine?"bg-brand-600 text-white":"bg-surface text-ink ring-1 ring-sand-200",
                  row.startsRun&&(mine?"rounded-tr-md":"rounded-tl-md"))}>
                  {mine?<span className="sr-only">{t("chat.you",locale)}: </span>:group&&row.startsRun?<p className={cn("mb-0.5 text-xs font-bold",personTone(message.sender_id,order.get(message.sender_id)).name)}>{name}</p>:<span className="sr-only">{name}: </span>}
                  <p className={cn("whitespace-pre-wrap break-words [overflow-wrap:anywhere]",deleted&&"italic opacity-75")}>{deleted?t("chat.deleted",locale):message.body}</p>
                  {!deleted?own.map(file=><Attachment key={file.id} file={file} locale={locale} mine={mine}/>):null}
                  <p className={cn("mt-0.5 flex items-center justify-end gap-1.5 text-2xs",mine?"text-white/80":"text-ink-subtle")}>
                    {message.edited_at&&!deleted?<span>{t("chat.edited",locale)}</span>:null}
                    <time dateTime={message.published_at}>{chatTime(message.published_at,lang)}</time>
                    {/* Ticks, as WhatsApp: one when sent, two blue when everyone else has read it. */}
                    {mine&&!deleted?(readByEveryone(message.sequence,room.members,user)
                      ?<DoubleCheckIcon className="text-sm text-accent" title={t("chat.readAll",locale)}/>
                      :<CheckIcon className="text-sm" title={t("chat.sent",locale)}/>):null}
                  </p>
                </div>
              </li>
            </Fragment>;
          })}
        </ol>
        {!messages.length?<p className="py-6 text-center text-sm text-ink-muted">{t("chat.noMessages",locale)}</p>:null}
      </section>
      {room.can_write&&draft?<MessageBar key={draft.id} room={room} user={user} locale={locale} draft={draft} setDraft={setDraft} onSent={refresh}/>
        :<p className="text-sm text-sand-600">{t("chat.readOnly",locale)}</p>}
    </>:null}
  </div>;
}
