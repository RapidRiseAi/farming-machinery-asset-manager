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
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Flash } from "@/components/ui/flash";
import {
  PlusIcon, CheckIcon, TrashIcon, ChevronUpIcon, ChevronDownIcon,
} from "@/components/ui/icons";
import { saveChecklistTemplate, type TemplatePayload } from "@/app/(app)/checklists/actions";
import { isNavigationSignal } from "@/lib/single-flight";

type BuilderField = {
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
  fail_when: "",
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
  return (
    f.help_text.trim() !== "" ||
    f.fail_when !== "" ||
    (f.field_type === "rating" && f.rating_max !== DEFAULT_RATING_MAX)
  );
}

/**
 * Checklist template builder (mirrors TJ-autovault's inspection-template-builder):
 * name/description/type + an ordered list of fields whose type, label, required flag,
 * help text and (for ratings) scale can be edited, reordered and removed. Saving posts
 * a structured payload to the RLS-bound `saveChecklistTemplate` server action.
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
        field_type: f.field_type,
        label: f.label.trim(),
        required: f.field_type === "section_break" ? false : f.required,
        help_text: f.field_type === "section_break" ? null : f.help_text.trim() || null,
        config: f.field_type === "rating" ? { max: f.rating_max } : null,
        // The server sanitises this again; a rule that could never fire is dropped there.
        fail_when: canFail(f.field_type) && f.fail_when ? f.fail_when : null,
        fail_threshold:
          f.fail_when === "below" || f.fail_when === "above"
            ? (Number.isFinite(Number(f.fail_threshold)) && f.fail_threshold.trim() !== ""
                ? Number(f.fail_threshold)
                : null)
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
          <Input
            id="tpl-desc"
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

      <div className="flex flex-col gap-3">
        {fields.map((field, index) => {
          // Only the type, the label and Required show at rest. A 15-question pre-use
          // check was about 500px a question with every option out; the options are
          // set once, at setup, and then only read.
          const hasMore = field.field_type !== "section_break";
          const open = hasMore && !!field.more;
          const moreId = `f${index}-more`;
          return (
            <div key={index} className="flex flex-col gap-2 rounded-xl border border-sand-200 bg-sand-50/60 p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]">
                <Field label={t("checklists.fieldType", locale)} htmlFor={`f${index}-type`}>
                  <Select
                    id={`f${index}-type`}
                    value={field.field_type}
                    onChange={(e) => patch(index, { field_type: e.target.value as ChecklistFieldType })}
                  >
                    {CHECKLIST_FIELD_TYPES.map((ft) => (
                      <option key={ft} value={ft}>
                        {fieldTypeLabel(ft, locale)}
                      </option>
                    ))}
                  </Select>
                </Field>
                {/* Every input on this screen was labelled only by its placeholder. */}
                <Field
                  label={
                    field.field_type === "section_break"
                      ? t("checklists.sectionHeading", locale)
                      : t("checklists.fieldLabel", locale)
                  }
                  htmlFor={`f${index}-label`}
                >
                  <Input
                    id={`f${index}-label`}
                    value={field.label}
                    onChange={(e) => patch(index, { label: e.target.value })}
                    spellCheck
                    autoCapitalize="sentences"
                  />
                </Field>
                {field.field_type !== "section_break" ? (
                  <label className="flex min-h-[48px] items-center gap-2 self-end rounded-lg border border-sand-300 px-3 text-sm text-sand-700">
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-sand-300"
                      checked={field.required}
                      onChange={(e) => patch(index, { required: e.target.checked })}
                    />
                    {t("common.required", locale)}
                  </label>
                ) : (
                  <span className="hidden sm:block" />
                )}
              </div>

              {open ? (
                <div id={moreId} className="flex flex-col gap-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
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
                          className="w-24"
                          value={field.rating_max}
                          onChange={(e) => patch(index, { rating_max: Number(e.target.value) || DEFAULT_RATING_MAX })}
                        />
                      </Field>
                    ) : null}
                  </div>

                  {/* == What makes this answer a defect ============================
                      A checklist used to record "Brakes: no" and stop there. A field with a
                      rule opens a fault the moment the answer matches, so the inspection
                      reaches somebody instead of sitting in a saved form. No rule is the
                      default, and every field built before this has none. */}
                  {canFail(field.field_type) ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <Field label={t("checklists.failWhen", locale)} htmlFor={`f${index}-fail`}>
                        <Select
                          id={`f${index}-fail`}
                          value={field.fail_when}
                          onChange={(e) =>
                            patch(index, { fail_when: e.target.value as BuilderField["fail_when"] })
                          }
                        >
                          <option value="">{t("checklists.failNever", locale)}</option>
                          {field.field_type === "checkbox" ? (
                            <>
                              <option value="unchecked">{t("checklists.failUnchecked", locale)}</option>
                              <option value="checked">{t("checklists.failChecked", locale)}</option>
                            </>
                          ) : (
                            <>
                              <option value="below">{t("checklists.failBelow", locale)}</option>
                              <option value="above">{t("checklists.failAbove", locale)}</option>
                            </>
                          )}
                        </Select>
                      </Field>
                      {field.fail_when === "below" || field.fail_when === "above" ? (
                        <Field label={t("checklists.failThreshold", locale)} htmlFor={`f${index}-thr`}>
                          <Input
                            id={`f${index}-thr`}
                            type="number"
                            step="0.01"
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
                        <label className="flex min-h-[48px] items-center gap-2 rounded-lg border border-sand-300 px-3 text-sm text-sand-700 sm:col-span-2">
                          <input
                            type="checkbox"
                            className="h-5 w-5 rounded border-sand-300"
                            checked={field.fail_opens_job}
                            onChange={(e) => patch(index, { fail_opens_job: e.target.checked })}
                          />
                          {t("checklists.failOpensJob", locale)}
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Was three ~26px text-only buttons. Same three actions, at the size the
                  thumb this product is built for actually needs, each with its glyph.
                  Moving is hidden while there is only one field: there is nowhere to go. */}
              <div className="flex flex-wrap items-center gap-2">
                {hasMore ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={open}
                    aria-controls={open ? moreId : undefined}
                    onClick={() => patch(index, { more: !open })}
                  >
                    {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
                    {open ? t("checklists.fewerOptions", locale) : t("checklists.moreOptions", locale)}
                  </Button>
                ) : null}
                {fields.length > 1 ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ChevronUpIcon />
                      {t("checklists.moveUp", locale)}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={index === fields.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ChevronDownIcon />
                      {t("checklists.moveDown", locale)}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-status-overdue"
                  onClick={() => setFields((cur) => cur.filter((_, i) => i !== index))}
                >
                  <TrashIcon />
                  {t("checklists.removeField", locale)}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setFields((cur) => [...cur, { ...EMPTY_FIELD, more: false }])}
        >
          <PlusIcon />
          {t("checklists.addField", locale)}
        </Button>
      </div>

      {error ? <Flash tone="error" message={error} /> : null}

      {/* Sticky on a phone: the questions list is long, and the way out of a long
          form should not require scrolling back to find it. */}
      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 border-t border-sand-200 bg-surface/95 px-1 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:backdrop-blur-none">
        <Button type="button" variant="primary" disabled={saving} onClick={() => void onSave()}>
          <CheckIcon />
          {saving ? t("checklists.saving", locale) : t("checklists.saveTemplate", locale)}
        </Button>
        <Button type="button" variant="ghost" onClick={() => router.push("/checklists")}>
          {t("common.cancel", locale)}
        </Button>
      </div>
    </div>
  );
}
