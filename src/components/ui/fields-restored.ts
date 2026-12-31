"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { figureText } from "@/lib/typed-number";

/**
 * Putting back what was typed after a refused save. The page came back afresh, so the pop-up is a new one: its boxes are
 * empty, and so is whatever a form keeps itself (the lines of a quote, the amount it is working out).
 *
 * Every box is therefore written the way a person's typing does it, by its own setter and with the event that follows,
 * so a form that holds its boxes in React hears of it. Written straight (until 30 Dec 2026) it did not: the amount stood
 * there again, and went blank at the first letter typed in any other box. A form with several rows of the same boxes got
 * one row back, holding the last row's words.
 */
const FIELDS_RETURNING = "fw:fields-returning";
const FIELDS_RESTORED = "fw:fields-restored";

type Box = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Returned = (name: string) => string[];

function write(box: Box, property: "value" | "checked", to: string | boolean) {
  if ((box as HTMLInputElement)[property] === to) return;
  // React puts a setter of its own on the element and takes a change made through it for its own work.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), property)?.set?.call(box, to);
  box.dispatchEvent(new Event(property === "checked" ? "click" : box instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

export function restoreFields(form: HTMLFormElement, fields: Array<[string, string]>) {
  const all: Returned = (name) => fields.filter(([n]) => n === name).map(([, value]) => value);
  form.dispatchEvent(new CustomEvent<Returned>(FIELDS_RETURNING, { detail: all }));
  const sent = new Set(fields.map(([name, value]) => `${name}\n${value}`));
  // An unticked box is not in what was sent, so every tick is read from the form, not from the list: one that starts
  // ticked and was cleared stays cleared, and a group sharing a name keeps all of its ticks.
  for (const tick of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name], input[type="radio"][name]')) {
    if (!tick.disabled) write(tick, "checked", sent.has(`${tick.name}\n${tick.value}`));
  }
  for (const name of new Set(fields.map(([n]) => n))) {
    const values = all(name);
    const boxes = [...form.querySelectorAll<Box>(`[name="${CSS.escape(name)}"]`)].filter(
      (box) => !(box instanceof HTMLInputElement && ["hidden", "file", "checkbox", "radio"].includes(box.type)),
    );
    // The boxes of a name and what they sent are in the same order: a list's second row gets the second value.
    boxes.forEach((box, i) => {
      const value = values[i];
      if (value !== undefined) write(box, "value", asShown(box, value));
    });
  }
  form.dispatchEvent(new Event(FIELDS_RESTORED));
}

/** What was sent has a dot; the box writes it as the app does. */
function asShown(box: Box, value: string): string {
  return box.dataset.figure === undefined ? value : (figureText(value, Number(box.dataset.figure)) ?? value);
}

function useFormEvent(type: string, ref: RefObject<HTMLElement | null>, run: (event: Event) => void) {
  const latest = useRef(run);
  latest.current = run;
  useLayoutEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const heard = (event: Event) => latest.current(event);
    form.addEventListener(type, heard);
    return () => form.removeEventListener(type, heard);
  }, [type, ref]);
}

/**
 * Runs before the boxes are written, with what was sent under each name: for what has to be there first, the rows of a
 * list or a box that only one answer shows. Keep the values as its state; a box that appears later is not written.
 */
export function useFieldsReturning(ref: RefObject<HTMLElement | null>, run: (sent: Returned) => void) {
  useFormEvent(FIELDS_RETURNING, ref, (event) => run((event as CustomEvent<Returned>).detail));
}

/** Runs when the form around `ref` has been filled back in. */
export function useFieldsRestored(ref: RefObject<HTMLElement | null>, run: () => void) {
  useFormEvent(FIELDS_RESTORED, ref, run);
}
