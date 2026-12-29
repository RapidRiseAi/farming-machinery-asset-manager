import type { ReactNode } from "react";

/** A number and its unit, a number plate ("CA 77-301", "ABC 123 GP"), or a short word with a hyphen in it. */
const PIECE = /\d[\d.,/]*\s(?:kg|g|t|ml|l|L|mm|cm|km|m|kWh|kW|kVA|kPa|W|V|Ah|A|hp|cc|bar|h)(?![\p{L}\d])|\p{Lu}{1,3}\s\d[\d-]*\d(?:\s\p{Lu}{2})?(?![\p{L}\d]|[.,]\d)|\S*\p{L}?\d?-\S*/gu;
/** Longer than this it has to be allowed to break, or it would push a narrow screen wider. */
const LONGEST = 14;

/**
 * A name whose pieces stay together at the end of a line: "15W-40", "GD-6", "20 L", "400 g" (28 Dec 2026, open request
 * 48). A phone broke "Engine oil 15W-40" after "15W-" and left the "g" of "400 g" alone on a line of its own.
 */
export function keepWords(text: string): ReactNode {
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
