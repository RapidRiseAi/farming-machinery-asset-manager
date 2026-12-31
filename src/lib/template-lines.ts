import { typedNumber } from "@/lib/typed-number";

export type TemplateLine = { task: string; interval_hours: number | null; interval_months: number | null };

/**
 * The tasks of a service template, typed one per line as "Task | hours or km | months". Null when a line has no task or
 * no number that can be read, or when there are none: a line that could not be read used to be dropped without a word,
 * and the template was saved without that task (31 Dec 2026).
 */
export function parseTemplateLines(raw: string): TemplateLine[] | null {
  const typed = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const read = typed.map((line): TemplateLine | null => {
    const [task = "", first = "", months = ""] = line.split("|").map((part) => part.trim());
    const interval_hours = typedNumber(first);
    const interval_months = typedNumber(months);
    if (!task || (interval_hours == null && interval_months == null)) return null;
    if ((first && interval_hours == null) || (months && interval_months == null)) return null;
    return { task, interval_hours, interval_months };
  });
  return read.length > 0 && read.every((line) => line !== null) ? (read as TemplateLine[]) : null;
}
