import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { PlayIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { finishTrip, startTrip } from "@/app/(app)/trips/actions";
import { forgottenAfter, isStaleDrive } from "@/lib/drive";

/**
 * Start trip and Finish trip, the same pop-up on the driving card and in a trip's panel of the map
 * (27 Dec 2026). Start asks for the odometer if you have it; Finish asks for it when the trip started
 * with one, and says which loads are still waiting. `back` is where it returns (trip-back.ts decides
 * which are allowed).
 */
export function TripWorkDialog({
  trip,
  vehicle,
  mode,
  back,
  locale,
  variant = "primary",
  waiting = [],
  last = null,
  records = false,
}: {
  trip: { id: string; number: number; opening_reading: number | null; started_at?: string | null };
  vehicle: string;
  mode: "start" | "finish";
  back: string;
  locale: Lang;
  variant?: "primary" | "secondary";
  /** Loads on the trip not yet delivered, by customer. */
  waiting?: string[];
  /** What the vehicle's clock said last ("Last: 312 320 km, 3 weeks ago"), under the box. */
  last?: string | null;
  /** The person starting it drives it, and their route is recorded: say so. */
  records?: boolean;
}) {
  const label = t(mode === "start" ? "trips.start" : "trips.finish", locale);
  const needsReading = mode === "finish" && trip.opening_reading != null;
  // Begun long ago: it may have been over for days (20261231100000), and only the person knows.
  const askEnd = mode === "finish" && !!trip.started_at && isStaleDrive(null, trip.started_at, new Date(), forgottenAfter({}));
  return (
    <DialogForm
      trigger={label}
      triggerIcon={mode === "start" ? <PlayIcon /> : undefined}
      triggerVariant={variant}
      triggerFullWidth
      title={label}
      description={`${t("trips.titleOne", locale).replace("{n}", String(trip.number))} · ${vehicle}`}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={mode === "start" ? startTrip : finishTrip}>
        <input type="hidden" name="id" value={trip.id} />
        <input type="hidden" name="back" value={back} />
        <DialogFields columns={1}>
          {mode === "start" && records ? <p className="text-sm text-sand-700">{t("driveHub.startExplain", locale)}</p> : null}
          {mode === "finish" && waiting.length > 0 ? (
            <p role="status" className="rounded-xl border border-sand-200 bg-callout-warn-bg p-3 text-sm text-callout-warn-ink">
              {t("trips.finishWaiting", locale).replace("{loads}", waiting.join(", "))}
            </p>
          ) : null}
          <Field
            label={t(mode === "start" ? "trips.openingReading" : "trips.closingReading", locale)}
            htmlFor={`tw_${mode}_${trip.id}`}
            required={needsReading}
            hint={[last, last && mode === "start" ? null : t(mode === "start" ? "driveHub.readingOptional" : "trips.closingReadingHint", locale)].filter(Boolean).join(". ")}
          >
            <Input id={`tw_${mode}_${trip.id}`} name="reading" inputMode="decimal" step="0.1" min={0} required={needsReading} />
          </Field>
          {askEnd ? (
            <Field label={t("driving.endedAt", locale)} htmlFor={`tw_ended_${trip.id}`} hint={t("driving.endedAtHint", locale)}>
              <Input id={`tw_ended_${trip.id}`} name="ended" type="datetime-local" />
            </Field>
          ) : null}
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{label}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
