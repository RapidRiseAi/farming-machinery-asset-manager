import { Fragment, type ReactNode } from "react";

/** A day and its month, a number and its unit or time, typed thousands and all ("5 000 km", "30 days", "R1 200", "1 000-hour"), a number plate ("CA 77-301", "ABC 123 GP"), or a short word with a hyphen in it. */
const PIECE = /\d{1,2}\s(?:Jan|Feb|Mar|Mrt|Apr|May|Mei|Jun|Jul|Aug|Sep|Oct|Okt|Nov|Dec|Des)\p{L}{0,1}\.?(?:\s20\d\d)?(?![\p{L}\d])|(?:\d{1,3}(?:\s\d{3})+|\d)[\d.,/]*\s(?:kg|g|t|ml|l|L|mm|cm|km|m|kWh|kW|kVA|kPa|W|V|Ah|A|hp|cc|bar|h|days?|weeks?|months?|years?|hours?|minutes?|dag|dae|weke|maande?|jaar|uur|minuut)(?![\p{L}\d])|R\s?\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?|\p{Lu}{1,3}\s\d[\d-]*\d(?:\s\p{Lu}{2})?(?![\p{L}\d]|[.,]\d)|\d{1,3}(?:\s\d{3})+-\p{L}+|\S*\p{L}?\d?-\S*/gu;
/** Longer than this it has to be allowed to break, or it would push a narrow screen wider. */
const LONGEST = 14;
/** Between the facts of one line: "2 Dec 2026 · at 68 859 km · by Pieter Botha". */
const DOT = " · ";
/** The dot stays with the fact before it: a phone began a line with "· CA 412-889" (31 Dec 2026). */
const HELD = "\u00a0· ";
/** A fact this short goes to the next line whole: a phone wrote "by Pieter" and "Botha" on two (30 Dec 2026). */
const FACT = 24;

/**
 * A name whose pieces stay together at the end of a line: "15W-40", "GD-6", "20 L", "400 g" (28 Dec 2026, open request
 * 48). A phone broke "Engine oil 15W-40" after "15W-" and left the "g" of "400 g" alone on a line of its own.
 */
export function keepWords(text: ReactNode): ReactNode {
  if (typeof text !== "string") return text;
  if (!text.includes(DOT)) return pieces(text);
  return text.split(DOT).map((fact, i, all) => (
    <Fragment key={i}>
      {fact.length <= FACT && /[\s-]/.test(fact) ? <span className="whitespace-nowrap">{fact}</span> : pieces(fact)}
      {i < all.length - 1 ? HELD : null}
    </Fragment>
  ));
}

function pieces(text: string): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(PIECE)) {
    if (m[0].length > LONGEST || m[0].length < 2) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(<span key={m.index} className="whitespace-nowrap">{m[0]}</span>);
    at = m.index + m[0].length;
  }
  if (out.length === 0) return text;
  if (at < text.length) out.push(text.slice(at));
  return out;
}
