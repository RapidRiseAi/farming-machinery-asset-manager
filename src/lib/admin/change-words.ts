import { t, type Lang } from "@/lib/i18n";

/**
 * What a line of the change log says, in words: it keeps the name of a table and "insert", and the security page printed
 * them as they are ("insert · farm_feature_access"). A table without words here is still shown, with its underscores
 * turned into spaces, so a new one is never left out.
 */
export function changeWords(entity: string, action: string, locale: Lang): { what: string; did: string } {
  return { what: wordsOr(`adminSecurity.what.${entity}`, entity, locale), did: wordsOr(`adminSecurity.did.${action}`, action, locale) };
}

function wordsOr(key: string, raw: string, locale: Lang): string {
  const said = t(key, locale);
  if (said !== key) return said;
  const plain = raw.replace(/_/g, " ").trim();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** Lines that say the same straight after each other become one line with a count: ten notifications were ten rows. */
export function inRuns<T>(rows: readonly T[], same: (row: T) => string): { first: T; times: number }[] {
  const runs: { first: T; times: number; key: string }[] = [];
  for (const row of rows) {
    const key = same(row);
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.times += 1;
    else runs.push({ first: row, times: 1, key });
  }
  return runs.map(({ first, times }) => ({ first, times }));
}
