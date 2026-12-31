/**
 * A client's own name and the name on its papers, on one line, so the right business is picked.
 *
 * When one is the start of the other ("De Hoek Wynkelder" and "De Hoek Wynkelder (Pty) Ltd") the longer one says both,
 * and a phone's list has room for it (31 Dec 2026: it read "De Hoek Wynkelder · De Hoek Wynkelde…").
 */
export function bothNames(name: string, papers: string | null | undefined): string {
  const a = name.trim();
  const b = (papers ?? "").trim();
  if (!b) return a;
  const [low, high] = [a.toLowerCase(), b.toLowerCase()];
  if (high.startsWith(low)) return b;
  if (low.startsWith(high)) return a;
  return `${a} · ${b}`;
}
