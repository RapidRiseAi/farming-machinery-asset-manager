/**
 * What a closed fold of a form says it holds: "John Deere · 6120M · Year 2019 · CA 77-301" (29 Dec 2026, open request
 * 48). A form for changing something opened every fold with a value in it, so nothing was hidden, and Edit machine was
 * five phone screens long. Now the fold stays closed and says what is inside.
 */
export type HeldField = {
  kind: "words" | "number" | "date" | "tick";
  /** The field's own label. A name or a place speaks for itself; a number or a date does not. */
  label: string;
  value: string;
};

/** Longer than this a sentence somebody typed is cut: the fold shows what it is about, the field has it all. */
const LONGEST = 48;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** "450000.00" as "450 000". A year or a reading of four figures stays as it was typed. */
function figure(value: string): string {
  const [whole, part = ""] = value.replace(",", ".").split(".");
  const grouped = whole.length > 4 ? whole.replace(/\B(?=(\d{3})+$)/g, "\u00A0") : whole;
  return /^0*$/.test(part) ? grouped : `${grouped},${part}`;
}

function day(value: string, lang: string): string {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Date(y, m - 1, d).toLocaleDateString(lang.startsWith("af") ? "af-ZA" : "en-ZA", { day: "numeric", month: "short", year: "numeric" });
}

export function heldLine(fields: HeldField[], lang: string): string {
  const said: string[] = [];
  for (const f of fields) {
    const value = oneLine(f.value);
    // "Amount (R)" beside its amount is "Amount: 450 000": the unit is for the empty box.
    const label = oneLine(f.label).replace(/\s*\([^)]*\)$/, "");
    if (!value) continue;
    if (f.kind === "tick") said.push(label);
    else if (f.kind === "number") said.push(label ? `${label}: ${figure(value)}` : figure(value));
    else if (f.kind === "date") said.push(label ? `${label}: ${day(value, lang)}` : day(value, lang));
    else said.push(value.length > LONGEST ? `${value.slice(0, LONGEST).trimEnd()}...` : value);
  }
  return said.join(" · ");
}

/** The words of a field's label, without the star that marks it as required. */
function labelOf(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const label = el.labels?.[0];
  if (!label) return "";
  // A tick's label holds its hint as well: only its own words.
  const own = label.querySelector("span > span") ?? label;
  const copy = own.cloneNode(true) as HTMLElement;
  for (const extra of copy.querySelectorAll('[aria-hidden="true"], button')) extra.remove();
  return copy.textContent ?? "";
}

/** The filled-in fields under `root`, in the order they stand. Hidden ones and files are not the person's words. */
export function heldFields(root: ParentNode): HeldField[] {
  const out: HeldField[] = [];
  for (const el of root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")) {
    if (el instanceof HTMLSelectElement) {
      if (el.value) out.push({ kind: "words", label: labelOf(el), value: el.selectedOptions[0]?.textContent ?? "" });
      continue;
    }
    if (el instanceof HTMLInputElement) {
      if (["hidden", "file", "password", "submit", "button", "reset", "search"].includes(el.type)) continue;
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked) out.push({ kind: "tick", label: labelOf(el), value: "on" });
        continue;
      }
      if (el.type === "date") {
        out.push({ kind: "date", label: labelOf(el), value: el.value });
        continue;
      }
      if (el.type === "number" || el.inputMode === "decimal" || el.inputMode === "numeric") {
        out.push({ kind: "number", label: labelOf(el), value: el.value });
        continue;
      }
    }
    out.push({ kind: "words", label: labelOf(el), value: el.value });
  }
  return out;
}
