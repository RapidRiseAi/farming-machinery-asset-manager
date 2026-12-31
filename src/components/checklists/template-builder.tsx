"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import {
  CHECKLIST_FIELD_TYPES,
  fieldTypeLabel,
  DEFAULT_RATING_MAX,
  type ChecklistFieldType,
} from "@/lib/checklists";
import { machineTypesFor, typeLabel } from "@/lib/machine-options";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/cn";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Flash } from "@/components/ui/flash";
import {
  PlusIcon, CheckIcon, TrashIcon, ChevronUpIcon, ChevronDownIcon,
} from "@/components/ui/icons";
import { saveChecklistTemplate, type TemplatePayload } from "@/app/(app)/checklists/actions";
import { isNavigationSignal } from "@/lib/single-flight";
import { typedNumber } from "@/lib/typed-number";

type BuilderField = {
  /** The question's own row, so that a change keeps it: what was answered before still knows its question. */
  id?: string;
  field_type: ChecklistFieldType;
  label: string;
  required: boolean;
  help_text: string;
  rating_max: number;
  /** "" = this answer never raises a fault, which is how every older field behaves. */
  fail_when: "" | "checked" | "unchecked" | "below" | "above";
  fail_threshold: string;
  fail_urgency: "can_work" | "limping" | "stopped";
  /** When this fails, also open a job card (20261211130000), not only a fault. */
  fail_opens_job: boolean;
  /**
   * UI only, never posted: whether this field's extra options (help text, rating
   * scale, defect rule) are showing. The payload is mapped field by field, so this
   * cannot leak into a save.
   */
  more?: boolean;
};

const EMPTY_FIELD: BuilderField = {
  field_type: "checkbox",
  label: "",
  required: false,
  help_text: "",
  rating_max: DEFAULT_RATING_MAX,
  // "Oil level right? No" is a problem. Left at "never", as it was until 29 Dec 2026, a checklist wrote "No" down and
  // nobody heard of it: not one of the test farm's yes or no questions had a rule.
  fail_when: "unchecked",
  fail_threshold: "",
  fail_urgency: "limping",
  fail_opens_job: false,
};

/** Only a checkbox, a number or a rating can carry a rule that could ever fire. */
function canFail(type: ChecklistFieldType): boolean {
  return type === "checkbox" || type === "number" || type === "rating";
}

/**
 * Whether a field has anything set behind "More options". Such a field starts open,
 * so editing a template never hides a rule the person came to change. Decided ONCE,
 * when the builder loads: deciding it on every render would fold the panel away the
 * moment somebody cleared the help text they were typing in.
 */
function hasOptions(f: BuilderField): boolean {
  if (f.help_text.trim() !== "") return true;
  // Which answer is a problem is on a yes or no question's card; behind the button is only how bad it is.
  if (f.field_type === "checkbox") return f.fail_when !== "" && (f.fail_urgency !== "limping" || f.fail_opens_job);
  return f.fail_when !== "" || (f.field_type === "rating" && f.rating_max !== DEFAULT_RATING_MAX);
}

/**
 * Writing a checklist: its name, what it is for and the kind of vehicle, then the questions in order. Each question is
 * its words and the kind of answer; what it does with a bad answer is behind "More options". Saving posts a structured
 * payload to the RLS-bound `saveChecklistTemplate` server action.
 */
export function ChecklistTemplateBuilder({
  mode,
  locale,
  templateId,
  isGlobal = false,
  initialName = "",
  initialDescription = "",
  initialMachineType = "",
  initialFields,
  partnerFarms,
}: {
  mode: "create" | "edit";
  locale: Lang;
  templateId?: string;
  isGlobal?: boolean;
  initialName?: string;
  initialDescription?: string;
  initialMachineType?: string;
  initialFields?: BuilderField[];
  /** A partner writing a new checklist picks which business it is for (20261216110000). */
  partnerFarms?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [farmId, setFarmId] = useState(partnerFarms?.length === 1 ? partnerFarms[0].id : "");
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [machineType, setMachineType] = useState(initialMachineType);
  const [fields, setFields] = useState<BuilderField[]>(() =>
    (initialFields?.length ? initialFields : [{ ...EMPTY_FIELD }]).map((f) => ({
      ...f,
      more: f.more ?? hasOptions(f),
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function patch(index: number, next: Partial<BuilderField>) {
    setFields((cur) => cur.map((f, i) => (i === index ? { ...f, ...next } : f)));
  }
  function move(index: number, dir: -1 | 1) {
    setFields((cur) => {
      const next = [...cur];
      const j = index + dir;
      if (j < 0 || j >= next.length) return cur;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  }

  async function onSave() {
    setError(null);
    if (!name.trim()) {
      setError(t("checklists.nameRequired", locale));
      return;
    }
    if (fields.length === 0) {
      setError(t("checklists.needField", locale));
      return;
    }
    if (fields.some((f) => !f.label.trim())) {
      setError(t("checklists.everyFieldLabel", locale));
      return;
    }
    // A limit without its figure could never report anything, and was dropped without a word.
    if (fields.some((f) => canFail(f.field_type) && (f.fail_when === "below" || f.fail_when === "above") && typedNumber(f.fail_threshold) == null)) {
      setError(t("checklists.needThreshold", locale));
      return;
    }
    if (partnerFarms && mode === "create" && !farmId) {
      setError(t("checklists.partnerPickBusiness", locale));
      return;
    }

    const payload: TemplatePayload = {
      id: templateId,
      name: name.trim(),
      description: description.trim() || null,
      machine_type: machineType || null,
      farm_id: partnerFarms && mode === "create" ? farmId : undefined,
      fields: fields.map((f) => ({
        id: f.id ?? null,
        field_type: f.field_type,
        label: f.label.trim(),
        // Every yes or no question wants an answer (checklist-form.tsx), so it is saved saying so.
        required: f.field_type === "section_break" ? false : f.field_type === "checkbox" ? true : f.required,
        help_text: f.field_type === "section_break" ? null : f.help_text.trim() || null,
        config: f.field_type === "rating" ? { max: f.rating_max } : null,
        // The server sanitises this again; a rule that could never fire is dropped there.
        fail_when: canFail(f.field_type) && f.fail_when ? f.fail_when : null,
        fail_threshold:
          f.fail_when === "below" || f.fail_when === "above"
            ? typedNumber(f.fail_threshold)
            : null,
        fail_urgency: canFail(f.field_type) && f.fail_when ? f.fail_urgency : null,
        fail_opens_job: canFail(f.field_type) && f.fail_when ? f.fail_opens_job : false,
      })),
    };

    setSaving(true);
    try {
      const res = await saveChecklistTemplate(payload);
      if (res?.error) {
        setError(res.error);
        setSaving(false);
        return;
      }
      // On success the action redirects; refresh in case navigation is intercepted.
      router.refresh();
    } catch (failure) {
      // Saved: the action redirects to /checklists, and Next rejects the awaited call with
      // that redirect after moving the router there. Not "save failed".
      if (isNavigationSignal(failure)) return;
      setError(t("checklists.saveFailed", locale));
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {partnerFarms && mode === "create" ? (
          <Field
            label={t("checklists.partnerForBusiness", locale)}
            htmlFor="tpl-farm"
            hint={t("checklists.partnerForBusinessHint", locale)}
            className="sm:col-span-2"
          >
            <Select id="tpl-farm" value={farmId} onChange={(e) => setFarmId(e.target.value)}>
              {partnerFarms.length === 1 ? null : <option value="">{t("checklists.partnerPickBusiness", locale)}</option>}
              {partnerFarms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t("checklists.name", locale)} htmlFor="tpl-name">
          <Input
            id="tpl-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            spellCheck
            autoCapitalize="sentences"
          />
        </Field>
        <Field label={t("checklists.machineType", locale)} htmlFor="tpl-type">
          <Select id="tpl-type" value={machineType} onChange={(e) => setMachineType(e.target.value)}>
            <option value="">{t("checklists.anyType", locale)}</option>
            {machineTypesFor(locale, machineType).map((mt) => (
              <option key={mt} value={mt}>
                {typeLabel(mt, locale)}
              </option>
            ))}
          </Select>
        </Field>
        {/* The hint was the placeholder, so it vanished the moment anyone typed. */}
        <Field
          label={t("checklists.description", locale)}
          htmlFor="tpl-desc"
          hint={t("checklists.descriptionHint", locale)}
          className="sm:col-span-2"
        >
          <Textarea
            id="tpl-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            spellCheck
            autoCapitalize="sentences"
          />
        </Field>
      </div>

      {isGlobal ? (
        <p className="rounded-lg bg-brand-tint px-3 py-2 text-sm text-brand-ink">
          {t("checklists.globalHint", locale)}
        </p>
      ) : null}

      <ol className="flex flex-col gap-3">
        {fields.map((field, index) => {
          // Only the question and its kind of answer show at rest. A 15-question pre-use check was about 500px a
          // question with every option out; the options are set once, at setup, and then only read.
          const isHeading = field.field_type === "section_break";
          const hasMore = !isHeading;
          const open = hasMore && !!field.more;
          const moreId = `f${index}-more`;
          const name = `${t(isHeading ? "checklists.sectionHeading" : "checklists.fieldLabel", locale)} ${index + 1}`;
          return (
            <li key={index} className={cn("flex flex-col gap-3 rounded-2xl border border-sand-200 p-3 sm:p-4", isHeading && "bg-surface-sunken")}>
              {/* Which question, and where it goes. Moving is hidden while there is only one: there is nowhere to go. */}
              <div className="-my-1 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold tabular-nums text-ink-muted">{name}</p>
                <div className="-mr-2 flex items-center">
                  {fields.length > 1 ? (
                    <>
                      <Button variant="icon" disabled={index === 0} aria-label={`${t("checklists.moveUp", locale)}: ${name}`} title={t("checklists.moveUp", locale)} onClick={() => move(index, -1)}>
                        <ChevronUpIcon />
                      </Button>
                      <Button variant="icon" disabled={index === fields.length - 1} aria-label={`${t("checklists.moveDown", locale)}: ${name}`} title={t("checklists.moveDown", locale)} onClick={() => move(index, 1)}>
                        <ChevronDownIcon />
                      </Button>
                    </>
                  ) : null}
                  <Button variant="icon" aria-label={`${t("checklists.removeField", locale)}: ${name}`} title={t("checklists.removeField", locale)} onClick={() => setFields((cur) => cur.filter((_, i) => i !== index))}>
                    <TrashIcon />
                  </Button>
                </div>
              </div>

              <div className={cn("grid gap-3", field.field_type === "checkbox" ? "grid-cols-2 sm:grid-cols-[1fr_11rem_9rem]" : "grid-cols-1 sm:grid-cols-[1fr_12rem]")}>
                <Field
                  label={t(isHeading ? "checklists.sectionHeading" : "checklists.fieldLabel", locale)}
                  htmlFor={`f${index}-label`}
                  className={field.field_type === "checkbox" ? "col-span-2 sm:col-span-1" : undefined}
                >
                  <Input
                    id={`f${index}-label`}
                    value={field.label}
                    onChange={(e) => patch(index, { label: e.target.value })}
                    spellCheck
                    autoCapitalize="sentences"
                  />
                </Field>
                <Field label={t("checklists.fieldType", locale)} htmlFor={`f${index}-type`}>
                  <Select
                    id={`f${index}-type`}
                    value={field.field_type}
                    onChange={(e) => {
                      const type = e.target.value as ChecklistFieldType;
                      // A rule belongs to its kind of answer: "No" means nothing for a figure.
                      patch(index, { field_type: type, fail_when: type === "checkbox" ? "unchecked" : "", fail_threshold: "" });
                    }}
                  >
                    {CHECKLIST_FIELD_TYPES.map((ft) => (
                      <option key={ft} value={ft}>
                        {fieldTypeLabel(ft, locale)}
                      </option>
                    ))}
                  </Select>
                </Field>
                {field.field_type === "checkbox" ? (
                  <Field label={t("checklists.failWhen", locale)} htmlFor={`f${index}-fail`}>
                    <Select
                      id={`f${index}-fail`}
                      value={field.fail_when}
                      onChange={(e) => patch(index, { fail_when: e.target.value as BuilderField["fail_when"] })}
                    >
                      <option value="unchecked">{t("checklists.failUnchecked", locale)}</option>
                      <option value="checked">{t("checklists.failChecked", locale)}</option>
                      <option value="">{t("checklists.failNever", locale)}</option>
                    </Select>
                  </Field>
                ) : null}
              </div>

              {/* A yes or no question always wants an answer, so there is nothing to choose there. */}
              {hasMore && field.field_type !== "checkbox" ? (
                <Checkbox
                  checked={field.required}
                  onChange={(e) => patch(index, { required: e.target.checked })}
                  label={t("checklists.mustAnswer", locale)}
                />
              ) : null}

              {open ? (
                <div id={moreId} className="flex flex-col gap-3 border-t border-sand-200 pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                    <Field label={t("checklists.helpTextHint", locale)} htmlFor={`f${index}-help`}>
                      <Input
                        id={`f${index}-help`}
                        value={field.help_text}
                        onChange={(e) => patch(index, { help_text: e.target.value })}
                        spellCheck
                      />
                    </Field>
                    {field.field_type === "rating" ? (
                      <Field label={t("checklists.ratingMax", locale)} htmlFor={`f${index}-max`}>
                        <Input
                          id={`f${index}-max`}
                          type="number"
                          min={2}
                          max={10}
                          value={field.rating_max}
                          onChange={(e) => patch(index, { rating_max: Number(e.target.value) || DEFAULT_RATING_MAX })}
                        />
                      </Field>
                    ) : null}
                  </div>

                  {/* What makes this answer a problem. A checklist used to record "Brakes: no" and stop there. A question
                      with a rule reports a problem the moment the answer matches, so the inspection reaches somebody
                      instead of sitting in a saved form. For a yes or no question it stands on the card itself. */}
                  {canFail(field.field_type) && (field.field_type !== "checkbox" || field.fail_when) ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {field.field_type !== "checkbox" ? (
                        <Field label={t("checklists.failWhen", locale)} htmlFor={`f${index}-fail`}>
                          <Select
                            id={`f${index}-fail`}
                            value={field.fail_when}
                            onChange={(e) =>
                              patch(index, { fail_when: e.target.value as BuilderField["fail_when"] })
                            }
                          >
                            <option value="">{t("checklists.failNever", locale)}</option>
                            <option value="below">{t("checklists.failBelow", locale)}</option>
                            <option value="above">{t("checklists.failAbove", locale)}</option>
                          </Select>
                        </Field>
                      ) : null}
                      {field.fail_when === "below" || field.fail_when === "above" ? (
                        <Field label={t("checklists.failThreshold", locale)} htmlFor={`f${index}-thr`}>
                          <Input
                            id={`f${index}-thr`}
                            inputMode="decimal"
                            signed
                            value={field.fail_threshold}
                            onChange={(e) => patch(index, { fail_threshold: e.target.value })}
                          />
                        </Field>
                      ) : null}
                      {field.fail_when ? (
                        <Field label={t("checklists.failUrgency", locale)} htmlFor={`f${index}-urg`}>
                          <Select
                            id={`f${index}-urg`}
                            value={field.fail_urgency}
                            onChange={(e) =>
                              patch(index, {
                                fail_urgency: e.target.value as BuilderField["fail_urgency"],
                              })
                            }
                          >
                            <option value="can_work">{t("urgency.can_work", locale)}</option>
                            <option value="limping">{t("urgency.limping", locale)}</option>
                            <option value="stopped">{t("urgency.stopped", locale)}</option>
                          </Select>
                        </Field>
                      ) : null}
                      {field.fail_when ? (
                        <Checkbox
                          checked={field.fail_opens_job}
                          onChange={(e) => patch(index, { fail_opens_job: e.target.checked })}
                          label={t("checklists.failOpensJob", locale)}
                          hint={t("checklists.failOpensJobHint", locale)}
                          className="sm:col-span-3"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {hasMore ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  aria-expanded={open}
                  aria-controls={open ? moreId : undefined}
                  leftIcon={open ? <ChevronUpIcon /> : <ChevronDownIcon />}
                  onClick={() => patch(index, { more: !open })}
                >
                  {open ? t("checklists.fewerOptions", locale) : t("checklists.moreOptions", locale)}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>

      <Button
        variant="secondary"
        className="self-stretch sm:self-start"
        leftIcon={<PlusIcon />}
        onClick={() => setFields((cur) => [...cur, { ...EMPTY_FIELD, more: false }])}
      >
        {t("checklists.addField", locale)}
      </Button>

      {error ? <Flash tone="error" message={error} /> : null}

      <div className="flex flex-col gap-2 border-t border-sand-200 pt-4 sm:flex-row">
        <Button loading={saving} leftIcon={<CheckIcon />} onClick={() => void onSave()}>
          {saving ? t("checklists.saving", locale) : t("checklists.saveTemplate", locale)}
        </Button>
        <Button variant="ghost" onClick={() => router.push("/checklists")}>
          {t("common.cancel", locale)}
        </Button>
      </div>
    </div>
  );
}
