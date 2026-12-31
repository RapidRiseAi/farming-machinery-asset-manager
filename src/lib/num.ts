/** Narrow no-break space, keeps "1 240" from wrapping mid-number; also between a figure and its unit. */
export const NNBSP = String.fromCharCode(0x202f);

/**
 * A number with thousands separators, e.g. 184320 → "184 320". Fractions are kept to
 * one place because meters read to a tenth; whole numbers stay whole.
 *
 * In a file of its own, without the dictionaries (29 Dec 2026): code on the phone says numbers too.
 */
export function num(value: number | null | undefined, maxFractionDigits = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";

  // Written out rather than delegated to `toLocaleString("en-ZA")`, for the reason set
  // out in `lib/money.ts`: a runtime with trimmed ICU data silently answers in en-US, so
  // the same number renders "184 320,5" on one side and "184,320.5" on the other. The
  // conventions `lib/format.ts` exists to enforce cannot depend on the runtime's locale tables.
  const whole = Math.abs(value % 1) < 1e-9;
  const digits = whole ? 0 : maxFractionDigits;
  const fixed = Math.abs(value).toFixed(digits);
  const [intPart, frac] = fixed.split(".");

  let grouped = "";
  for (let i = 0; i < intPart.length; i++) {
    if (i > 0 && (intPart.length - i) % 3 === 0) grouped += NNBSP;
    grouped += intPart[i];
  }

  const sign = value < 0 ? "-" : "";
  return frac ? `${sign}${grouped},${frac}` : `${sign}${grouped}`;
}

/** A quantity, with the decimals it has and none added: "2,5", "0,75", "4". A quote read "2,50" on a phone and "2.5" on a laptop. */
export function qtyText(value: number | null | undefined): string {
  return num(value, 3).replace(/(,\d*?)0+$/, "$1").replace(/,$/, "");
}
