// How a save waiting on the phone is described to the person who made it: on its own screens
// (WaitingHere, offline-first phase 3) and on /queue. One place, so both say the same thing.

import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { syncReasonKey } from "./sync-refusal";
import type { QueuedMutation } from "./types";

/** What a kept form said when it was sent: its typed values (never the request id or a file). */
/**
 * A kept form field by its own name. React numbers a form's fields when it sends them, "1_name" or
 * (React 19) "_1_name"; its own rows ("0") and markers ("_1___pressed", "$ACTION_...") are not fields.
 */
export function fieldName(raw: string): string {
  return raw.replace(/^_?\d+_/, "");
}

export function typedFields(item: Pick<QueuedMutation, "form_entries">): [string, string][] {
  // React numbers a form's fields ("1_start") and adds its own row ("0"): shown by their own names.
  return (item.form_entries ?? []).flatMap((e) => {
    const name = fieldName(e[0]);
    return e.length === 2 && name !== "request_id" && !/^\d+$/.test(e[0]) && !name.startsWith("$") && !name.startsWith("_") ? [[name, e[1]] as [string, string]] : [];
  });
}

/** Why the server refused a kept form, in the words its own page would use. */
export function formRefusal(code: string, locale: Lang): string {
  if (code === "form_changed" || code === "form_failed" || code === "form_page_gone") return t(`offline.${code}`, locale);
  let decoded = code;
  try {
    decoded = decodeURIComponent(code);
  } catch {
    /* as it came */
  }
  // An action that answers in words (a returned { error }) is shown in those words.
  return errorMessage(decoded, locale) ?? (/\s/.test(decoded) ? decoded : t("offline.form_failed", locale));
}

export function entryTitle(item: QueuedMutation, locale: Lang): string {
  return item.type === "form" ? item.form_title || t("offline.types.form", locale) : t(`offline.types.${item.type}`, locale);
}

/** Why it is still waiting, when FLEETWISE refused it; null while it simply waits for signal. */
export function entryReason(item: QueuedMutation, locale: Lang): string | null {
  if (!item.sync_error) return null;
  return item.type === "form" ? formRefusal(item.sync_error, locale) : t(syncReasonKey(item.sync_error), locale);
}

/**
 * What it says: the fields as the screen showed them when they were kept, else (older saves, or a
 * save with no form) the raw fields by name, leaving out ids, tokens and React's own rows.
 */
export function entryPairs(item: QueuedMutation): [string, string][] {
  if (item.form_summary?.length) return item.form_summary;
  const raw = item.type === "form" ? typedFields(item) : Object.entries(item.fields ?? {});
  return raw.filter(([key, value]) => key !== "token" && !key.startsWith("$") && !/(^|_)id$/.test(key) && value !== "");
}
