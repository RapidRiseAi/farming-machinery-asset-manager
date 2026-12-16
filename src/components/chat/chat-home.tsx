"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { t, localeOf, type Lang } from "@/lib/i18n";
import { CHAT_PAGE, type ChatSummary } from "@/lib/chat/protocol";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogForm } from "@/components/ui/dialog-form";
import { ChatIcon, ChevronRightIcon, ComposeIcon, LockIcon, SearchIcon, WorkIcon } from "@/components/ui/icons";
import { ChatAvatar, chatRequest, PeoplePicker, TaskState, useChatTask } from "./shared";
import { chatDayKey, chatDayLabel, chatTime } from "./timeline";

/**
 * The conversation list, as WhatsApp lays it out (founder, 16 Dec 2026: "clean and follow the same
 * UI layout and rules as WhatsApp"): a search box and the new-chat button on top, then one row per
 * conversation (who, the time, a green count of what is unread), and the privacy line small at
 * the foot. It refreshes itself (a change signal, every 30 seconds, and on coming back online),
 * so there is no Refresh button.
 */
export function ChatHome({farm,locale}:{farm:string;locale:Lang}) {
  const [rooms,setRooms]=useState<ChatSummary[]>([]),[more,setMore]=useState(false),[ready,setReady]=useState(false);
  const [kind,setKind]=useState("direct"),[title,setTitle]=useState(""),[people,setPeople]=useState<string[]>([]);
  const [find,setFind]=useState("");
  const [id,setId]=useState(""); const router=useRouter(), task=useChatTask();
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
  useEffect(()=>{setId(crypto.randomUUID());void run(()=>load());},[load,run]);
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
  const lang=localeOf(locale)==="af"?"af-ZA":"en-ZA";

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
        <div className="flex flex-col gap-4 p-4">
          <div role="group" aria-label={t("chat.kind",locale)} className="inline-flex w-full rounded-full bg-surface-sunken p-1">
            {(["direct","group"] as const).map(k=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>{setKind(k);if(k==="direct")setPeople(p=>p.slice(0,1));}}
              className={`focus-ring min-h-[44px] flex-1 rounded-full text-sm font-semibold transition-colors ${kind===k?"bg-surface text-brand-ink shadow-xs":"text-ink-muted"}`}>
              {k==="direct"?t("chat.direct",locale):t("chat.group",locale)}
            </button>)}
          </div>
          {kind==="group"?<label className="text-sm font-medium">{t("chat.titleLabel",locale)}<Input value={title} onChange={e=>setTitle(e.target.value)} maxLength={120}/></label>:null}
          <PeoplePicker farm={farm} locale={locale} selected={people} onChange={setPeople} single={kind==="direct"}/>
          {kind==="group"?<p className="text-sm text-ink-muted">{t("chat.history",locale)}</p>:null}
          <TaskState {...task} locale={locale}/>
          <Button loading={task.busy} disabled={!id||!people.length||(kind==="direct"&&people.length!==1)||(kind==="group"&&!title.trim())}
            onClick={()=>void task.run(async()=>{const result=await chatRequest("",{action:"create",id,farm,kind,title,people});router.push(`/chat/${result.data}`);})}>{t("chat.create",locale)}</Button>
        </div>
      </DialogForm>
    </div>
    <TaskState {...task} locale={locale}/>

    <ul className="divide-y divide-edge-soft overflow-hidden rounded-2xl border border-edge-soft bg-surface shadow-card">
      {/* Job discussions with partners live on their jobs: one row to them, as WhatsApp keeps
          Archived at the top of the list. */}
      <li><Link href="/work" className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-surface-hover">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-surface-sunken text-xl text-ink-muted"><WorkIcon/></span>
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{t("chat.jobDiscussions",locale)}</span>
        <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle"/>
      </Link></li>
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
              <span className="min-w-0 truncate text-sm text-ink-muted">{room.kind==="group"?room.people.join(", "):t("chat.direct",locale)}</span>
              {unread?<span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-600 px-1.5 text-2xs font-bold text-white">
                <span aria-hidden>{room.unread}</span><span className="sr-only">{t("chat.unread",locale).replace("{count}",String(room.unread))}</span>
              </span>:null}
            </span>
          </span>
        </Link></li>;
      })}
    </ul>
    {ready&&!rooms.length?<p className="px-1 text-sm text-ink-muted">{t("chat.empty",locale)}</p>:null}
    {ready&&rooms.length>0&&!shown.length?<p className="px-1 text-sm text-ink-muted">{t("chat.noMatch",locale)}</p>:null}
    {more?<Button variant="secondary" loading={task.busy} onClick={()=>void task.run(()=>load(rooms.length))}>{t("chat.more",locale)}</Button>:null}
    <p className="flex items-start justify-center gap-1.5 px-4 pt-2 text-center text-xs text-ink-subtle">
      <LockIcon aria-hidden className="mt-0.5 shrink-0"/>{t("chat.privacy",locale)}
    </p>
  </div>;
}
