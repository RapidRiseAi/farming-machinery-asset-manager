import { fill } from "./fill";
import { t, type Lang } from "./i18n";

/**
 * Why an emailed report did not arrive, in words somebody can act on (31 Dec 2026). The run keeps what the mail service or
 * the report builder answered ("build: column ... does not exist"), which is for us, and the page showed exactly that.
 */
export function reportRunNote(error: string | null, recipients: string[], locale: Lang): string | null {
  if (!error) return null;
  if (error === "email-not-configured") return t("reportSchedules.failedEmail", locale);
  if (error.startsWith("build:")) return t("reportSchedules.failedBuild", locale);
  // "jan@x.co.za: no such mailbox; not sent, piet@x.co.za: refused" names who it did not reach.
  const named = [...new Set([...error.matchAll(/[^\s;,:]+@[^\s;,:]+/g)].map((m) => m[0]))];
  const who = named.length > 0 ? named : recipients;
  return who.length > 0 ? fill(t("reportSchedules.failedTo", locale), { who: who.join(", ") }) : t("reportSchedules.failedEmail", locale);
}
