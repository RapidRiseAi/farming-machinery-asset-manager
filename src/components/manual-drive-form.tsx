"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { LIMITS } from "@/lib/limits";
import { manualDriveArgs, manualDriveKey, readManualDriveDraft, type DriveVehicle, type ManualDriveDraft, type ManualDriveContext } from "@/lib/manual-driving";
import { lastReadingLine } from "@/lib/format";
import { DialogActions, DialogFields, DialogSection, useDialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input, controlBase } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Button } from "@/components/ui/button";
import { ReportPending } from "@/components/ui/pending-guard";
import { DrivingLocation } from "@/components/driving-location";
import { markTrackAfterStart } from "@/lib/native/track-after-start";

type Person={id:string;name:string};
export type ManualDriveSave=(draft:ManualDriveDraft,context:ManualDriveContext)=>Promise<{ok:boolean;reason?:"invalid"|"changed"|"forbidden"|"backwards"|"stale"|"ended"|"driving"|"order"}>;
export function ManualDriveForm({context,user,locale,manage,vehicles,drivers,initial,mapOn,save,fixedVehicle=false,askEnd=false,doneHref}: {
  context:ManualDriveContext;user:string;locale:Lang;manage:boolean;vehicles:DriveVehicle[];drivers:Person[];
  initial:Partial<ManualDriveDraft>;mapOn:boolean;save:ManualDriveSave;
  /** The vehicle is known (its sticker was scanned) and named by the dialog: it is not asked for. */
  fixedVehicle?:boolean;
  /** The drive went quiet a while ago: ask when it was over, the driver as well as the office. */
  askEnd?:boolean;
  /** Where the person goes once it is saved: the driving card, where recording the route starts. Left out, they stay. */
  doneHref?:string;
}) {
  const [draft,setDraft]=useState<ManualDriveDraft|null>(null),[busy,setBusy]=useState(false),[failure,setFailure]=useState<string|null>(null),[saved,setSaved]=useState(false);
  const locked=useRef(false),router=useRouter(),{close}=useDialogForm();
  const key=manualDriveKey(user,context);
  const endAsked=askEnd&&context.kind==="end";
  const [adoptPlan,setAdoptPlan]=useState(false);
  const [track,setTrack]=useState(true);
  useEffect(()=>{
    if(!adoptPlan||!draft||initial.planVersion===undefined||draft.planVersion===initial.planVersion)return;
    const value={...draft,planVersion:initial.planVersion,destination:initial.destination??"",stops:initial.stops??""};
    setDraft(value);setAdoptPlan(false);setFailure(null);
    try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}
  },[adoptPlan,draft,initial.planVersion,initial.destination,initial.stops,key]);
  // The component is keyed by user, farm, session and event kind by its parent.
  const initialRef=useRef(initial);
  useEffect(()=>{let recovered:ManualDriveDraft|null=null;try{recovered=readManualDriveDraft(sessionStorage.getItem(key));}catch{}
    // A draft for another vehicle does not follow somebody to this one's sticker.
    if(fixedVehicle&&recovered&&recovered.machine!==initialRef.current.machine)recovered=null;
    setDraft(recovered??{request:crypto.randomUUID(),machine:"",driver:user,at:"",location:"",notes:"",km:"",destination:"",stops:"",lat:"",lng:"",planVersion:"0",...initialRef.current});
  },[key,user,fixedVehicle]);
  const update=(value:ManualDriveDraft)=>{setDraft(value);try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}};
  useEffect(()=>{if(saved&&!busy){const timer=setTimeout(()=>{close();if(doneHref)router.push(doneHref);else router.refresh();},0);return()=>clearTimeout(timer);}},[saved,busy,close,router,doneHref]);
  if(!draft)return <p className="p-4">{t("manualDrive.loading",locale)}</p>;
  const field=(name:keyof ManualDriveDraft,value:string)=>update({...draft,[name]:value});
  // Kilometres are asked of a vehicle that counts them, once it is known which: a tractor's clock counts hours. What is
  // typed also moves the vehicle's own reading forward, so a service due by km hears of it (20261229100000).
  const vehicle=vehicles.find(v=>v.id===draft.machine);
  const asksKm=!!draft.machine&&(vehicle?.meter_type??"km")==="km";
  const kmField=asksKm?<Field label={t("manualDrive.km",locale)} htmlFor={`${key}-km`} hint={lastReadingLine(vehicle?.current_reading,"km",vehicle?.current_reading_date,locale)??t("manualDrive.kmHint",locale)}>
    <Input id={`${key}-km`} inputMode="decimal" step="0.1" value={draft.km} onChange={e=>field("km",e.target.value)} maxLength={12}/>
  </Field>:null;
  const locationField=<Field label={t("driving.location",locale)} htmlFor={`${key}-location`} required={context.kind==="arrive"}><Input id={`${key}-location`} value={draft.location} maxLength={200} required={context.kind==="arrive"} onChange={e=>field("location",e.target.value)}/></Field>;
  const destinationField=<Field label={t(context.kind==="start"&&!context.session?"road.whereTo":"manualDrive.destination",locale)} htmlFor={`${key}-destination`}><Input id={`${key}-destination`} value={draft.destination} maxLength={200} onChange={e=>field("destination",e.target.value)}/></Field>;
  // Recording the route starts with the drive (open request 45: "start tracking"), on your own drive
  // where the map is on; the route recorder on the driving card picks it up (track-after-start.ts).
  const trackOffered=context.kind==="start"&&!context.session&&mapOn&&draft.driver===user;
  return <form onSubmit={event=>{
    event.preventDefault();if(locked.current)return;
    const form=new FormData(event.currentTarget);
    const value={...draft,km:asksKm?draft.km:"",lat:mapOn?String(form.get("lat")||draft.lat):"",lng:mapOn?String(form.get("lng")||draft.lng):""};
    update(value);
    if(!manualDriveArgs(value,context)){setFailure("invalid");return;}
    locked.current=true;setBusy(true);setFailure(null);
    void save(value,context).then(result=>{if(result.ok){try{sessionStorage.removeItem(key);}catch{}if(trackOffered&&track)markTrackAfterStart();setSaved(true);}else setFailure(result.reason??"invalid");})
      .catch(()=>setFailure("connection")).finally(()=>{locked.current=false;setBusy(false);});
  }}>
    <ReportPending pending={busy}/>
    <fieldset disabled={busy||saved} className="contents">
      <DialogFields>
        {context.session?<p className="sm:col-span-2">{drivers.find(p=>p.id===draft.driver)?.name??draft.driver} · {vehicles.find(p=>p.id===draft.machine)?.name??draft.machine}</p>:null}
        {!context.session?<>
          {fixedVehicle?null:<Field label={t("driving.vehicle",locale)} htmlFor={`${key}-machine`} required><Select id={`${key}-machine`} value={draft.machine} required onChange={e=>field("machine",e.target.value)}>
            <option value="">{t("driving.choose",locale)}</option>{vehicles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </Select></Field>}
          {manage?<Field label={t("driving.driver",locale)} htmlFor={`${key}-driver`}><Select id={`${key}-driver`} value={draft.driver} onChange={e=>field("driver",e.target.value)}>{drivers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>:null}
        </>:null}
        {/* The few things that matter first (27 Dec 2026, open request 45: "simplified ... not over
            complicated"); everything else waits under More details, still saved with the rest. */}
        {endAsked?<Field label={t("driving.endedAt",locale)} htmlFor={`${key}-ended`} hint={t("driving.endedAtHint",locale)}><Input id={`${key}-ended`} type="datetime-local" value={draft.at} onChange={e=>field("at",e.target.value)}/></Field>:null}
        {context.kind==="start"?destinationField:null}
        {context.kind==="arrive"||context.kind==="depart"?locationField:null}
        {kmField}
        {context.kind==="arrive"&&mapOn&&draft.driver===user?<DrivingLocation locale={locale}/>:null}
        {trackOffered?<label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-sand-200 bg-surface px-3.5 py-2 sm:col-span-2">
          <input type="checkbox" className="size-5 shrink-0" checked={track} onChange={e=>setTrack(e.target.checked)}/>
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-semibold text-ink">{t("road.trackRoute",locale)}</span>
            <span className="text-xs text-ink-muted">{t("road.trackRouteHint",locale)}</span>
          </span>
        </label>:null}
        <DialogSection title={t("road.moreDetails",locale)}>
          {context.kind!=="arrive"&&context.kind!=="depart"?locationField:null}
          {context.kind!=="start"?destinationField:null}
          <Field label={t("manualDrive.stops",locale)} htmlFor={`${key}-stops`} hint={t("manualDrive.stopsHint",locale)}>
            <textarea id={`${key}-stops`} className={`${controlBase} min-h-[120px] py-3`} value={draft.stops} maxLength={LIMITS.drivingStopsTextChars.value} onChange={e=>field("stops",e.target.value)}/>
          </Field>
          {manage&&!endAsked?<Field label={t("driving.time",locale)} htmlFor={`${key}-at`} hint={t("driving.timeHint",locale)}><Input id={`${key}-at`} type="datetime-local" value={draft.at} onChange={e=>field("at",e.target.value)}/></Field>:null}
          <Field label={t("driving.notes",locale)} htmlFor={`${key}-notes`}><Input id={`${key}-notes`} value={draft.notes} maxLength={2000} onChange={e=>field("notes",e.target.value)}/></Field>
          {context.kind!=="arrive"&&mapOn&&draft.driver===user?<DrivingLocation locale={locale}/>:null}
          <p className="text-sm text-ink-muted sm:col-span-2">{t("manualDrive.draftHint",locale)}</p>
        </DialogSection>
        {failure?<p role="alert" className="text-sm text-status-overdue sm:col-span-2">{t(failure==="ended"?"manualDrive.ended":failure==="stale"?"manualDrive.stale":failure==="changed"?"manualDrive.changed":failure==="forbidden"?"manualDrive.forbidden":failure==="backwards"?"manualDrive.backwards":failure==="driving"?"manualDrive.driving":failure==="order"?"manualDrive.order":"manualDrive.failed",locale)}</p>:null}
        {failure==="ended"?<Button variant="secondary" onClick={()=>{setFailure(null);router.refresh();}}>{t("manualDrive.refresh",locale)}</Button>:null}
        {failure==="stale"?<Button variant="secondary" onClick={()=>{setAdoptPlan(true);router.refresh();}}>{t("manualDrive.reloadPlan",locale)}</Button>:null}
        {failure==="changed"?<Button variant="secondary" onClick={()=>{
          const value={request:crypto.randomUUID(),machine:"",driver:user,at:"",location:"",notes:"",km:"",destination:"",stops:"",lat:"",lng:"",planVersion:"0",...initial};
          update(value);setFailure(null);
        }}>{t("manualDrive.discardDraft",locale)}</Button>:null}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel",locale)}><SubmitButton disabled={busy||saved}>{t(busy?"manualDrive.saving":context.kind==="start"?"road.startNow":context.kind==="end"?"road.finish":"common.save",locale)}</SubmitButton></DialogActions>
    </fieldset>
  </form>;
}
