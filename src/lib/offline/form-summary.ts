// What a save kept on the phone said, in the words on the screen (offline-first, phase 3, 17 Dec 2026).
//
// A kept save holds the request exactly as React encoded it: field NAMES and raw values, where a
// vehicle is a uuid and a choice is its code. To show a person their own waiting entry ("Litres: 40,
// Vehicle: Hilux") the words have to be read off the form itself, while it is still on the screen.
// So the last form submitted is remembered for a moment (a capture-phase listener sees it before
// React does), and when its save is kept the form's visible fields are read: each one's label and
// the value as shown (a select's chosen option, not its id).
//
// The same listener answers "does this save need signal now?": a form or button marked
// `data-needs-signal` (signing out), or any save on the payment, two-step, admin or support pages.
// That cannot come from the build's action names: on Vercel each function holds only its own.

import type { QueuedMutation } from "./types";

export type SummaryPair = [label: string, value: string];

// A field capture asks whether FLEETWISE can be reached before it keeps a form (a few seconds).
const FRESH_MS = 12_000;
const MAX_PAIRS = 8;
const MAX_VALUE = 80;

let last: { form: HTMLFormElement | null; submitter: Element | null; at: number } | null = null;
let tracking = false;

/** Remember the last form submitted (and the button that sent it), before React handles it. */
export function trackSubmits(doc: Document = document): void {
  if (tracking) return;
  tracking = true;
  doc.addEventListener(
    "submit",
    (event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      last = { form, submitter: (event as SubmitEvent).submitter ?? null, at: Date.now() };
    },
    true,
  );
}

/** The form whose save is being sent now, if one was submitted a moment ago. */
export function lastSubmitted(now = Date.now()): { form: HTMLFormElement | null; submitter: Element | null } | null {
  return last && now - last.at < FRESH_MS && (!last.form || last.form.isConnected) ? last : null;
}

/** Pages whose saves never wait: paying, two-step, Rapid Rise's desks, signing in. */
export function pathNeedsSignal(pathname: string): boolean {
  return /^\/(billing|activate|suspended|closed|admin|mfa|support|login|signup|auth)(\/|$)/.test(pathname);
}

/** A save that must go now or not at all. */
export function needsSignalNow(pathname: string, sent: { form: Element | null; submitter: Element | null } | null): boolean {
  if (pathNeedsSignal(pathname)) return true;
  return Boolean(sent?.submitter?.closest("[data-needs-signal]") || sent?.form?.closest("[data-needs-signal]"));
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_VALUE ? `${flat.slice(0, MAX_VALUE - 1)}…` : flat;
}

function labelOf(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const fromLabel = control.labels?.[0]?.textContent;
  const fromAria = control.getAttribute("aria-label");
  const fromBy = control.getAttribute("aria-labelledby");
  const byText = fromBy ? control.ownerDocument.getElementById(fromBy.split(/\s+/)[0])?.textContent : null;
  const placeholder = "placeholder" in control ? control.placeholder : "";
  // A label also holds hints and "(optional)": its first line is the name.
  // A required field ends in its "*" marker, which is not part of its name.
  return clip((fromLabel || fromAria || byText || placeholder || "").split("\n")[0].replace(/\(optional\)|\(opsioneel\)/gi, "").replace(/\s*\*\s*$/, ""));
}

/** The first piece of text inside an element (a choice card's title, before its hint). */
function leafText(root: Element | null): string {
  if (!root) return "";
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (el.children.length === 0 && el.textContent?.trim()) return clip(el.textContent);
  }
  return "";
}

/**
 * The fields a person filled in, as they read on the screen: label and shown value, the ones with
 * nothing in them left out. Hidden fields (ids, request ids, React's own) are not shown.
 */
export function describeForm(form: HTMLFormElement): SummaryPair[] {
  const pairs: SummaryPair[] = [];
  const seenRadio = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (pairs.length >= MAX_PAIRS) break;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (!el.name || el.disabled) continue;
    let value = "";
    if (el instanceof HTMLSelectElement) {
      value = Array.from(el.selectedOptions).map((o) => o.textContent ?? "").join(", ");
      if (!el.value) value = "";
    } else if (el instanceof HTMLTextAreaElement) {
      value = el.value;
    } else {
      const type = el.type;
      if (["hidden", "submit", "button", "reset", "image", "password"].includes(type)) continue;
      if (type === "checkbox") {
        if (!el.checked) continue;
        const label = labelOf(el);
        if (label) pairs.push([label, "✓"]);
        continue;
      }
      if (type === "radio") {
        if (!el.checked || seenRadio.has(el.name)) continue;
        seenRadio.add(el.name);
        const legend = el.closest("fieldset")?.querySelector("legend")?.textContent ?? "";
        // A choice card holds a title and a hint: the title is its first piece of text.
        const choice = leafText(el.labels?.[0] ?? null) || labelOf(el) || el.value;
        if (legend) pairs.push([clip(legend), clip(choice)]);
        else if (choice) pairs.push([choice, "✓"]);
        continue;
      }
      if (type === "file") {
        value = Array.from(el.files ?? []).map((f) => f.name).join(", ");
      } else {
        value = el.value;
      }
    }
    value = clip(value);
    if (!value) continue;
    pairs.push([labelOf(el) || el.name.replace(/_/g, " "), value]);
  }
  return pairs;
}

/** `places`: how many decimals a figure's box took (ui/input.tsx), for the box that changes it. */
export type EditableField = { name: string; label: string; type: "text" | "number" | "date" | "long"; places?: number };

/**
 * The fields a person typed into (text, numbers, dates, notes), by name and label: what "change it"
 * offers for a record made offline before it is sent. Choices (a vehicle, a kind) are not offered:
 * their saved value is an id, and a mistaken one is fixed by deleting and making it again.
 */
export function editableFields(form: HTMLFormElement): EditableField[] {
  const out: EditableField[] = [];
  const seen = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (out.length >= 20) break;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.name || el.disabled || seen.has(el.name)) continue;
    if (el.name.startsWith("$") || el.name === "request_id") continue;
    let type: EditableField["type"] | null = null;
    if (el instanceof HTMLTextAreaElement) type = "long";
    else if (["text", "search", "tel", "email", "url", ""].includes(el.type)) type = "text";
    else if (el.type === "number") type = "number";
    else if (el.type === "date") type = "date";
    if (!type) continue;
    // A name read off an inputmode is a number too ("decimal" prices).
    if (type === "text" && (el.inputMode === "decimal" || el.inputMode === "numeric")) type = "number";
    seen.add(el.name);
    const places = el.dataset?.figure;
    out.push({ name: el.name, label: labelOf(el) || el.name.replace(/_/g, " "), type, ...(places === undefined ? {} : { places: Number(places) }) });
  }
  return out;
}

/** The typed-in fields of the form whose save is being kept now. */
export function editableOfLastSubmit(now = Date.now()): EditableField[] | undefined {
  const sent = lastSubmitted(now);
  if (!sent?.form) return undefined;
  try {
    const fields = editableFields(sent.form);
    return fields.length ? fields : undefined;
  } catch {
    return undefined;
  }
}

/** The summary for a save being kept now, read from the form that sent it. */
export function summaryOfLastSubmit(now = Date.now()): SummaryPair[] | undefined {
  const sent = lastSubmitted(now);
  if (!sent?.form) return undefined;
  try {
    const pairs = describeForm(sent.form);
    return pairs.length ? pairs : undefined;
  } catch {
    return undefined;
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** The list page each field capture belongs on, beside the record it names. */
const CAPTURE_HOME: Partial<Record<QueuedMutation["type"], string[]>> = {
  report_fault: ["/faults", "/driver"],
  log_fuel: ["/fuel", "/driver"],
  log_reading: ["/driver"],
  submit_checklist: ["/checklists", "/driver"],
  add_job_line: ["/jobcards"],
  complete_job: ["/jobcards"],
};

function valuesOf(m: QueuedMutation): string[] {
  const out = Object.values(m.fields ?? {});
  for (const e of m.form_entries ?? []) if (e.length === 2) out.push(e[1]);
  if (m.form_text) out.push(m.form_text);
  return out;
}

/**
 * Does this waiting entry belong on the screen at `pathname`? Yes on the page it was saved from,
 * on any page about a record it names (the vehicle, the job card: a uuid in the address that is
 * also in the entry), and for a field capture on its own list page.
 */
export function belongsHere(m: QueuedMutation, pathname: string): boolean {
  if (m.type === "form" && m.form_path) {
    const savedOn = m.form_path.split("?")[0].replace(/\/$/, "") || "/";
    if (savedOn === (pathname.replace(/\/$/, "") || "/")) return true;
  }
  const ids = pathname.match(UUID);
  if (ids?.length) {
    const lower = valuesOf(m).join(" ").toLowerCase();
    if (ids.some((id) => lower.includes(id.toLowerCase()))) return true;
  }
  return (CAPTURE_HOME[m.type] ?? []).includes(pathname);
}
