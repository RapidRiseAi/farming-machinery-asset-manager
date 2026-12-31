import type { InputHTMLAttributes, Ref } from "react";
import { FIGURE_PATTERN, figureStart, stepPlaces } from "@/lib/typed-number";
import { cn } from "./cn";

// text-base (16px) avoids the iOS zoom-on-focus. 48px is the floor on a phone, the
// same floor the buttons hold, stepping down to 44px once there is a mouse.
export const controlBase =
  "block w-full min-h-[48px] sm:min-h-[44px] rounded-xl border border-sand-300 bg-surface px-3.5 text-base text-ink " +
  "placeholder:text-sand-400 shadow-xs transition-[border-color,box-shadow] " +
  // A soft green halo on focus (5 Dec 2026), as well as the ring for keyboard focus.
  "focus:border-brand-500 focus:shadow-[0_0_0_4px_rgb(0_87_44/0.12)] focus-ring disabled:cursor-not-allowed disabled:bg-sand-100 disabled:opacity-70 " +
  "aria-[invalid=true]:border-status-overdue";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** React 19 passes a ref as a prop; it reaches the <input> through the spread below. */
  ref?: Ref<HTMLInputElement>;
  invalid?: boolean;
  /** A figure that may be below nothing: an overdrawn bank, a temperature. Every other figure box holds at nought. */
  signed?: boolean;
};

/** Whether a box is for a figure that may have decimals: its `step` says so, or it opens the decimal keys. */
function takesDecimals({ type, step, inputMode }: InputProps): boolean {
  if (type === "number") return step === undefined ? inputMode === "decimal" : /any|\./.test(String(step));
  return (type === undefined || type === "text") && inputMode === "decimal";
}

/**
 * A figure that may have decimals is asked for in a text box with the number keys, whatever the screen wrote (29 Dec 2026,
 * open request 48). Chrome in English drops a comma typed in a `type="number"` box without a word, so "45,5" litres was
 * saved as 455. The same `step`, `min` and `max` still hold: `FieldChecks` says them under the box, shows the person how
 * their figure was read when they leave it, and sends it with a dot (lib/typed-number.ts).
 */
function figureBoxProps(props: InputProps): InputHTMLAttributes<HTMLInputElement> & Record<`data-${string}`, unknown> {
  const places = stepPlaces(props.step);
  return {
    type: "text",
    inputMode: "decimal",
    autoComplete: props.autoComplete ?? "off",
    pattern: props.pattern ?? FIGURE_PATTERN,
    step: undefined,
    min: undefined,
    max: undefined,
    ...(props.defaultValue === undefined ? {} : { defaultValue: figureStart(props.defaultValue, places) }),
    "data-figure": places,
    "data-min": props.min ?? (props.signed ? undefined : 0),
    "data-max": props.max,
  };
}

/** Text input. Pair with `Field` for a label/hint/error. A whole number stays a number box, with the keys that have no comma. */
export function Input({ className, invalid, signed, ...props }: InputProps) {
  const figure = takesDecimals(props);
  return (
    <input
      aria-invalid={invalid || undefined}
      // A file box shows the browser's own button; `fw-file` (globals.css) dresses it as one of ours.
      className={cn(controlBase, props.type === "file" && "fw-file", className)}
      {...props}
      {...(figure ? figureBoxProps({ ...props, signed }) : props.type === "number" ? { inputMode: "numeric" } : null)}
    />
  );
}
