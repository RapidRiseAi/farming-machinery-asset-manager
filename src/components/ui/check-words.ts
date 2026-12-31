import { num } from "@/lib/num";
import { figureBox, figureFault } from "@/lib/typed-number";
import { dateTag } from "@/lib/days";

/** Every line a field can say about itself, in the reader's language. The server fills them in (root layout). */
export const CHECK_WORDS = [
  "fill", "choose", "tick", "file", "date", "time", "email", "web", "number", "parts", "atLeast", "atMost",
  "notBefore", "notAfter", "whole", "oneDecimal", "twoDecimals", "threeDecimals", "short", "long",
] as const;
export type CheckWords = Record<(typeof CHECK_WORDS)[number], string>;

/** What is read of a field: a real input, or a stand-in in a test. */
export type Checked = {
  tagName: string;
  type: string;
  min?: string;
  max?: string;
  step?: string;
  minLength?: number;
  maxLength?: number;
  title?: string;
  inputMode?: string;
  validationMessage?: string;
  dataset?: { missing?: string };
  validity: Partial<ValidityState>;
};

const DATES = ["date", "datetime-local", "month"];
const with_ = (words: string, value: string) => words.replace("{n}", value);
const decimals = (step: string | undefined) => (/[.,](\d+)$/.exec(step ?? "")?.[1] ?? "").length;

const tooFine = (places: number, words: CheckWords) =>
  [words.whole, words.oneDecimal, words.twoDecimals, words.threeDecimals][places] ?? words.number;

/** What is wrong with the figure in a figure box (ui/input.tsx), in words, or nothing. An empty one is `required`'s to refuse. */
export function figureWords(value: string, box: { figure?: string; min?: string; max?: string }, words: CheckWords): string {
  const places = Number(box.figure ?? 0);
  const fault = figureFault(value, { places, min: box.min, max: box.max });
  if (fault === "atLeast") return with_(words.atLeast, figureBox(box.min));
  if (fault === "atMost") return with_(words.atMost, figureBox(box.max));
  return fault === "decimals" ? tooFine(places, words) : fault ? words.number : "";
}

/** A limit as a person reads it: "69 029,5", or "29 Dec 2026, 07:00". */
function limit(value: string, type: string, lang: string): string {
  if (!DATES.includes(type)) return type === "time" ? value : num(Number(value), Math.max(1, decimals(value)));
  const [day, time] = value.split("T");
  const at = new Date(`${day.length === 7 ? `${day}-01` : day}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return value;
  const said = at.toLocaleDateString(dateTag(lang), {
    ...(type === "month" ? {} : { day: "numeric" as const }), month: "short", year: "numeric", timeZone: "UTC",
  });
  return time ? `${said}, ${time.slice(0, 5)}` : said;
}

/**
 * What is wrong with a field, in one short line: what to do, not what went wrong ("Choose a date.", "Must be 69 029 or
 * more."). A field that may be answered another way brings its own words in `data-missing`.
 */
export function checkText(field: Checked, words: CheckWords, lang: string): string {
  const { validity, type } = field;
  const dated = DATES.includes(type) || type === "time";
  // A half-typed date or a letter in a number box also counts as empty: say the nearer thing first.
  if (validity.badInput) return dated ? words.parts : words.number;
  if (validity.valueMissing) {
    if (field.dataset?.missing) return field.dataset.missing;
    if (field.tagName === "SELECT" || type === "radio") return words.choose;
    if (type === "checkbox") return words.tick;
    if (type === "file") return words.file;
    if (type === "time") return words.time;
    return DATES.includes(type) ? words.date : words.fill;
  }
  if (validity.typeMismatch) return type === "url" ? words.web : words.email;
  if (validity.rangeUnderflow) return with_(dated ? words.notBefore : words.atLeast, limit(field.min ?? "", type, lang));
  if (validity.rangeOverflow) return with_(dated ? words.notAfter : words.atMost, limit(field.max ?? "", type, lang));
  if (validity.stepMismatch) return tooFine(decimals(field.step), words);
  if (validity.tooShort) return with_(words.short, String(field.minLength));
  if (validity.tooLong) return with_(words.long, String(field.maxLength));
  if (validity.patternMismatch) return field.title || (field.inputMode === "decimal" ? words.number : words.fill);
  return field.validationMessage || words.fill;
}
