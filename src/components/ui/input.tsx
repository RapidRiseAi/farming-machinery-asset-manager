import type { InputHTMLAttributes, Ref } from "react";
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
};

/**
 * A number box opens the phone's number keypad: with a comma when the figure may have one (its `step` says so), without
 * when it may not. Said here once (29 Dec 2026, open request 48: nine boxes on a machine's page opened the letters).
 */
function keypad(props: InputHTMLAttributes<HTMLInputElement>): InputHTMLAttributes<HTMLInputElement>["inputMode"] {
  if (props.inputMode || props.type !== "number") return props.inputMode;
  return props.step === "any" || String(props.step ?? "").includes(".") ? "decimal" : "numeric";
}

/** Text input. Pair with `Field` for a label/hint/error. */
export function Input({ className, invalid, ...props }: InputProps) {
  return (
    <input
      aria-invalid={invalid || undefined}
      inputMode={keypad(props)}
      // A file box shows the browser's own button; `fw-file` (globals.css) dresses it as one of ours.
      className={cn(controlBase, props.type === "file" && "fw-file", className)}
      {...props}
    />
  );
}
