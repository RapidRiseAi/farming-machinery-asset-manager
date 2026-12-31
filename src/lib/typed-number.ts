import { num, qtyText } from "./num";

/**
 * One reader and one writer for every figure a person types (29 Dec 2026, open request 48).
 *
 * A comma and a dot are the same decimal, and the gaps the app itself shows between thousands may be typed back. Each
 * screen and each save had its own reading: a corrected invoice saved "2,5" hours as 0, a deposit of "33,3" percent was
 * billed at 33, R1,500 of trip income was R1,50. And a `type="number"` box was worse than any of them: Chrome in English
 * drops the comma as it is typed, without a word, so "45,5" litres was saved as 455.
 *
 * So no figure that may have decimals is asked for in a number box any more: `Input` makes it a text box with the number
 * keys, `FieldChecks` shows the person how it was read when they leave it, and what is sent is written with a dot.
 */

/**
 * What was typed as plain digits with a dot ("69029.5"), or null when it is blank or not a figure.
 *
 * `places` is how many decimals the box takes, and only decides the one case that can be read two ways: a lone comma with
 * exactly three figures behind it. "1,500" is one thousand five hundred where a figure never has three decimals (money,
 * litres, hours, kilometres), and a decimal where it may (a quantity: the app itself writes 1,125 kg).
 */
function plain(raw: string, places: number): string | null {
  let figure = raw.replace(/[\s']/g, "").replace(/%$/, "").replace(/^(-?)R/i, "$1");
  const thousands = (mark: "," | ".") => { figure = figure.split(mark).join(""); };
  // With both marks ("1.500,5", "1,500.5") the first groups thousands, in threes, and the last is the decimal.
  if (/^-?[1-9]\d{0,2}(\.\d{3})+,\d*$/.test(figure)) thousands(".");
  else if (/^-?[1-9]\d{0,2}(,\d{3})+\.\d*$/.test(figure)) thousands(",");
  // Twice the same mark can only be thousands.
  else if (/^-?[1-9]\d{0,2}(,\d{3}){2,}$/.test(figure)) thousands(",");
  else if (/^-?[1-9]\d{0,2}(\.\d{3}){2,}$/.test(figure)) thousands(".");
  else if (places < 3 && /^-?[1-9]\d{0,2},\d{3}$/.test(figure)) thousands(",");
  figure = figure.replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(figure)) return null;
  const sign = figure.startsWith("-") ? "-" : "";
  const [whole, decimals = ""] = figure.slice(sign.length).split(".");
  const digits = whole.replace(/^0+(?=\d)/, "") || "0";
  return `${sign}${digits}${decimals ? `.${decimals}` : ""}`;
}

/** A figure as a person typed it, or null when it is blank or not a figure, so nothing unreadable is saved as a number. */
export function typedNumber(raw: unknown, places = 2): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const read = typeof raw === "string" ? plain(raw, places) : null;
  return read === null ? null : Number(read);
}

/** A quantity: it may have three decimals, so a lone comma is always the decimal. */
export const typedQty = (raw: unknown): number | null => typedNumber(raw, 3);

/** What a figure box sends: digits and a dot, which every reader understands. What is not a figure goes as it was typed. */
export function figureSent(raw: string, places: number): string {
  return plain(raw, places) ?? raw;
}

/**
 * The same figure the way the app writes figures ("69 029,5"), so a person sees how it was read: "1,500" kilometres
 * becomes "1 500", "1.500" becomes "1,5". Null when it is not a figure, or has more decimals than the box takes (the box
 * says so instead).
 */
export function figureText(raw: string, places: number): string | null {
  const read = plain(raw, places);
  if (read === null) return null;
  const [whole, typed = ""] = read.split(".");
  const decimals = typed.length > places || places > 2 ? typed.replace(/0+$/, "") : typed;
  if (decimals.length > places) return null;
  const grouped = num(Number(whole), 0);
  return `${whole.startsWith("-") && !grouped.startsWith("-") ? "-" : ""}${grouped}${decimals ? `,${decimals}` : ""}`;
}

/** A number from a record, as a box opens with it: "69 029,5", "2,5", and nothing when there is none. */
export function figureBox(value: number | string | null | undefined): string {
  if (value == null || (typeof value === "string" && value.trim() === "")) return "";
  const figure = Number(value);
  return Number.isFinite(figure) ? qtyText(figure) : "";
}

/** An amount in cents, as a box opens with it: "450", "2 462,50". */
export function amountBox(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return "";
  return num(Math.round(cents) / 100, 2);
}

/**
 * What a figure box opens with, whatever the screen handed it: a number, "2462.50" or the app's own writing all come out
 * as "2 462,50", and a round amount without its nought cents, which are only in the way when it is changed.
 */
export function figureStart(value: unknown, places: number): string {
  if (typeof value === "number") return figureBox(value);
  const text = String(value ?? "");
  return (figureText(text, places) ?? text).replace(/,0+$/, "");
}

/** What is wrong with a typed figure, or null. An empty box is `required`'s to refuse, not this one's. */
export type FigureFault = "number" | "atLeast" | "atMost" | "decimals";
export function figureFault(raw: string, box: { places: number; min?: string; max?: string }): FigureFault | null {
  if (raw.trim() === "") return null;
  const read = plain(raw, box.places);
  if (read === null) return "number";
  if (box.min && Number(read) < Number(box.min)) return "atLeast";
  if (box.max && Number(read) > Number(box.max)) return "atMost";
  return (read.split(".")[1] ?? "").replace(/0+$/, "").length > box.places ? "decimals" : null;
}

/** How many decimals a box takes, from its `step`: "0.1" is one. Two when it does not say, as money and hours have. */
export function stepPlaces(step: unknown): number {
  const said = /^\d*\.(\d+)$/.exec(String(step ?? ""));
  if (said) return said[1].length;
  return /^\d+$/.test(String(step ?? "")) ? 0 : 2;
}

/**
 * What a box for a figure takes, as its `pattern`: digits with gaps, commas and dots, an R in front or a % behind. The
 * field then says "Numbers only." under itself (ui/field-checks.tsx) instead of the server refusing it after the send.
 */
export const FIGURE_PATTERN = "\\s*[Rr]?\\s*-?\\s*(?=[\\s'.,]*[0-9])[0-9\\s'.,]+%?\\s*";
