"use client";

import { useState } from "react";

/**
 * − / number / +, for a count that is usually changed by one or two (vehicles, spaces). Typing into a bare number box
 * with a thumb is the slowest thing on a phone; the box stays, so forty is still one entry and not thirty-seven presses.
 */
export function CountStepper({
  id, name, value, min, max = 100000, onChange, fewer, more, describedBy,
}: {
  id: string;
  name: string;
  value: number;
  min: number;
  max?: number;
  onChange: (next: number) => void;
  /** What the two keys say to somebody who cannot see them. */
  fewer: string;
  more: string;
  describedBy?: string;
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  // Stretched to the box beside it: forms before sign-in make inputs 54px (globals.css .site-form).
  const key = "focus-ring flex min-h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-edge-mid bg-surface text-xl font-semibold text-ink shadow-xs hover:bg-surface-hover disabled:opacity-40";
  return (
    <div className="mt-2 flex items-stretch gap-2">
      <button
        type="button"
        onClick={() => onChange(clamp((Number.isFinite(value) ? value : min) - 1))}
        disabled={Number.isFinite(value) && value <= min}
        aria-label={fewer}
        className={key}
      >
        −
      </button>
      <input
        id={id}
        name={name}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        required
        aria-describedby={describedBy}
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => onChange(Number.parseInt(e.target.value, 10))}
        onBlur={(e) => {
          const n = Number.parseInt(e.target.value, 10);
          onChange(Number.isFinite(n) ? clamp(n) : min);
        }}
        className="min-h-12 w-full rounded-xl border border-sand-300 bg-surface px-3 text-center text-lg font-semibold tabular-nums text-ink sm:min-h-11"
      />
      <button
        type="button"
        onClick={() => onChange(clamp((Number.isFinite(value) ? value : min - 1) + 1))}
        disabled={Number.isFinite(value) && value >= max}
        aria-label={more}
        className={key}
      >
        +
      </button>
    </div>
  );
}

/** The same as a box of its own in a form: its name, a line that explains it, and the count it starts at. */
export function CountField({ id, name, label, hint, value, min, max, fewer, more }: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max?: number;
  fewer: string;
  more: string;
}) {
  const [n, setN] = useState(value);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">{label}</label>
      {hint ? <p id={`${id}-hint`} className="mt-0.5 text-sm text-ink-muted">{hint}</p> : null}
      <CountStepper id={id} name={name} value={n} min={min} max={max} onChange={setN} fewer={fewer} more={more} describedBy={hint ? `${id}-hint` : undefined} />
    </div>
  );
}
