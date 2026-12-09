/**
 * Is a suggested (global) partner already in this farm's own directory?
 *
 * "Add to my partners" copies a suggested row into the farm. It used to be offered on
 * every suggested row, forever, and a second tap made a second copy. The page and the
 * action both ask this one question, so the button that is hidden and the refusal that
 * guards it can never disagree.
 *
 * Name and phone, both normalised: case and spacing do not matter, and a number written
 * as +27 82 555 0134 is the same number as 082 555 0134.
 */
export function partnerMatchKey(name: string | null | undefined, phone: string | null | undefined): string {
  const n = (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("27") && digits.length === 11) digits = `0${digits.slice(2)}`;
  return `${n}|${digits}`;
}

/** A phone number as digits, with +27 written as the local 0 (the key above uses the same). */
function phoneDigits(phone: string | null | undefined): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("27") && digits.length === 11) digits = `0${digits.slice(2)}`;
  return digits;
}

/**
 * Does a client match what was typed into the client book's search (9 Dec 2026)?
 *
 * Any word of the name, trading name, contact or email, case ignored; or, when the query
 * has three digits or more, any part of a phone or WhatsApp number, however it was
 * written ("082 555" finds +27 82 555 0134).
 */
export function clientMatches(
  client: {
    name: string; trading_name?: string | null; contact_name?: string | null;
    email?: string | null; phone?: string | null; whatsapp?: string | null;
  },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = [client.name, client.trading_name, client.contact_name, client.email]
    .filter(Boolean).join(" ").toLowerCase();
  if (q.split(/\s+/).every((word) => text.includes(word))) return true;
  const digits = phoneDigits(q);
  return digits.length >= 3 && [client.phone, client.whatsapp].some((p) => phoneDigits(p).includes(digits));
}
