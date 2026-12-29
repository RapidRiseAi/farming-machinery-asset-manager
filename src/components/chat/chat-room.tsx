"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, localeOf, type Lang } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { CHAT_BODY, CHAT_PAGE, draftKey, readDraft, mergeMessages, type Draft, type ChatRoom, type ChatMessage, type ChatAttachment } from "@/lib/chat/protocol";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { DialogActions, DialogFields, DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import Link from "next/link";
import { Photo } from "@/components/ui/photo";
import { cn } from "@/components/ui/cn";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChatIcon, DocumentsIcon, DoubleCheckIcon, SearchIcon, SettingsIcon, PauseIcon, PlayIcon, TrashIcon } from "@/components/ui/icons";
import { ChatAvatar, chatRequest, PeoplePicker, personTone, TaskState, useChatTask } from "./shared";
import { CHAT_WALLPAPER, MessageBar } from "./message-bar";
import { TopBarSlot } from "@/components/ui/top-bar-slot";
import { chatDayKey, chatDayLabel, chatRows, chatTime, deliveredToEveryone, readByEveryone } from "./timeline";

/**
 * A file in a message, shown the way WhatsApp shows it (16 Dec 2026): a photo as the picture, a
 * voice note as a player, a PDF as a document row to open. Until then every file was a "Load
 * attachment" button. Files are fetched with the person's own session (chat-files is private),
 * when they come into view, and kept as a local object URL.
 */
/**
 * A voice note as WhatsApp plays one (16 Dec 2026): a round play button, a line to drag along and
 * the time, in the bubble's own colours. The browser's own player was a grey pill that did not fit
 * a green bubble. A recording made in a browser often reports no length until it has been read to
 * the end, so it is read to the end once, quietly, and put back to the start.
 */
function VoiceNote({url,mine,locale}:{url:string;mine:boolean;locale:Lang}) {
  const audio=useRef<HTMLAudioElement>(null),probing=useRef(false);
  const [playing,setPlaying]=useState(false),[pos,setPos]=useState(0),[dur,setDur]=useState(0);
  const clock=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,"0")}`;
  const known=(a:HTMLAudioElement)=>{if(Number.isFinite(a.duration)&&a.duration>0)setDur(a.duration);};
  return <div className="flex w-[240px] max-w-full items-center gap-2.5 py-1.5">
    <button type="button" aria-label={playing?t("chat.voicePause",locale):t("chat.voicePlay",locale)}
      onClick={()=>{const a=audio.current;if(!a)return;if(a.paused)void a.play().catch(()=>undefined);else a.pause();}}
      className={cn("focus-ring grid size-11 shrink-0 place-items-center rounded-full text-lg",mine?"bg-white text-brand-700":"bg-brand-600 text-white")}>
      {playing?<PauseIcon/>:<PlayIcon className="translate-x-px"/>}
    </button>
    <input type="range" min={0} max={dur||1} step={0.1} value={Math.min(pos,dur||1)} aria-label={t("chat.voice",locale)}
      onChange={e=>{const a=audio.current;if(!a)return;a.currentTime=Number(e.target.value);setPos(a.currentTime);}}
      className={cn("m-0 h-11 min-w-0 flex-1 cursor-pointer self-center",mine?"accent-white":"accent-brand-600")}/>
    <span className={cn("w-9 shrink-0 text-right text-xs tabular-nums",mine?"text-white/85":"text-ink-muted")}>{clock(playing||pos>0?pos:dur)}</span>
    <audio ref={audio} src={url} preload="metadata" className="hidden"
      onLoadedMetadata={e=>{const a=e.currentTarget;if(Number.isFinite(a.duration))known(a);else{probing.current=true;a.currentTime=1e7;}}}
      onDurationChange={e=>known(e.currentTarget)}
      onTimeUpdate={e=>{const a=e.currentTarget;if(probing.current){probing.current=false;known(a);a.currentTime=0;return;}setPos(a.currentTime);}}
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={e=>{setPlaying(false);setPos(0);e.currentTarget.currentTime=0;}}/>
  </div>;
}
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
      url?<VoiceNote url={url} mine={mine} locale={locale}/>
        :task.error?retry:<div aria-busy className={`h-10 w-[240px] max-w-full animate-pulse rounded-full ${mine?"bg-white/20":"bg-surface-sunken"}`}/>
    ):(
      <div className={`flex items-center gap-3 rounded-xl p-2.5 ${mine?"bg-white/15":"bg-surface-sunken"}`}>
        <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-lg text-xl ${mine?"bg-white/20":"bg-surface"}`}><DocumentsIcon/></span>
        <span className="min-w-0 flex-1 text-sm"><span className="block font-semibold">PDF</span><span className="block text-xs opacity-80">{size}</span></span>
        {url?<a href={url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("chat.viewFile",locale)}</a>
          :<Button size="sm" variant="secondary" loading={task.busy} onClick={()=>void load()}>{t("chat.openFile",locale)}</Button>}
      </div>
    )}
    <TaskState {...task} locale={locale}/>
  </div>;
}
function Manage({room,locale,onChange}:{room:ChatRoom;locale:Lang;onChange:()=>Promise<void>}) {
  const [title,setTitle]=useState(room.title),[people,setPeople]=useState<string[]>([]),[sure,setSure]=useState<string|null>(null),task=useChatTask();
  const change=(operation:string,person?:string)=>task.run(async()=>{
    await chatRequest("",{action:"manage",room:room.id,operation,person,title});await onChange();
  });
  const heading="text-sm font-semibold text-ink";
  return <div className="flex flex-col gap-6">
    <form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();void change("rename");}}>
      <Field className="min-w-0 flex-1" label={t("chat.titleLabel",locale)} htmlFor="chat-group-name"><Input id="chat-group-name" value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></Field>
      <Button type="submit" variant="secondary" loading={task.busy} disabled={!title.trim()||title.trim()===room.title}>{t("common.save",locale)}</Button>
    </form>
    <section className="flex flex-col gap-1">
      <h3 className={heading}>{t("chat.people",locale).replace("{count}",String(room.members.length))}</h3>
      <ul className="divide-y divide-edge-soft">{room.members.map(member=><li className="flex min-h-[56px] items-center gap-3 py-1.5" key={member.id}>
        <ChatAvatar id={member.id} name={member.name} index={[...room.members].sort((x,y)=>x.id<y.id?-1:1).findIndex(x=>x.id===member.id)}/>
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{member.name}</span>
        {/* Two taps: somebody taken out loses the conversation at once. */}
        {member.admin?null:sure===member.id
          ?<Button variant="danger" size="sm" loading={task.busy} onClick={()=>void change("remove",member.id)}>{t("chat.removeSure",locale)}</Button>
          :<Button variant="ghost" size="sm" disabled={task.busy} onClick={()=>setSure(member.id)}>{t("common.remove",locale)}</Button>}
      </li>)}</ul>
    </section>
    <section className="flex flex-col gap-3 border-t border-sand-100 pt-4">
      <h3 className={heading}>{t("chat.addPeople",locale)}</h3>
      <PeoplePicker farm={room.farm_id} locale={locale} selected={people} onChange={setPeople} exclude={room.members.map(m=>m.id)}/>
      <p className="text-sm text-ink-muted">{t("chat.history",locale)}</p>
      <Button className="self-start" loading={task.busy} disabled={!people.length} onClick={()=>void task.run(async()=>{
        for(const person of people)await chatRequest("",{action:"manage",room:room.id,operation:"add",person});
        setPeople([]);await onChange();
      })}>{t("chat.addMembers",locale)}</Button>
    </section>
    <TaskState {...task} locale={locale}/>
  </div>;
}
/** Find a word in this conversation. It closes as it searches, so the messages it found are what you see. */
function SearchMessages({search,setSearch,onSearch,locale}:{search:string;setSearch:(value:string)=>void;onSearch:()=>void;locale:Lang}) {
  const {close}=useDialogForm();
  return <form onSubmit={e=>{e.preventDefault();onSearch();close();}}>
    <DialogFields columns={1}>
      <Field label={t("chat.searchWord",locale)} htmlFor="chat-search"><Input id="chat-search" type="search" enterKeyHint="search" value={search} onChange={e=>setSearch(e.target.value)} maxLength={120}/></Field>
    </DialogFields>
    <DialogActions cancelLabel={t("common.cancel",locale)}><Button type="submit" leftIcon={<SearchIcon/>}>{t("chat.search",locale)}</Button></DialogActions>
  </form>;
}
function EditMessage({message,room,locale,onChange}:{message:ChatMessage;room:string;locale:Lang;onChange:()=>Promise<void>}) {
  const [body,setBody]=useState(message.body),task=useChatTask(),{close}=useDialogForm();
  const [saved,setSaved]=useState(false),[sure,setSure]=useState(false);
  useEffect(()=>{if(saved&&!task.busy){const timer=setTimeout(close,0);return()=>clearTimeout(timer);}},[saved,task.busy,close]);
  const send=(action:"edit"|"delete",text:string)=>void task.run(async()=>{await chatRequest("",{action,room,id:message.id,body:text});setSaved(true);await onChange();});
  return <form onSubmit={e=>{e.preventDefault();send("edit",body);}}>
    <DialogFields columns={1}>
      <Field label={t("chat.message",locale)} htmlFor="chat-edit"><Textarea id="chat-edit" rows={6} maxLength={CHAT_BODY} value={body} onChange={e=>setBody(e.target.value)}/></Field>
      <TaskState {...task} locale={locale}/>
      {/* Two taps: a deleted message does not come back. */}
      {sure
        ?<Button className="self-start justify-self-start" variant="danger" loading={task.busy} onClick={()=>send("delete","")}>{t("chat.deleteSure",locale)}</Button>
        :<Button className="self-start justify-self-start" variant="secondary" leftIcon={<TrashIcon/>} disabled={task.busy} onClick={()=>setSure(true)}>{t("chat.deleteMessage",locale)}</Button>}
    </DialogFields>
    <DialogActions cancelLabel={t("common.cancel",locale)}><Button type="submit" loading={task.busy}>{t("common.save",locale)}</Button></DialogActions>
  </form>;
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

  return <div className="-mb-[calc(3rem-var(--safe-bottom))] -mt-6 flex min-w-0 flex-col gap-4 lg:mb-0 lg:mt-0">
    {/* The conversation's own bar, as WhatsApp has it: back, who, and the two tools. On a phone it
        takes over the app's top bar, where the logo had an empty stretch beside it (16 Dec 2026);
        on a computer it heads the page. */}
    <TopBarSlot label={title}>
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
        <DialogForm trigger={<SearchIcon/>} triggerLabel={t("chat.search",locale)} triggerVariant="icon"
          title={t("chat.search",locale)} closeLabel={t("ui.close",locale)}>
          <SearchMessages search={search} setSearch={setSearch} locale={locale} onSearch={()=>{if(search.trim()===filter)return;setMessages([]);setFiles([]);setFilter(search.trim());}}/>
        </DialogForm>
        {isAdmin?<DialogForm trigger={<SettingsIcon/>} triggerLabel={t("chat.manage",locale)} triggerVariant="icon"
          title={t("chat.manage",locale)} closeLabel={t("ui.close",locale)}><Manage room={room} locale={locale} onChange={refresh}/></DialogForm>:null}
      </div>:null}
    </TopBarSlot>
    <header className="hidden items-center gap-2 rounded-2xl border border-edge-soft bg-surface px-2 py-2 lg:flex">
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
        <DialogForm trigger={<SearchIcon/>} triggerLabel={t("chat.search",locale)} triggerVariant="icon"
          title={t("chat.search",locale)} closeLabel={t("ui.close",locale)}>
          <SearchMessages search={search} setSearch={setSearch} locale={locale} onSearch={()=>{if(search.trim()===filter)return;setMessages([]);setFiles([]);setFilter(search.trim());}}/>
        </DialogForm>
        {isAdmin?<DialogForm trigger={<SettingsIcon/>} triggerLabel={t("chat.manage",locale)} triggerVariant="icon"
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
      {filter?<div role="status" className="flex items-center justify-between gap-3 rounded-xl bg-brand-tint px-3.5 py-2 text-sm text-brand-ink">
        <span className="min-w-0 break-words">{t("chat.showingWith",locale).replace("{word}",()=>filter)}</span>
        <Button variant="secondary" size="sm" className="shrink-0" onClick={()=>{setFilter("");setSearch("");}}>{t("chat.clearSearch",locale)}</Button>
      </div>:null}
      {/* The conversation sits on its own sunken ground, so the bubbles read as a conversation
          and not as more cards on the page. */}
      <section aria-label={t("chat.messages",locale)} className={cn("-mx-4 min-w-0 rounded-none px-3 pt-4 sm:mx-0 sm:rounded-3xl sm:px-5",CHAT_WALLPAPER,!(room.can_write&&draft)&&"pb-4")}>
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
                {/* Edit is out of the way until wanted, as WhatsApp's message menu: a small arrow in the
                    bubble's corner on a phone, on hover with a mouse. */}
                <div className={cn("relative min-w-0 max-w-[85%] rounded-2xl px-3.5 pb-1.5 pt-2 shadow-xs sm:max-w-[70%]",mine&&room.can_write&&!deleted&&"pr-8",
                  mine?"bg-brand-600 text-white":"bg-surface text-ink ring-1 ring-sand-200",
                  row.startsRun&&(mine?"rounded-tr-md":"rounded-tl-md"))}>
                  {/* Edit sits inside the bubble's corner, as WhatsApp's message menu: never a loose
                      arrow beside it (16 Dec 2026). */}
                  {mine&&room.can_write&&!deleted?<div className="absolute -right-1 -top-1"><DialogForm trigger={<ChevronDownIcon className="text-base"/>} triggerLabel={t("chat.edit",locale)} triggerVariant="iconOnFill"
                    triggerClassName="focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    title={t("chat.edit",locale)} closeLabel={t("ui.close",locale)}><EditMessage message={message} room={id} locale={locale} onChange={refresh}/></DialogForm></div>:null}
                  {mine?<span className="sr-only">{t("chat.you",locale)}: </span>:group&&row.startsRun?<p className={cn("mb-0.5 text-xs font-bold",personTone(message.sender_id,order.get(message.sender_id)).name)}>{name}</p>:<span className="sr-only">{name}: </span>}
                  <p className={cn("whitespace-pre-wrap break-words [overflow-wrap:anywhere]",deleted&&"italic opacity-75")}>{deleted?t("chat.deleted",locale):message.body}</p>
                  {!deleted?own.map(file=><Attachment key={file.id} file={file} locale={locale} mine={mine}/>):null}
                  <p className={cn("mt-0.5 flex items-center justify-end gap-1.5 text-2xs",mine?"text-white/80":"text-ink-subtle")}>
                    {message.edited_at&&!deleted?<span>{t("chat.edited",locale)}</span>:null}
                    <time dateTime={message.published_at}>{chatTime(message.published_at,lang)}</time>
                    {/* Ticks, as WhatsApp: one when sent, two grey when it reached everyone else's phone,
                        two green when everyone else has read it (20261216160000). */}
                    {mine&&!deleted?(readByEveryone(message.sequence,room.members,user)
                      ?<DoubleCheckIcon className="text-sm text-tick-read" title={t("chat.readAll",locale)}/>
                      :deliveredToEveryone(message.sequence,room.members,user)
                        ?<DoubleCheckIcon className="text-sm" title={t("chat.delivered",locale)}/>
                        :<CheckIcon className="text-sm" title={t("chat.sent",locale)}/>):null}
                  </p>
                </div>
              </li>
            </Fragment>;
          })}
        </ol>
        {!messages.length?<p className="py-6 text-center text-sm text-ink-muted">{t("chat.noMessages",locale)}</p>:null}
        {/* The type bar lives ON the wallpaper, at the foot of the conversation, as WhatsApp's
            does: the dots run behind it down to the tab bar (16 Dec 2026). */}
        {room.can_write&&draft?<MessageBar key={draft.id} room={room} user={user} locale={locale} draft={draft} setDraft={setDraft} onSent={refresh}/>:null}
      </section>
      {room.can_write&&draft?null:<p className="text-sm text-sand-600">{t("chat.readOnly",locale)}</p>}
    </>:null}
  </div>;
}
