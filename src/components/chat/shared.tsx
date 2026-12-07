"use client";
import { useMemo, useState } from "react";
import { createSingleFlight } from "@/lib/single-flight";
import { t, type Lang } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReportPending } from "@/components/ui/pending-guard";
import { CHAT_PAGE, type ChatPerson } from "@/lib/chat/protocol";

export async function chatRequest(path: string, body?: unknown) {
  const response=await fetch(`/api/chat${path}`,{cache:"no-store",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  if(!response.ok)throw new Error(response.status===403||response.status===401?"forbidden":"chat-failed");
  return response.json();
}
export function useChatTask() {
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const flight=useMemo(()=>createSingleFlight<[()=>Promise<void>]>(async work=>{
    setBusy(true);setError(false);
    try{await work();}catch{setError(true);}finally{setBusy(false);}
  }),[]);
  return {busy,error,run:flight.run};
}
export function TaskState({busy,error,locale}:{busy:boolean;error:boolean;locale:Lang}) {
  return <><ReportPending pending={busy}/>{error?<p role="alert" className="text-sm text-status-overdue">{t("chat.failed",locale)}</p>:null}</>;
}
export function PeoplePicker({farm,locale,selected,onChange}:{farm:string;locale:Lang;selected:string[];onChange:(ids:string[])=>void}) {
  const [search,setSearch]=useState(""),[people,setPeople]=useState<ChatPerson[]>([]),[more,setMore]=useState(false);
  const task=useChatTask();
  const load=(append:boolean)=>task.run(async()=>{
    const result=await chatRequest(`?farm=${farm}&people=1&search=${encodeURIComponent(search)}&offset=${append?people.length:0}`);
    setPeople(append?[...people,...result.data]:result.data);setMore(result.data.length===CHAT_PAGE);
  });
  return <div className="flex flex-col gap-3">
    <label className="text-sm font-medium">{t("chat.findPeople",locale)}<Input value={search} onChange={e=>setSearch(e.target.value)} maxLength={120}/></label>
    <Button variant="secondary" loading={task.busy} onClick={()=>void load(false)}>{t("chat.findPeople",locale)}</Button>
    <TaskState {...task} locale={locale}/>
    {people.map(person=><label key={person.id} className="flex min-h-[44px] items-center gap-3 text-sm">
      <input type="checkbox" checked={selected.includes(person.id)} onChange={e=>onChange(e.target.checked?[...selected,person.id]:selected.filter(id=>id!==person.id))}/>{person.name}
    </label>)}
    {more?<Button variant="secondary" loading={task.busy} onClick={()=>void load(true)}>{t("chat.more",locale)}</Button>:null}
    <p className="text-sm text-sand-600">{t("chat.selected",locale).replace("{count}",String(selected.length))}</p>
  </div>;
}

/*
 * Who said it, at a glance (7 Dec 2026). Every message was the same white box with the name in
 * small grey type, so a conversation read as a list of forms. A person now has initials in a
 * round badge and a name colour that stay the same everywhere (picked from their id, so it does
 * not change when the list reorders), from the brand's own fills only: green, gold, charcoal
 * and the two soft tints. Two people can share a tone; the initials still tell them apart.
 */
const TONES = [
  { badge: "bg-brand-600 text-white", name: "text-brand-ink" },
  { badge: "bg-accent text-accent-on-fill", name: "text-accent-ink" },
  { badge: "bg-sand-800 text-sand-50", name: "text-ink" },
  { badge: "bg-brand-tint text-brand-ink ring-1 ring-inset ring-brand-ink/20", name: "text-brand-ink" },
  { badge: "bg-accent-tint text-accent-ink ring-1 ring-inset ring-accent-ink/25", name: "text-accent-ink" },
] as const;
/**
 * A tone from an id, or from a position: inside a conversation the members are numbered (in id
 * order, so it is the same for everyone and between visits), which keeps five people in five
 * different tones; the conversation list, which has no member ids, hashes the room's id.
 */
export function personTone(id: string, index?: number) {
  if (index !== undefined && index >= 0) return TONES[index % TONES.length];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TONES[hash % TONES.length];
}
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}
export function ChatAvatar({ id, name, size = "md", index }: { id: string; name: string; size?: "md" | "lg"; index?: number }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-bold ${size === "lg" ? "size-11 text-sm" : "size-8 text-2xs"} ${personTone(id, index).badge}`}
    >
      {initials(name)}
    </span>
  );
}
