import { t, type Lang } from "@/lib/i18n";
import { typeLabel } from "@/lib/machine-options";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { PlusIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { createTrip } from "@/app/(app)/trips/actions";

/**
 * New trip, the same form wherever it is offered: Trips and the map's Trips panel (27 Dec 2026). From
 * the map (`back="map"`) the new trip opens in its panel there; otherwise on its own page. `day` opens it on arrival
 * for a day chosen on the calendar (28 Dec 2026).
 */
export function NewTripDialog({
  locale,
  vehicles,
  trailers,
  people,
  back,
  size = "md",
  day,
}: {
  locale: Lang;
  vehicles: { id: string; name: string; type: string }[];
  trailers: { id: string; name: string }[];
  people: { id: string; name: string }[];
  back?: "map";
  size?: "sm" | "md";
  day?: string | null;
}) {
  return (
    <DialogForm
      trigger={t("trips.new", locale)}
      triggerIcon={<PlusIcon />}
      triggerVariant="primary"
      triggerSize={size}
      title={t("trips.new", locale)}
      closeLabel={t("ui.close", locale)}
      defaultOpen={!!day}
    >
      <form action={createTrip}>
        {back ? <input type="hidden" name="back" value={back} /> : null}
        <DialogFields>
          <Field label={t("trips.vehicle", locale)} htmlFor="nt_machine" required>
            <Select id="nt_machine" name="machine_id" required defaultValue={vehicles.length === 1 ? vehicles[0].id : ""}>
              <option value="" disabled>{t("driver.whichMachine", locale)}</option>
              {vehicles.map((m) => (
                <option key={m.id} value={m.id}>{m.name} ({typeLabel(m.type, locale)})</option>
              ))}
            </Select>
          </Field>
          <Field label={t("trips.driver", locale)} htmlFor="nt_driver">
            <Select id="nt_driver" name="driver_id" defaultValue="">
              <option value="">{t("trips.noDriver", locale)}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("trips.from", locale)} htmlFor="nt_from">
            <Input id="nt_from" name="origin" maxLength={200} />
          </Field>
          <Field label={t("trips.to", locale)} htmlFor="nt_to">
            <Input id="nt_to" name="destination" maxLength={200} />
          </Field>
          <Field label={t("trips.plannedStart", locale)} htmlFor="nt_when">
            <Input id="nt_when" name="planned_start" type="datetime-local" defaultValue={day ? `${day}T07:00` : undefined} />
          </Field>
          <DialogSection title={trailers.length > 0 ? t("trips.trailerAndNotes", locale) : t("trips.notes", locale)}>
            {trailers.length > 0 ? (
              <>
                <Field label={t("trips.trailer", locale)} htmlFor="nt_trailer">
                  <Select id="nt_trailer" name="trailer_id" defaultValue="">
                    <option value="">{t("trips.noTrailer", locale)}</option>
                    {trailers.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("trips.secondTrailer", locale)} htmlFor="nt_trailer2">
                  <Select id="nt_trailer2" name="second_trailer_id" defaultValue="">
                    <option value="">{t("trips.noTrailer", locale)}</option>
                    {trailers.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                </Field>
              </>
            ) : null}
            <div className="sm:col-span-2">
              <Field label={t("trips.notes", locale)} htmlFor="nt_notes">
                <Textarea id="nt_notes" name="notes" rows={2} maxLength={2000} />
              </Field>
            </div>
          </DialogSection>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("trips.create", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
