"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { JOB_TYPES, type JobType } from "@/lib/job-options";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Button, type ButtonVariant, type ButtonSize, buttonVariants } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";
import { createJobCard } from "./actions";
import { createWorkRequest } from "../work/actions";
import { chipClass } from "@/components/ui/chip";
import { usePathname } from "next/navigation";

export type JobMachine = { id: string; name: string; farm_id: string; allowExternal?: boolean };
export type JobContractor = { id: string; name: string; farm_id: string };
type Props = {
  machines: JobMachine[]; contractors: JobContractor[]; isContractor: boolean; locale: Lang; actorId: string;
  defaultType?: JobType; sourceFault?: { id: string; description: string | null };
  triggerVariant?: ButtonVariant; triggerSize?: ButtonSize;
  /** Opens on arrival, for a day chosen on the calendar. */
  day?: string | null;
  /** From the work requests: a contractor on FLEETWISE does it, so who does the work is not asked. */
  onlyContractor?: boolean;
};
type IntakeDraft = {
  capture: string; mode: "internal" | "connected" | "external"; machineId: string; jobType: JobType;
  contractorId: string; providerName: string; description: string;
};
const isCapture = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function NewJobCard(props: Props) {
  const title = t(props.onlyContractor ? "work.ask" : "jobcards.startNew", props.locale);
  return (
    <DialogForm trigger={title} triggerVariant={props.triggerVariant} triggerSize={props.triggerSize} triggerIcon={<PlusIcon />} title={title} description={props.machines.length === 1 ? props.machines[0].name : undefined} closeLabel={t("ui.close", props.locale)} size="md" defaultOpen={!!props.day}>
      <IntakeForm {...props} />
    </DialogForm>
  );
}

// Mount only when a creation dialog opens. The same asset has several entry points,
// and closed dialogs must not overwrite another entry point's unfinished draft. Opened for one machine (its own
// page), the draft is that machine's: an unfinished one for another must not lock this form (29 Dec 2026).
function IntakeForm({ machines, contractors, isContractor, locale, actorId, defaultType = "repair", sourceFault, day, onlyContractor = false }: Props) {
  const key = `fleetwise:job-intake-draft:${actorId}:${sourceFault?.id ?? (onlyContractor ? "contractor" : machines.length === 1 ? `machine-${machines[0].id}` : "general")}`;
  const uid = useId();
  const here = usePathname();
  const initial = JSON.stringify({ capture: "", mode: isContractor ? "external" : onlyContractor ? "connected" : "internal", machineId: machines.length === 1 ? machines[0].id : "", jobType: defaultType, contractorId: onlyContractor && contractors.length === 1 ? contractors[0].id : "", providerName: "", description: sourceFault?.description ?? "" } satisfies IntakeDraft);
  const [draft, setDraft] = useState<IntakeDraft>(() => JSON.parse(initial));
  const [loaded, setLoaded] = useState(false);
  const [restored, setRestored] = useState(false);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    const fresh: IntakeDraft = { ...JSON.parse(initial), capture: crypto.randomUUID() };
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<IntakeDraft>;
        if (isCapture(saved.capture) && ["internal", "connected", "external"].includes(saved.mode ?? "")
          && JOB_TYPES.includes(saved.jobType as JobType)
          && [saved.machineId, saved.contractorId, saved.providerName, saved.description].every((value) => typeof value === "string")) {
          setDraft(saved as IntakeDraft);
          setRestored(true);
        } else setDraft(fresh);
      } else setDraft(fresh);
    } catch { setDraft(fresh); setStorageError(true); }
    setLoaded(true);
  }, [initial, key]);
  const persist = (next: IntakeDraft) => {
    try { localStorage.setItem(key, JSON.stringify(next)); setStorageError(false); }
    catch { setStorageError(true); }
  };
  const change = (patch: Partial<IntakeDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    persist(next);
  };
  const discard = () => {
    const fresh: IntakeDraft = { ...JSON.parse(initial), capture: crypto.randomUUID() };
    setDraft(fresh);
    setRestored(false);
    try { localStorage.removeItem(key); } catch { /* Online submission remains available. */ }
  };
  const machine = machines.find((entry) => entry.id === draft.machineId);
  const connected = draft.mode === "connected";
  const linked = contractors.filter((contractor) => contractor.farm_id === machine?.farm_id);
  const eligibleMachines = draft.mode !== "internal" && !isContractor ? machines.filter((entry) => entry.allowExternal) : machines;
  const unavailableDraft = restored && ((!!draft.machineId && !eligibleMachines.some((entry) => entry.id === draft.machineId)) || (isContractor && draft.mode !== "external"));
  const canGoExternal = machines.some((entry) => entry.allowExternal);
  const modes: { value: IntakeDraft["mode"]; title: string; hint: string }[] = [
    { value: "internal", title: t("jobview.new.ours", locale), hint: t("jobview.new.oursHint", locale) },
    ...(canGoExternal ? [
      { value: "connected" as const, title: t("jobview.new.connected", locale), hint: t("jobview.new.connectedHint", locale) },
      { value: "external" as const, title: t("jobview.new.outside", locale), hint: t("jobview.new.outsideHint", locale) },
    ] : []),
  ];

  return (
    <form action={connected ? createWorkRequest : createJobCard} data-offline-create={connected ? "work_request" : "job_card"} data-offline-id="intake_capture" onSubmit={() => persist(draft)} className="flex flex-col gap-4">
      <input type="hidden" name="intake_capture" value={draft.capture} />
      <input type="hidden" name="farm_id" value={machine?.farm_id ?? ""} />
      {sourceFault ? <input type="hidden" name="fault_id" value={sourceFault.id} /> : null}
      <input type="hidden" name="work_mode" value={draft.mode === "internal" ? "internal" : "external"} />
      {connected ? <><input type="hidden" name="kind" value={draft.jobType === "scheduled_service" ? "service" : draft.jobType} /><input type="hidden" name="priority" value="normal" /><input type="hidden" name="from" value={here} /></> : null}
      {restored ? <p role="status" className="text-sm text-sand-600">{t(unavailableDraft ? "jobcards.workflow.intakeDraftUnavailable" : "jobcards.draftRestored", locale)}</p> : null}
      {storageError ? <p role="status" className="text-sm text-status-due">{t("jobcards.workflow.draftStorageUnavailable", locale)}</p> : null}
      <fieldset disabled={!loaded || unavailableDraft} className="min-w-0">
        <DialogFields columns={1}>
          {/* Started from one machine or one problem, it is that machine: the title says so. */}
          {machines.length === 1 && draft.machineId === machines[0].id ? (
            <input type="hidden" name="machine_id" value={draft.machineId} />
          ) : (
            <Field label={t("jobcards.whichMachineLabel", locale)} htmlFor={`${uid}-machine`} required>
              <Select id={`${uid}-machine`} name="machine_id" value={eligibleMachines.some((entry) => entry.id === draft.machineId) ? draft.machineId : ""} onChange={(event) => change({ machineId: event.target.value, contractorId: onlyContractor ? draft.contractorId : "" })} required>
                <option value="" disabled>{t("jobcards.pickMachine", locale)}</option>
                {eligibleMachines.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </Select>
            </Field>
          )}

          {/* Who does the work decides everything after it, so it is a visible choice,
              not a dropdown. Real radios: arrow keys and screen readers work as usual. */}
          {isContractor ? (
            <p className="text-sm text-sand-600">{t("jobview.new.contractorHint", locale)}</p>
          ) : onlyContractor ? null : (
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium text-sand-900">{t("jobcards.workflow.whoWorks", locale)}</legend>
              <div className="flex flex-col gap-2">
                {modes.map((option) => {
                  const selected = draft.mode === option.value;
                  return (
                    <label key={option.value} className={`focus-within:ring-2 focus-within:ring-brand-500/40 flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-colors ${selected ? "border-brand-600 bg-brand-tint" : "border-sand-200 bg-surface hover:bg-sand-50"}`}>
                      <input
                        type="radio"
                        name={`${uid}-mode`}
                        value={option.value}
                        checked={selected}
                        onChange={() => change({ mode: option.value, contractorId: "", machineId: option.value !== "internal" && !machine?.allowExternal ? "" : draft.machineId })}
                        className="mt-1 size-5 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-sand-900">{option.title}</span>
                        <span className="block text-xs text-sand-600">{option.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          {connected ? linked.length > 0 ? (
            <Field label={t("work.contractor", locale)} htmlFor={`${uid}-contractor`} required>
              <Select id={`${uid}-contractor`} name="workshop_id" value={linked.some((entry) => entry.id === draft.contractorId) ? draft.contractorId : ""} onChange={(event) => change({ contractorId: event.target.value })} required>
                <option value="" disabled>{t("jobcards.workflow.chooseContractor", locale)}</option>
                {linked.map((contractor) => <option key={contractor.id} value={contractor.id}>{contractor.name}</option>)}
              </Select>
            </Field>
          ) : machine ? <p className="text-sm text-sand-600">{t("work.noContractors", locale)} <Link href="/partners" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("nav.partners", locale)}</Link></p> : null : draft.mode === "external" && !isContractor ? (
            <Field label={t("jobcards.workflow.providerName", locale)} htmlFor={`${uid}-provider`} required>
              <Input id={`${uid}-provider`} name="external_provider_name" value={draft.providerName} onChange={(event) => change({ providerName: event.target.value })} required maxLength={200} />
            </Field>
          ) : null}

          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium text-sand-900">{t("jobcards.whatKindLabel", locale)}</legend>
            <div className="flex flex-wrap gap-2">
              {JOB_TYPES.map((kind) => {
                const selected = draft.jobType === kind;
                return (
                  <label key={kind} className={chipClass(selected, "focus-within:ring-2 focus-within:ring-brand-600")}>
                    <input type="radio" className="sr-only" name={connected ? "job_type" : "type"} value={kind} checked={selected} onChange={() => change({ jobType: kind })} />
                    {t(`jobType.${kind}`, locale)}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* A contractor on FLEETWISE answers with a day of their own; our own job cards say theirs here. */}
          {connected ? null : (
            <Field label={t("jobview.new.day", locale)} htmlFor={`${uid}-day`} hint={t("jobview.new.dayHint", locale)}>
              <Input id={`${uid}-day`} name="date_in" type="date" defaultValue={day ?? todayLocal()} />
            </Field>
          )}

          <Field label={t(draft.jobType === "repair" ? "jobcards.qWrong" : "work.descPlaceholder", locale)} htmlFor={`${uid}-reason`} required>
            <Textarea id={`${uid}-reason`} name={connected ? "description" : "reported_problem"} value={draft.description} onChange={(event) => change({ description: event.target.value })} rows={3} required />
          </Field>
        </DialogFields>
      </fieldset>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        {restored ? <Button type="button" variant="ghost" disabled={!loaded} onClick={discard}>{t("jobcards.workflow.discardDraft", locale)}</Button> : null}
        <SubmitButton variant="primary" disabled={!loaded || unavailableDraft || (connected && !!machine && linked.length === 0)}>{t(connected ? "work.send" : "jobcards.createIt", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
