"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { CADENCES, advanceByCadence, type Cadence } from "@/lib/recurring";
import { shortDate, todayLocal } from "@/lib/format";
import { TextField, SelectField, TextareaField } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { PlusIcon } from "@/components/ui/icons";
import { createSchedule } from "@/app/(app)/recurring/actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { LineCards, LinesTotal, blankLine, linesTotalCents, type LineRow } from "@/components/documents/line-cards";

type Party = { key: string; label: string; farm_id: string | null; client_id: string | null };

/**
 * Setting up a standing invoice, behind one button.
 *
 * It was a card of twelve controls between "due to go out" and the list, so the page
 * opened on a blank form rather than on the schedules. Now the page shows what is set
 * up, and this asks for what is new.
 *
 * Two things are shown live because both are easy to get wrong and impossible to see in a
 * static form: WHO it will bill (the recipient control switches between a farm you are
 * linked to, a customer from your own book, and a name typed here), and WHEN the one
 * after next falls. That second one matters more than it looks, a schedule started on
 * the 31st bills on the 28th in February and 31st again in March, and seeing the next two
 * dates before saving is what stops a partner assuming it drifted.
 *
 * What it bills is typed on the same cards as a quote's lines (29 Dec 2026), several in one go.
 */
export function ScheduleForm(props: { locale: Lang; parties: Party[]; defaultVatBps: number }) {
  const { locale } = props;
  return (
    <DialogForm
      trigger={t("recurring.addTitle", locale)}
      triggerIcon={<PlusIcon />}
      title={t("recurring.addTitle", locale)}
      closeLabel={t("ui.close", locale)}
      size="lg"
    >
      <ScheduleFields {...props} />
    </DialogForm>
  );
}

function ScheduleFields({ locale, parties, defaultVatBps }: { locale: Lang; parties: Party[]; defaultVatBps: number }) {
  const farms = parties.filter((p) => p.farm_id);
  const clients = parties.filter((p) => p.client_id);
  // The first kind there is somebody of: "a business I work for" with none to choose could not be saved.
  const [kind, setKind] = useState<"farm" | "client" | "oneoff">(farms.length > 0 ? "farm" : clients.length > 0 ? "client" : "oneoff");
  const [party, setParty] = useState((farms[0] ?? clients[0])?.key ?? "");
  const [cadence, setCadence] = useState<Cadence>("monthly");
  // Today in South Africa, so a partner setting this up after 22:00 is not offered tomorrow.
  const [start, setStart] = useState(() => todayLocal());
  const [lines, setLines] = useState<LineRow[]>([{ ...blankLine(0), kind: "other" }]);
  const [inclusive, setInclusive] = useState(defaultVatBps > 0);

  const chosen = parties.find((p) => p.key === party);
  const options = kind === "farm" ? farms : clients;

  const then = /^\d{4}-\d{2}-\d{2}$/.test(start) ? advanceByCadence(start, cadence) : "";
  const after = then ? advanceByCadence(then, cadence) : "";

  return (
    <form action={createSchedule}>
      <RequestIdInput action="recurring:create" />
      <input type="hidden" name="recipient_kind" value={kind} />
      {kind === "farm" ? <input type="hidden" name="farm_id" value={chosen?.farm_id ?? ""} /> : null}
      {kind === "client" ? <input type="hidden" name="partner_client_id" value={chosen?.client_id ?? ""} /> : null}
      <input type="hidden" name="vat_percent" value={String(defaultVatBps / 100)} />

      <DialogFields>
        <div className="sm:col-span-2">
          <TextField name="name" label={t("recurring.name", locale)} hint={t("recurring.nameHint", locale)} required />
        </div>

        <SelectField
          name="recipient_kind_visible"
          label={t("recurring.who", locale)}
          value={kind}
          onChange={(e) => {
            const next = e.target.value as "farm" | "client" | "oneoff";
            setKind(next);
            const first = next === "farm" ? farms[0] : next === "client" ? clients[0] : undefined;
            setParty(first?.key ?? "");
          }}
        >
          <option value="farm" disabled={farms.length === 0}>{t("recurring.whoFarm", locale)}</option>
          <option value="client" disabled={clients.length === 0}>{t("recurring.whoClient", locale)}</option>
          <option value="oneoff">{t("recurring.whoTyped", locale)}</option>
        </SelectField>

        {kind === "oneoff" ? (
          <TextField name="bill_to_name" label={t("recurring.billToName", locale)} required />
        ) : (
          <SelectField
            name="party_visible"
            label={t("recurring.whichCustomer", locale)}
            value={party}
            onChange={(e) => setParty(e.target.value)}
          >
            {options.map((p) => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </SelectField>
        )}

        <SelectField
          name="cadence"
          label={t("recurring.howOften", locale)}
          value={cadence}
          onChange={(e) => setCadence(e.target.value as Cadence)}
        >
          {CADENCES.map((c) => (
            <option key={c} value={c}>{t(`cadence.${c}`, locale)}</option>
          ))}
        </SelectField>
        <TextField
          name="next_issue_date"
          type="date"
          label={t("recurring.firstOn", locale)}
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />

        {then ? (
          <p className="text-sm text-ink-muted sm:col-span-2">
            {t("recurring.thenDates", locale).replace("{a}", shortDate(then, locale)).replace("{b}", shortDate(after, locale))}
          </p>
        ) : null}

        {/* Its lines, here rather than on a second screen. A schedule with no lines raises
            nothing, and a partner who has to go somewhere else to add them may not. */}
        <div className="flex min-w-0 flex-col gap-3 sm:col-span-2">
          <p className="text-sm font-bold text-ink">{t("recurring.whatToBill", locale)}</p>
          <LineCards
            rows={lines} onChange={setLines} inclusive={inclusive} onInclusive={setInclusive} vatRateBps={defaultVatBps}
            locale={locale} priceName="line_unit_price" inclusiveName="lines_incl_vat" idPrefix="rl"
          />
          <LinesTotal label={t("recurring.eachTime", locale)} cents={linesTotalCents(lines, inclusive, defaultVatBps)} locale={locale} />
        </div>

        <div className="sm:col-span-2">
          <Checkbox name="auto_send" label={t("recurring.autoSend", locale)} hint={t("recurring.autoSendHint", locale)} />
        </div>

        {/* What most schedules never need on day one: their own invoice wording, an end date and a note. */}
        <DialogSection title={t("recurring.moreOptions", locale)}>
          <div className="sm:col-span-2">
            <TextField name="subject" label={t("recurring.subject", locale)} hint={t("recurring.subjectHint", locale)} />
          </div>
          <TextField name="ends_on" type="date" label={t("recurring.endsOn", locale)} hint={t("recurring.endsOnHint", locale)} />
          <div className="sm:col-span-2">
            <TextareaField name="notes" rows={2} label={t("recurring.notes", locale)} />
          </div>
        </DialogSection>
      </DialogFields>

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton>{t("recurring.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
