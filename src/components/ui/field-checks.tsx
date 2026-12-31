"use client";

import { useEffect, useRef } from "react";
import { figureSent, figureText } from "@/lib/typed-number";
import { checkText, figureWords, type CheckWords } from "./check-words";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Mark = { line: HTMLParagraphElement; describedBy: string | null; invalid: string | null; watch: MutationObserver };

const isControl = (x: EventTarget | null): x is Control =>
  x instanceof HTMLInputElement || x instanceof HTMLSelectElement || x instanceof HTMLTextAreaElement;

/** A box for a figure that may have decimals (ui/input.tsx). */
const isFigure = (x: unknown): x is HTMLInputElement => x instanceof HTMLInputElement && x.dataset.figure !== undefined;
const figuresIn = (form: HTMLFormElement | null) => (form ? [...form.elements].filter(isFigure) : []);

/** Written past React's own setter, then told as if it was typed, so a box React holds hears it too. */
function write(box: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The line goes under the whole of the field: never beside it, and never inside a box drawn around the input. */
function wholeField(control: Control): Element {
  const field = control.closest("[data-field]");
  let at: Element = (control.type === "radio" || control.type === "checkbox" ? control.closest("label") : null) ?? control;
  for (let up = at.parentElement; up && up.tagName !== "FORM" && up.tagName !== "FIELDSET"; up = at.parentElement) {
    if (field) {
      if (up === field) break;
    } else {
      const look = getComputedStyle(up);
      const row = look.display.endsWith("flex") && look.flexDirection.startsWith("row");
      const drawnAround = up.getBoundingClientRect().height <= at.getBoundingClientRect().height + 8;
      if (up.tagName !== "LABEL" && !row && !drawnAround) break;
    }
    at = up;
  }
  return at;
}

/**
 * What a form still needs, said the app's way (29 Dec 2026, open request 48). The browser's own box ("Please fill out
 * this field") speaks the phone's language and not the person's, looks like nothing else here, names one field at a
 * time and is gone in a few seconds. Now every field that is missing something says so under itself until it is right,
 * and the first one is opened, brought into view and has the cursor.
 *
 * One listener for every form in the app, so there is nothing to add to a form: `required`, `min`, `max`, `step` and
 * `type` stay the rules. A line is written straight into the page beside React's own children, which React allows, and
 * goes away with the field it belongs to.
 *
 * It also looks after every figure box (ui/input.tsx, lib/typed-number.ts): holds it to its limits, writes the figure the
 * app's way when the person leaves it, so they see how it was read, and sends it with a dot, whoever builds the form's data.
 */
export function FieldChecks({ words }: { words: CheckWords }) {
  // The page sends the words again with every refresh; what is on the screen must not go with it.
  const said = useRef(words);
  said.current = words;

  useEffect(() => {
    const marks = new Map<Control, Mark>();
    let first: Control | null = null;
    let made = 0;

    const say = (control: Control) => checkText(control, said.current, document.documentElement.lang);
    const judge = (box: HTMLInputElement) => box.setCustomValidity(figureWords(box.value, box.dataset, said.current));

    const clear = (control: Control) => {
      const mark = marks.get(control);
      if (!mark) return;
      marks.delete(control);
      mark.watch.disconnect();
      mark.line.remove();
      const back = (name: string, value: string | null) => (value === null ? control.removeAttribute(name) : control.setAttribute(name, value));
      back("aria-describedby", mark.describedBy);
      back("aria-invalid", mark.invalid);
    };

    const recheck = () => {
      for (const [control, { line }] of [...marks]) {
        if (isFigure(control)) judge(control);
        if (!control.isConnected || !control.willValidate || control.validity.valid) clear(control);
        else line.textContent = say(control);
      }
    };
    // After React has heard the same event and drawn what it changes.
    const soon = () => { if (marks.size) requestAnimationFrame(recheck); };

    const mark = (control: Control) => {
      const held = marks.get(control);
      if (held) { held.line.textContent = say(control); return; }
      const line = document.createElement("p");
      line.id = `fw-check-${(made += 1)}`;
      line.className = "text-sm text-status-overdue";
      line.textContent = say(control);
      wholeField(control).after(line);
      const describedBy = control.getAttribute("aria-describedby");
      const watch = new MutationObserver(recheck);
      watch.observe(control, { attributes: true, attributeFilter: ["required", "disabled", "min", "max", "data-min", "data-max"] });
      marks.set(control, { line, describedBy, invalid: control.getAttribute("aria-invalid"), watch });
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", describedBy ? `${line.id} ${describedBy}` : line.id);
    };

    const refused = (event: Event) => {
      const control = event.target;
      if (!isControl(control)) return;
      event.preventDefault();
      // A field in a closed fold cannot be pointed at.
      for (let fold = control.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
      // One line for a set of choices, not one for each.
      if (control.type === "radio" && [...marks.keys()].some((m) => m !== control && m.type === "radio" && m.name === control.name && m.form === control.form)) return;
      mark(control);
      if (first) return;
      first = control;
      // The browser tells every field of the form in one go; then the first of them gets the cursor.
      setTimeout(() => {
        const go = first;
        first = null;
        if (!go?.isConnected) return;
        go.focus({ preventScroll: true });
        const shown = go.getBoundingClientRect().height > 1 ? (go.closest("[data-field]") ?? go) : (marks.get(go)?.line ?? go);
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        shown.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
      });
    };

    const sent = (event: Event) => {
      for (const control of [...marks.keys()]) if (control.form === event.target) clear(control);
    };

    const typed = (event: Event) => { if (isFigure(event.target)) judge(event.target); };
    // Before the form is checked: a box nobody typed in is held to its limits as well.
    const pressed = (event: Event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement | HTMLInputElement>("button, input") : null;
      if (button?.type === "submit") figuresIn(button.form).forEach(judge);
    };
    const left = (event: Event) => {
      const box = event.target;
      if (!isFigure(box)) return;
      const text = figureText(box.value, Number(box.dataset.figure));
      if (text !== null && text !== box.value) write(box, text);
    };
    const dotted = (event: Event) => {
      const { formData } = event as FormDataEvent;
      const boxes = new Map(figuresIn(event.target as HTMLFormElement).map((box) => [box.name, Number(box.dataset.figure)]));
      for (const [name, places] of boxes) {
        const values = formData.getAll(name).map((value) => (typeof value === "string" ? figureSent(value, places) : value));
        // One value keeps its place; several under one name (a document's lines) keep their order among themselves.
        if (values.length === 1) formData.set(name, values[0]);
        else if (values.length > 1) { formData.delete(name); for (const value of values) formData.append(name, value); }
      }
    };

    document.addEventListener("input", typed, true);
    document.addEventListener("click", pressed, true);
    document.addEventListener("change", left, true);
    document.addEventListener("formdata", dotted, true);
    document.addEventListener("invalid", refused, true);
    for (const type of ["input", "change", "click"]) document.addEventListener(type, soon, true);
    for (const type of ["submit", "reset"]) document.addEventListener(type, sent, true);
    return () => {
      document.removeEventListener("input", typed, true);
      document.removeEventListener("click", pressed, true);
      document.removeEventListener("change", left, true);
      document.removeEventListener("formdata", dotted, true);
      document.removeEventListener("invalid", refused, true);
      for (const type of ["input", "change", "click"]) document.removeEventListener(type, soon, true);
      for (const type of ["submit", "reset"]) document.removeEventListener(type, sent, true);
      for (const control of [...marks.keys()]) clear(control);
    };
  }, []);

  return null;
}
