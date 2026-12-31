/**
 * Free-text terms that are about to be spliced into a PostgREST filter.
 *
 * `or=(name.ilike.%x%,make.ilike.%x%)` is parsed as an EXPRESSION, not as a
 * value, so a comma or a parenthesis inside `x` ends one condition and begins
 * another. Row-level security still bounds the result to rows the caller may
 * read, so the ceiling on this is "somebody filters their own data in a way the
 * interface did not intend" rather than a cross-tenant leak, but a string
 * going to a parser should not arrive unexamined, and the day somebody reuses
 * the pattern on a query that is not RLS-bounded, the habit is what saves it.
 *
 * PostgREST has no escape for these inside `or=(…)`, so each one becomes `_`,
 * LIKE's "any one character": "O'Brien" and "J.P. Botha (Pty) Ltd" find
 * themselves, and so does "O’Brien" typed on a phone, whose keyboard writes
 * another apostrophe. They were taken out until 30 Dec 2026, and such a name
 * found nothing at all. At the ends they say nothing and go. `%` and `*` go
 * everywhere: a lone `%` would match the entire table.
 */
export function sanitiseFilterTerm(raw: string, maxLength = 60): string {
  return raw
    .replace(/[%*]/g, " ")
    .replace(/[,()."'\u2018\u2019\u201c\u201d\\]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s_]+|[\s_]+$/g, "")
    .slice(0, maxLength);
}
