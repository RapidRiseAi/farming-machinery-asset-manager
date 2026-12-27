import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { PlayIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { finishTrip, startTrip } from "@/app/(app)/trips/actions";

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
}: {
  trip: { id: string; number: number; opening_reading: number | null };
  vehicle: string;
  mode: "start" | "finish";
  back: string;
  locale: Lang;
  variant?: "primary" | "secondary";
  /** Loads on the trip not yet delivered, by customer. */
  waiting?: string[];
}) {
  const label = t(mode === "start" ? "trips.start" : "trips.finish", locale);
  const needsReading = mode === "finish" && trip.opening_reading != null;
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
          {mode === "start" ? <p className="text-sm text-sand-700">{t("driveHub.startExplain", locale)}</p> : null}
          {mode === "finish" && waiting.length > 0 ? (
            <p role="status" className="rounded-xl border border-sand-200 bg-callout-warn-bg p-3 text-sm text-callout-warn-ink">
              {t("trips.finishWaiting", locale).replace("{loads}", waiting.join(", "))}
            </p>
          ) : null}
          <Field
            label={t(mode === "start" ? "trips.openingReading" : "trips.closingReading", locale)}
            htmlFor={`tw_${mode}_${trip.id}`}
            required={needsReading}
            hint={t(mode === "start" ? "driveHub.readingOptional" : "trips.closingReadingHint", locale)}
          >
            <Input id={`tw_${mode}_${trip.id}`} name="reading" inputMode="decimal" required={needsReading} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{label}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
