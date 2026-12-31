"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { t, localeOf, type Lang } from "@/lib/i18n";
import { CHAT_PAGE, type ChatSummary } from "@/lib/chat/protocol";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/cn";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { ChatIcon, ChevronRightIcon, ComposeIcon, LockIcon, SearchIcon, WorkIcon } from "@/components/ui/icons";
import { ChatAvatar, chatRequest, PeoplePicker, TaskState, useChatTask } from "./shared";
import { chatDayKey, chatDayLabel, chatTime } from "./timeline";
import { segmentClass, segmentedBarClass } from "@/components/ui/segmented";
import { dateTag } from "@/lib/days";

/** The line under a name: what was said last and by whom, or who is in it when nothing was said yet. */
function lastLine(room:ChatSummary,locale:Lang) {
  const last=room.last;
  if(!last)return room.kind==="group"?room.people.join(", "):t("chat.direct",locale);
  const said=last.deleted?t("chat.deleted",locale):last.text.trim()||(last.file?t(LAST_FILE[last.file],locale):"");
  const by=last.mine?t("chat.you",locale):room.kind==="group"?(last.by??"").split(" ")[0]:"";
  return by?`${by}: ${said}`:said;
}
const LAST_FILE={photo:"chat.lastPhoto",pdf:"chat.lastPdf",voice:"chat.voice"} as const;

/**
 * Who to talk to (29 Dec 2026, open request 48). A direct message opens at one tap on the person, as in WhatsApp: it used
 * to ask for a tick and then "Create conversation". There is one direct conversation a pair, so tapping somebody again
 * finds the same one. A group needs its name and its people first.
 */
function NewChat({farm,locale}:{farm:string;locale:Lang}) {
  const [kind,setKind]=useState<"direct"|"group">("direct"),[title,setTitle]=useState(""),[people,setPeople]=useState<string[]>([]);
  const [groupId]=useState(()=>crypto.randomUUID()),[picking,setPicking]=useState<string|null>(null),[asked,setAsked]=useState(false);
  const router=useRouter(),task=useChatTask();
  const start=(id:string,who:string[])=>task.run(async()=>{
    try {
      const result=await chatRequest("",{action:"create",id,farm,kind,title,people:who});
      router.push(`/chat/${result.data}`);
    } catch(error) {setPicking(null);throw error;}
  });
  return <div className="flex flex-col gap-4">
    <div role="group" aria-label={t("chat.kind",locale)} className={segmentedBarClass()}>
      {(["direct","group"] as const).map(k=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>setKind(k)} className={segmentClass(kind===k)}>
        {k==="direct"?t("chat.direct",locale):t("chat.group",locale)}
      </button>)}
    </div>
    {kind==="direct"
      ?<><PeoplePicker key="direct" farm={farm} locale={locale} picking={picking} onPick={person=>{setPicking(person);void start(crypto.randomUUID(),[person]);}}/><TaskState {...task} locale={locale}/></>
      :<form className="flex flex-col gap-4" onSubmit={e=>{e.preventDefault();if(!people.length){setAsked(true);return;}void start(groupId,people);}}>
        <Field label={t("chat.titleLabel",locale)} htmlFor="chat-group-name" required><Input id="chat-group-name" value={title} onChange={e=>setTitle(e.target.value)} maxLength={120} required pattern=".*\S.*" title={t("chat.nameTheGroup",locale)} data-missing={t("chat.nameTheGroup",locale)}/></Field>
        <PeoplePicker key="group" farm={farm} locale={locale} selected={people} onChange={setPeople}/>
        {asked&&!people.length?<p role="alert" className="text-sm font-medium text-status-overdue">{t("chat.needPeople",locale)}</p>:null}
        <p className="text-sm text-ink-muted">{t("chat.history",locale)}</p>
        <TaskState {...task} locale={locale}/>
        <DialogActions cancelLabel={t("common.cancel",locale)}>
          <Button type="submit" loading={task.busy}>{t("chat.create",locale)}</Button>
        </DialogActions>
      </form>}
  </div>;
}

/**
 * The conversation list, as WhatsApp lays it out (founder, 16 Dec 2026: "clean and follow the same
 * UI layout and rules as WhatsApp"): a search box and the new-chat button on top, then one row per
 * conversation (who, the time, a green count of what is unread), and the privacy line small at
 * the foot. It refreshes itself (a change signal, every 30 seconds, and on coming back online),
 * so there is no Refresh button.
 */
export function ChatHome({farm,jobs,locale}:{farm:string;/** Whether this person follows work with contractors. */jobs:boolean;locale:Lang}) {
  const [rooms,setRooms]=useState<ChatSummary[]>([]),[more,setMore]=useState(false),[ready,setReady]=useState(false);
  const [find,setFind]=useState("");
  const task=useChatTask();
  const {run}=task;
  const load=useCallback(async(offset=0)=>{
    try {
      const result=await chatRequest(`?farm=${farm}&offset=${offset}`);
      setRooms(previous=>offset?[...new Map([...previous,...result.data].map((room:ChatSummary)=>[room.id,room])).values()]:result.data);setMore(result.data.length===CHAT_PAGE);setReady(true);
    } catch(error) {
      if(error instanceof Error&&error.message==="forbidden"){setRooms([]);setMore(false);setReady(false);}
      throw error;
    }
  },[farm]);
  useEffect(()=>{void run(()=>load());},[load,run]);
  useEffect(()=>{
    const db=createClient();
    const refresh=()=>{if(document.visibilityState==="visible")void run(()=>load());};
    const channel=db.channel(`chat-list:${farm}`).on("postgres_changes",{event:"UPDATE",schema:"public",table:"chat_conversations",filter:`farm_id=eq.${farm}`},refresh).subscribe();
    const timer=setInterval(refresh,30000);
    window.addEventListener("online",refresh);
    document.addEventListener("visibilitychange",refresh);
    return()=>{clearInterval(timer);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh);void db.removeChannel(channel);};
  },[farm,load,run]);
  const nameOf=useCallback((room:ChatSummary)=>room.kind==="direct"?room.people.join(", ")||t("chat.direct",locale):room.title,[locale]);
  // Search as WhatsApp does: the loaded conversations, by name or member, as you type.
  const shown=useMemo(()=>{
    const q=find.trim().toLocaleLowerCase();
    return q?rooms.filter(room=>nameOf(room).toLocaleLowerCase().includes(q)||room.people.some(p=>p.toLocaleLowerCase().includes(q))):rooms;
  },[rooms,find,nameOf]);
  const lang=dateTag(locale);

  return <div className="flex flex-col gap-3">
    <div className="flex items-center gap-2">
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">{t("chat.findChat",locale)}</span>
        <SearchIcon aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-lg text-ink-subtle"/>
        <input type="search" value={find} onChange={e=>setFind(e.target.value)} maxLength={120} placeholder={t("chat.findChat",locale)}
          className="focus-ring h-12 w-full rounded-full border border-transparent bg-surface-sunken pl-11 pr-4 text-base text-ink placeholder:text-ink-subtle focus:border-brand-300 sm:h-11"/>
      </label>
      <DialogForm trigger={<><ComposeIcon className="text-lg"/><span className="hidden sm:inline">{t("chat.new",locale)}</span></>} triggerLabel={t("chat.new",locale)}
        triggerClassName="rounded-full" title={t("chat.new",locale)} closeLabel={t("ui.close",locale)}>
        <NewChat farm={farm} locale={locale}/>
      </DialogForm>
    </div>
    <TaskState {...task} locale={locale}/>

    {jobs||shown.length?<ul className="divide-y divide-edge-soft overflow-hidden rounded-2xl border border-edge-soft bg-surface shadow-card">
      {/* Job discussions with partners live on their jobs: one row to them, as WhatsApp keeps
          Archived at the top of the list. */}
      {jobs?<li><Link href="/work" className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-surface-hover">
        <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-surface-sunken text-xl text-ink-muted"><WorkIcon/></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-semibold text-ink">{t("chat.jobDiscussions",locale)}</span>
          <span className="truncate text-sm text-ink-muted">{t("chat.jobDiscussionsHint",locale)}</span>
        </span>
        <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle"/>
      </Link></li>:null}
      {shown.map(room=>{
        const name=nameOf(room);
        const unread=room.unread>0;
        const at=room.updated_at&&!Number.isNaN(Date.parse(room.updated_at))?room.updated_at:null;
        const day=at?chatDayKey(at):null;
        const when=!at||!day?null:day===chatDayKey(new Date())?chatTime(at,lang):chatDayLabel(day,new Date(),lang,{today:t("chat.today",locale),yesterday:t("chat.yesterday",locale)});
        return <li key={room.id}><Link href={`/chat/${room.id}`} className="flex min-h-[72px] items-center gap-3 px-4 py-3 hover:bg-surface-hover">
          {room.kind==="group"
            ?<span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-tint text-xl text-brand-ink ring-1 ring-inset ring-brand-ink/20"><ChatIcon/></span>
            :<ChatAvatar id={room.id} name={name} size="lg"/>}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className={`min-w-0 truncate text-base ${unread?"font-bold text-ink":"font-semibold text-ink"}`}>{name}</span>
              {when&&at?<time dateTime={at} className={`shrink-0 text-xs ${unread?"font-semibold text-brand-ink":"text-ink-subtle"}`}>{when}</time>:null}
            </span>
            <span className="flex items-center justify-between gap-2">
              <span className={cn("min-w-0 truncate text-sm",unread?"text-ink":"text-ink-muted",room.last?.deleted&&"italic")}>{lastLine(room,locale)}</span>
              {unread?<span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-600 px-1.5 text-2xs font-bold text-white">
                <span aria-hidden>{room.unread}</span><span className="sr-only">{t("chat.unread",locale).replace("{count}",String(room.unread))}</span>
              </span>:null}
            </span>
          </span>
        </Link></li>;
      })}
    </ul>:null}
    {ready&&!rooms.length?<p className="px-1 text-sm text-ink-muted">{t("chat.empty",locale)}</p>:null}
    {ready&&rooms.length>0&&!shown.length?<p className="px-1 text-sm text-ink-muted">{t("chat.noMatch",locale)}</p>:null}
    {more?<Button variant="secondary" loading={task.busy} onClick={()=>void task.run(()=>load(rooms.length))}>{t("chat.more",locale)}</Button>:null}
    <p className="flex items-start justify-center gap-1.5 px-4 pt-2 text-center text-xs text-ink-subtle">
      <LockIcon aria-hidden className="mt-0.5 shrink-0"/>{t("chat.privacy",locale)}
    </p>
  </div>;
}
