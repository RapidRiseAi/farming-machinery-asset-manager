"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { buttonVariants } from "@/components/ui/button";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * "Two people changed this at the same time" on the record's own screen (20261217090000), so nobody
 * works on from a value that may be overturned. Asks only on a screen about one record, only with
 * signal, and says nothing when nothing waits. The review screens themselves never show it.
 */
export function ConflictHere({ locale }: { locale: Lang }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState<string[]>([]);
  useEffect(() => {
    setOpen([]);
    if (pathname.startsWith("/conflicts")) return;
    const ids = pathname.match(UUID);
    const id = ids?.[ids.length - 1];
    if (!id || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    const controller = new AbortController();
    void fetch(`/api/conflicts/here?id=${encodeURIComponent(id)}`, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { open: [] }))
      .then((body: { open?: unknown }) => {
        if (Array.isArray(body.open)) setOpen(body.open.filter((x): x is string => typeof x === "string"));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [pathname]);
  if (open.length === 0) return null;
  const href = open.length === 1 ? `/conflicts/${open[0]}` : "/conflicts";
  return (
    <section
      aria-label={t("conflicts.hereTitle", locale)}
      data-testid="conflict-here"
      className="mb-4 rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-3 text-sm text-callout-warn-ink"
    >
      <h2 className="font-semibold">{t("conflicts.hereTitle", locale)}</h2>
      <p className="mt-0.5">{t("conflicts.hereHelp", locale)}</p>
      <Link href={href} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-2.5" })}>
        {t("conflicts.hereReview", locale)}
      </Link>
    </section>
  );
}
