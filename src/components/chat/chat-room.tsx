"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t, localeOf, type Lang } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { CHAT_BODY, CHAT_PAGE, draftKey, readDraft, mergeMessages, type Draft, type ChatRoom, type ChatMessage, type ChatAttachment } from "@/lib/chat/protocol";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input, controlBase } from "@/components/ui/input";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { PageHeader } from "@/components/ui/page-header";
import { cn } from "@/components/ui/cn";
import { MoreIcon, PlusIcon, SearchIcon, SendIcon, SettingsIcon, Spinner } from "@/components/ui/icons";
import { UploadField } from "@/components/upload/upload-field";
import { ChatAvatar, chatRequest, PeoplePicker, personTone, TaskState, useChatTask } from "./shared";
import { VoiceNote } from "./voice-note";
import { chatDayKey, chatDayLabel, chatRows, chatTime } from "./timeline";

function Attachment({file,locale}:{file:ChatAttachment;locale:Lang}) {
  const [url,setUrl]=useState<string|null>(null),task=useChatTask();
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  return <div className="mt-2 flex flex-col gap-2">
    <Button size="sm" variant="secondary" loading={task.busy} onClick={()=>void task.run(async()=>{
      const result=await createClient().storage.from("chat-files").download(file.storage_path);
      if(result.error||!result.data)throw new Error("chat-file");
      setUrl(URL.createObjectURL(result.data));
    })}>{t("chat.openFile",locale)} ({file.media_class==="voice"?t("chat.voice",locale):t("chat.photoDocument",locale)}, {Math.ceil(file.bytes/1000)} kB)</Button>
    <TaskState {...task} locale={locale}/>
    {url&&file.media_class==="voice"?<audio controls preload="metadata" src={url} className="max-w-full" aria-label={t("chat.voice",locale)}/>:null}
    {/* Inherits the bubble's ink: brand green text vanished on a green bubble. */}
    {url?<a href={url} target="_blank" rel="noreferrer" className="text-sm font-semibold underline underline-offset-2">{t("chat.viewFile",locale)}</a>:null}
  </div>;
}
/** The attachments dialog: text plus a photo, PDF or voice note, sent together. */
function Compose({room,user,locale,draft,setDraft,onSent}:{room:ChatRoom;user:string;locale:Lang;draft:Draft;setDraft:(d:Draft)=>void;onSent:()=>Promise<void>}) {
  // Loading this draft's files is its own task (6 Dec 2026): sharing the send task made the
  // button read "Sending" while nothing was being sent, and a tap on it during that load was
  // dropped by the single flight.
  const task=useChatTask(),files=useChatTask(),{close}=useDialogForm();
  const {run}=files;
  const [sent,setSent]=useState(false),[draftFiles,setDraftFiles]=useState<ChatAttachment[]>([]);
  const [prepared,setPrepared]=useState(false),[uploads,setUploads]=useState<Record<string,boolean>>({}),[attached,setAttached]=useState(0);
  const uploadBusy=Object.values(uploads).some(Boolean);
  const recordingBusy=useCallback((value:boolean)=>setUploads(old=>old.recording===value?old:{...old,recording:value}),[]);
  const target=prepared?{kind:"chat_message" as const,id:draft.id,farmId:room.farm_id,workshopId:null}:null;
  useEffect(()=>{void run(async()=>{const result=await chatRequest(`?room=${room.id}&draft=${draft.id}`);setDraftFiles(result.attachments);});},[room.id,draft.id,run]);
  useEffect(()=>{if(sent&&!task.busy){const timer=setTimeout(()=>{close();setDraft({id:crypto.randomUUID(),body:""});},0);return()=>clearTimeout(timer);}},[sent,task.busy,close,setDraft]);
  return <div className="flex flex-col gap-4 p-4">
    <label className="text-sm font-medium">{t("chat.message",locale)}
      <textarea className={`${controlBase} min-h-[120px] py-3`} value={draft.body} maxLength={CHAT_BODY} disabled={task.busy}
        onChange={e=>setDraft({...draft,body:e.target.value})}/>
    </label>
    <p className="text-sm text-sand-600">{t("chat.draftHint",locale)}</p>
    {draftFiles.length?<div><p className="text-sm">{t("chat.draftFiles",locale)}</p>{draftFiles.map(file=><Attachment key={file.id} file={file} locale={locale}/>)}</div>:null}
    {!prepared?<Button variant="secondary" loading={task.busy} onClick={()=>void task.run(async()=>{
      await chatRequest("",{action:"prepare",room:room.id,id:draft.id});setPrepared(true);
    })}>{t("chat.attach",locale)}</Button>:<>
      <UploadField key={`${draft.id}-document`} locale={locale} label={t("chat.photoDocument",locale)} accept="document" target={target} finish="generic"
        scope={`chat:${user}:${draft.id}:document`} uploadLabel="document" onDone={()=>setAttached(n=>n+1)}
        onStateChange={state=>setUploads(old=>({...old,document:["preparing","starting","sending","checking","paused"].includes(state.phase)}))}/>
      <UploadField key={`${draft.id}-voice`} locale={locale} label={t("chat.voice",locale)} accept="voice" target={target} finish="generic"
        scope={`chat:${user}:${draft.id}:voice`} uploadLabel="voice" onDone={()=>setAttached(n=>n+1)}
        onStateChange={state=>setUploads(old=>({...old,voice:["preparing","starting","sending","checking","paused"].includes(state.phase)}))}/>
      <p className="text-sm text-sand-600">{t("chat.freeVoice",locale)}</p>
      {target?<VoiceNote target={target} scope={`chat:${user}:${draft.id}:recording`} locale={locale} onBusy={recordingBusy} onDone={()=>setAttached(n=>n+1)}/>:null}
    </>}
    {attached>0?<p role="status" className="text-sm">{t("chat.attached",locale).replace("{count}",String(attached))}</p>:null}
    <TaskState busy={task.busy||files.busy} error={task.error||files.error} locale={locale}/>
    {/* Sent is sent: the dialog closes as soon as the message is saved and the list catches up
        behind it. Waiting for that reload left "Sending" on screen over a message already sent. */}
    <Button loading={task.busy} disabled={uploadBusy} onClick={()=>void task.run(async()=>{
      await chatRequest("",{action:"send",room:room.id,id:draft.id,body:draft.body});
      setSent(true);void onSent().catch(()=>{});
    })}>{task.busy?t("chat.sending",locale):t("chat.send",locale)}</Button>
  </div>;
}
/**
 * The message bar at the foot of the conversation (7 Dec 2026), as every messaging app has it:
 * type and send without opening anything. It shares the draft (and its id, so a retry after a
 * lost response is the same message) with the attachments dialog behind the + button.
 */
function MessageBar({room,user,locale,draft,setDraft,onSent}:{room:ChatRoom;user:string;locale:Lang;draft:Draft;setDraft:(d:Draft)=>void;onSent:()=>Promise<void>}) {
  const task=useChatTask(),box=useRef<HTMLTextAreaElement>(null);
  // Grows with what is typed, up to about five lines, then scrolls inside itself.
  useLayoutEffect(()=>{const el=box.current;if(!el)return;el.style.height="auto";el.style.height=`${Math.min(el.scrollHeight,160)}px`;},[draft.body]);
  const empty=!draft.body.trim();
  const send=()=>{
    if(empty)return;
    void task.run(async()=>{
      await chatRequest("",{action:"send",room:room.id,id:draft.id,body:draft.body});
      setDraft({id:crypto.randomUUID(),body:""});void onSent().catch(()=>{});
    });
  };
  return <div className="sticky bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+0.75rem)] z-20 lg:bottom-4">
    <div className="flex items-end gap-1.5 rounded-3xl border border-edge-soft bg-surface p-1.5 shadow-pop focus-within:border-brand-ink/50">
      <DialogForm key={draft.id} trigger={<PlusIcon className="text-xl"/>} triggerLabel={t("chat.attachTitle",locale)} triggerVariant="ghost" triggerSize="sm"
        triggerClassName="rounded-full" title={t("chat.attachTitle",locale)} closeLabel={t("ui.close",locale)}>
        <Compose room={room} user={user} locale={locale} draft={draft} setDraft={setDraft} onSent={onSent}/>
      </DialogForm>
      <textarea ref={box} rows={1} value={draft.body} maxLength={CHAT_BODY} aria-label={t("chat.write",locale)} placeholder={t("chat.write",locale)}
        onChange={e=>setDraft({...draft,body:e.target.value})}
        onKeyDown={e=>{
          // Enter sends where there is a keyboard and a mouse; on a phone Enter is a new line,
          // as in the phone's own messaging apps. Shift+Enter is always a new line.
          if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia("(pointer: fine)").matches){e.preventDefault();send();}
        }}
        className="max-h-40 min-h-[48px] flex-1 resize-none bg-transparent px-2 py-3 text-base text-ink placeholder:text-ink-subtle focus:outline-none focus-visible:outline-none sm:min-h-[40px] sm:py-2"/>
      <button type="button" onClick={send} disabled={empty||task.busy} aria-label={t("chat.send",locale)}
        className="focus-ring grid size-12 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow-btn transition hover:bg-brand-700 disabled:bg-brand-600/40 disabled:shadow-none sm:size-10">
        {task.busy?<Spinner/>:<SendIcon className="text-lg"/>}
      </button>
    </div>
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
  const lastShown=useRef<string|null>(null),atBottom=useRef(true);
  useEffect(()=>{
    const look=()=>{atBottom.current=window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-240;};
    look();window.addEventListener("scroll",look,{passive:true});
    return()=>window.removeEventListener("scroll",look);
  },[]);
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
    <PageHeader
      back={{href:"/chat",label:t("chat.back",locale)}}
      title={title}
      lead={room?.kind==="group"?t("chat.history",locale):undefined}
      meta={room?.kind==="group"?<span className="flex min-w-0 items-center gap-2">
        <span className="flex shrink-0 -space-x-2">{room.members.slice(0,5).map(m=><span key={m.id} className="rounded-full ring-2 ring-sand-50"><ChatAvatar id={m.id} name={m.name} index={order.get(m.id)}/></span>)}</span>
        <span className="min-w-0 truncate">{t("chat.people",locale).replace("{count}",String(room.members.length))}</span>
      </span>:null}
      menu={room?<div className="flex items-center gap-1">
        <DialogForm trigger={<SearchIcon className="text-lg"/>} triggerLabel={t("chat.search",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="rounded-full"
          title={t("chat.search",locale)} closeLabel={t("ui.close",locale)}>
          <div className="flex flex-col gap-3 p-4"><label>{t("chat.search",locale)}<Input value={search} onChange={e=>setSearch(e.target.value)} maxLength={120}/></label><Button onClick={()=>{setMessages([]);setFiles([]);setFilter(search);}}>{t("chat.search",locale)}</Button></div>
        </DialogForm>
        {isAdmin?<DialogForm trigger={<SettingsIcon className="text-lg"/>} triggerLabel={t("chat.manage",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="rounded-full"
          title={t("chat.manage",locale)} closeLabel={t("ui.close",locale)}><Manage room={room} locale={locale} onChange={refresh}/></DialogForm>:null}
      </div>:null}
    />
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
      <section aria-label={t("chat.messages",locale)} className="-mx-4 min-w-0 rounded-none bg-surface-sunken px-3 py-4 sm:mx-0 sm:rounded-3xl sm:px-5">
        {more&&messages.length?<div className="mb-3 flex justify-center"><Button variant="secondary" size="sm" loading={task.busy} onClick={()=>void task.run(()=>load(messages[0].sequence))}>{t("chat.older",locale)}</Button></div>:null}
        <ol className="flex min-w-0 flex-col">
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
              <li id={`chat-message-${message.id}`} className={cn("flex min-w-0 scroll-mb-40 gap-2",mine?"items-end justify-end":"items-start justify-start",row.startsRun?"mt-3":"mt-1")}>
                {/* In a group, who is talking: their initials at the start of each run of messages
                    and their name on its first bubble. A direct chat has only one other person. */}
                {!mine&&group?(row.startsRun?<ChatAvatar id={message.sender_id} name={name} index={order.get(message.sender_id)}/>:<span aria-hidden className="w-8 shrink-0"/>):null}
                {mine&&room.can_write&&!deleted?<DialogForm trigger={<MoreIcon/>} triggerLabel={t("chat.edit",locale)} triggerVariant="ghost" triggerSize="sm" triggerClassName="self-center rounded-full"
                  title={t("chat.edit",locale)} closeLabel={t("ui.close",locale)}><EditMessage message={message} room={id} locale={locale} onChange={refresh}/></DialogForm>:null}
                <div className={cn("min-w-0 max-w-[85%] rounded-2xl px-3.5 pb-1.5 pt-2 shadow-xs sm:max-w-[70%]",
                  mine?"bg-brand-600 text-white":"bg-surface text-ink ring-1 ring-sand-200",
                  row.startsRun&&(mine?"rounded-tr-md":"rounded-tl-md"))}>
                  {mine?<span className="sr-only">{t("chat.you",locale)}: </span>:group&&row.startsRun?<p className={cn("mb-0.5 text-xs font-bold",personTone(message.sender_id,order.get(message.sender_id)).name)}>{name}</p>:<span className="sr-only">{name}: </span>}
                  <p className={cn("whitespace-pre-wrap break-words [overflow-wrap:anywhere]",deleted&&"italic opacity-75")}>{deleted?t("chat.deleted",locale):message.body}</p>
                  {!deleted?own.map(file=><Attachment key={file.id} file={file} locale={locale}/>):null}
                  <p className={cn("mt-0.5 flex justify-end gap-1.5 text-2xs",mine?"text-white/80":"text-ink-subtle")}>
                    {message.edited_at&&!deleted?<span>{t("chat.edited",locale)}</span>:null}
                    <time dateTime={message.published_at}>{chatTime(message.published_at,lang)}</time>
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
