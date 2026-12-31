/** What the `announcements` table takes for a page (20261209230000). */
const PATH = /^\/([A-Za-z0-9_?=&#-][A-Za-z0-9/_?=&#-]*)?$/;

/**
 * The page an announcement opens, from what was typed: "/reports", "reports", or the whole address copied out of the
 * address bar. Null when nothing was typed, "bad" when it is not a page on this site (31 Dec 2026: a copied address
 * answered "Something did not work", with nothing about the link).
 */
export function announceLink(raw: string, site: string): string | null | "bad" {
  const typed = raw.trim();
  if (!typed) return null;
  let path = typed;
  const host = hostOf(site);
  if (/^https?:\/\//i.test(typed) || (host && typed.toLowerCase().startsWith(`${host}/`))) {
    const full = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    if (hostOf(full) !== host) return "bad";
    const url = new URL(full);
    path = url.pathname + url.search + url.hash;
  } else if (!typed.startsWith("/")) {
    path = `/${typed}`;
  }
  return PATH.test(path) && path.length <= 200 ? path : "bad";
}

function hostOf(address: string): string | null {
  try {
    return new URL(address).host.toLowerCase();
  } catch {
    return null;
  }
}
