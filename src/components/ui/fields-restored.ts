"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Putting back what was typed after a refused save, and telling the parts of the form that show something because of
 * it (a fold's own line, a tick that opens a field). The boxes are written straight, so React hears nothing.
 */
const FIELDS_RESTORED = "fw:fields-restored";

export function restoreFields(form: HTMLFormElement, fields: Array<[string, string]>) {
  const sent = new Set(fields.map(([name, value]) => `${name}\n${value}`));
  // An unticked box is not in what was sent, so every tick is read from the form, not from the list: one that starts
  // ticked and was cleared stays cleared, and a group sharing a name keeps all of its ticks.
  for (const tick of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name], input[type="radio"][name]')) {
    if (!tick.disabled) tick.checked = sent.has(`${tick.name}\n${tick.value}`);
  }
  for (const [name, value] of fields) {
    for (const element of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${CSS.escape(name)}"]`)) {
      if (element instanceof HTMLInputElement && ["hidden", "file", "checkbox", "radio"].includes(element.type)) continue;
      element.value = value;
    }
  }
  form.dispatchEvent(new Event(FIELDS_RESTORED));
}

/** Runs when the form around `ref` has been filled back in. */
export function useFieldsRestored(ref: RefObject<HTMLElement | null>, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useLayoutEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const heard = () => latest.current();
    form.addEventListener(FIELDS_RESTORED, heard);
    return () => form.removeEventListener(FIELDS_RESTORED, heard);
  }, [ref]);
}
