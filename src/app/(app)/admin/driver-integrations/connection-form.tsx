"use client";
import { useActionState, useId } from "react";
import { configureConnection } from "./actions";
import { t, type Lang } from "@/lib/i18n";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyButton } from "@/components/ui/copy-field";
import { DialogActions, DialogFields } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";

export type Connection = {
  id: string;
  name: string;
  kind: string;
  active: boolean;
  quote_reference: string | null;
};

export function ConnectionForm({ farm, connection, locale }: { farm: string; connection?: Connection; locale: Lang }) {
  const [state, action] = useActionState(configureConnection, {});
  const prefix = useId();
  return (
    <form action={action}>
      <input type="hidden" name="farm" value={farm} />
      <input type="hidden" name="id" value={connection?.id ?? state.id ?? ""} />
      <DialogFields>
        <Field label={t("driving.connectionName", locale)} htmlFor={`${prefix}-name`} required>
          <Input id={`${prefix}-name`} name="name" defaultValue={connection?.name} maxLength={120} required />
        </Field>
        <Field label={t("driving.connectionKind", locale)} htmlFor={`${prefix}-kind`}>
          <Select id={`${prefix}-kind`} name="kind" defaultValue={connection?.kind ?? "tracker"}>
            {["tracker", "key_tag", "camera", "engine_sensor", "other"].map((k) => (
              <option value={k} key={k}>{t(`driving.kinds.${k}`, locale)}</option>
            ))}
          </Select>
        </Field>
        <Field label={t("driving.quote", locale)} htmlFor={`${prefix}-quote`} hint={t("driving.quoteHint", locale)} className="sm:col-span-2">
          <Input id={`${prefix}-quote`} name="quote" defaultValue={connection?.quote_reference ?? ""} maxLength={200} />
        </Field>
        <Checkbox className="sm:col-span-2" name="active" defaultChecked={connection?.active ?? false} label={t("driving.activate", locale)} />
        {connection ? (
          <Checkbox className="sm:col-span-2" name="rotate" label={t("driving.rotate", locale)} hint={t("driving.rotateHint", locale)} />
        ) : null}
      </DialogFields>
      {state.error ? (
        <p role="alert" className="mt-3 rounded-xl border border-callout-danger-edge bg-callout-danger-bg px-4 py-3 text-sm text-callout-danger-ink">
          {t(state.planRequired ? "driving.planRequired" : "driving.connectionError", locale)}
        </p>
      ) : null}
      {state.token ? (
        <div role="status" className="mt-3 rounded-xl border border-callout-info-edge bg-callout-info-bg px-4 py-3 text-sm text-callout-info-ink">
          <p className="font-semibold">{t("driving.saved", locale)}</p>
          <p className="mt-1">{t("driving.tokenOnce", locale)}</p>
          <code className="mt-2 block select-all break-all rounded-lg bg-surface px-3 py-2 text-ink">{state.token}</code>
          <div className="mt-2"><CopyButton value={state.token} label={t("driving.copyKey", locale)} copiedLabel={t("driving.copiedKey", locale)} variant="secondary" /></div>
        </div>
      ) : state.saved ? (
        <p role="status" className="mt-3 text-sm font-semibold text-ink">{t("driving.saved", locale)}</p>
      ) : null}
      <DialogActions cancelLabel={t(state.saved ? "ui.close" : "common.cancel", locale)}>
        <SubmitButton>{t("common.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
