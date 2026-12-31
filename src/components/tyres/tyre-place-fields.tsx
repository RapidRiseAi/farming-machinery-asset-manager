"use client";

import { useRef, useState } from "react";
import { chipClass } from "@/components/ui/chip";
import { DialogPair } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { useFieldsReturning } from "@/components/ui/fields-restored";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { IN_STORE, OTHER_PLACE } from "@/lib/tyres";

/** A vehicle a tyre can go on. `kind` says which places it has; `taken` names the tyre that is at a place now. */
export type TyreVehicle = { id: string; name: string; kind: string; last: string | null; taken: Record<string, string> };
export type TyrePlaces = Record<string, { key: string; label: string }[]>;
export type TyrePlaceWords = Record<
  | "where" | "pick" | "store" | "howMany" | "place" | "other" | "typed" | "typedHint" | "axle" | "taken" | "replaced" | "replacedPick"
  | "keep" | "scrap" | "stay" | "on" | "reading" | "readingHint", string
>;

/**
 * Which vehicle, and where on it (30 Dec 2026, open request 48). A place is tapped, not typed: "LF" in one row and
 * "left front" in the next were two places. With `several` one tyre goes to each place, so a set of four is one form; it
 * was eight. Whoever stands at a chosen place now is named, with what happens to it.
 */
export function TyrePlaceFields({ prefix, vehicles, places, axles, several = false, vehicleId = "", today, after, words }: {
  prefix: string;
  vehicles: TyreVehicle[];
  places: TyrePlaces;
  axles: { value: string; label: string }[];
  /** New tyres: one for each place, or as many as were bought into the store. */
  several?: boolean;
  vehicleId?: string;
  today: string;
  /** It cannot go on before the day it went on where it is now. */
  after?: string | null;
  words: TyrePlaceWords;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [id, setId] = useState(vehicleId);
  const [picked, setPicked] = useState<string[]>([]);
  // What a refused save sent, for the boxes that only come back once their choice is there again.
  const [sent, setSent] = useState({ typed: "", axle: "drive", replaced: "" });
  useFieldsReturning(box, (was) => {
    setId(was("machine_id")[0] ?? "");
    setPicked(was("place"));
    setSent({ typed: was("other_place")[0] ?? "", axle: was("axle")[0] ?? "drive", replaced: was("replaced")[0] ?? "" });
  });

  const vehicle = vehicles.find((v) => v.id === id);
  const choices = vehicle ? [...(places[vehicle.kind] ?? []), { key: OTHER_PLACE, label: words.other }] : [];
  const standing = vehicle ? choices.filter((c) => picked.includes(c.key) && vehicle.taken[c.key]) : [];
  const pick = (key: string, on: boolean) => setPicked((now) => (several ? (on ? [...now, key] : now.filter((k) => k !== key)) : [key]));

  return (
    <div ref={box} className="contents">
      <Field label={words.where} htmlFor={`${prefix}-machine`} required className="sm:col-span-2">
        <Select
          id={`${prefix}-machine`} name="machine_id" required value={id}
          onChange={(e) => {
            const next = vehicles.find((v) => v.id === e.target.value);
            // Another kind of vehicle has other places; the ones both have stay chosen.
            setPicked((now) => now.filter((k) => k === OTHER_PLACE || places[next?.kind ?? ""]?.some((p) => p.key === k)));
            setId(e.target.value);
          }}
        >
          <option value="" disabled>{words.pick}</option>
          {several ? <option value={IN_STORE}>{words.store}</option> : null}
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </Select>
      </Field>

      {several && id === IN_STORE ? (
        <Field label={words.howMany} htmlFor={`${prefix}-many`} required>
          <Input id={`${prefix}-many`} name="how_many" type="number" inputMode="numeric" min={1} max={40} required defaultValue={1} />
        </Field>
      ) : null}

      {vehicle ? (
        <>
          <fieldset className="min-w-0 sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium text-ink">{words.place}</legend>
            <div className="flex flex-wrap gap-2">
              {choices.map((c) => {
                const on = picked.includes(c.key);
                return (
                  <label key={c.key} className={chipClass(on, "focus-within:ring-2 focus-within:ring-brand-600")}>
                    <input type={several ? "checkbox" : "radio"} className="sr-only" name="place" value={c.key} checked={on} onChange={(e) => pick(c.key, e.target.checked)} />
                    {c.label}
                  </label>
                );
              })}
            </div>
          </fieldset>
          {picked.includes(OTHER_PLACE) ? (
            <DialogPair>
              <Field label={words.typed} htmlFor={`${prefix}-typed`} hint={words.typedHint} required>
                <Input id={`${prefix}-typed`} name="other_place" maxLength={several ? 200 : 40} required defaultValue={sent.typed} autoComplete="off" />
              </Field>
              <Field label={words.axle} htmlFor={`${prefix}-axle`}>
                <Select id={`${prefix}-axle`} name="axle" defaultValue={sent.axle}>
                  {axles.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </Select>
              </Field>
            </DialogPair>
          ) : null}
          {standing.length > 0 ? (
            <Field
              label={words.replaced} htmlFor={`${prefix}-replaced`} required className="sm:col-span-2"
              hint={standing.map((c) => words.taken.replace("{place}", () => c.label).replace("{tyre}", () => vehicle.taken[c.key])).join(" ")}
            >
              <Select id={`${prefix}-replaced`} name="replaced" required defaultValue={sent.replaced}>
                <option value="" disabled>{words.replacedPick}</option>
                <option value="scrap">{words.scrap}</option>
                <option value="keep">{words.keep}</option>
                <option value="stay">{words.stay}</option>
              </Select>
            </Field>
          ) : null}
          <DialogPair>
            <Field label={words.on} htmlFor={`${prefix}-on`}>
              <Input id={`${prefix}-on`} name="fitted_on" type="date" defaultValue={today} min={after ?? undefined} max={today} />
            </Field>
            <Field label={words.reading} htmlFor={`${prefix}-reading`} hint={vehicle.last ?? words.readingHint}>
              <Input id={`${prefix}-reading`} name="fitted_reading" inputMode="decimal" step="0.1" />
            </Field>
          </DialogPair>
        </>
      ) : null}
    </div>
  );
}
