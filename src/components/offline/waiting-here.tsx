"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { listMutations, subscribe } from "@/lib/offline/queue";
import { storedActorId } from "@/lib/offline/capture";
import { belongsHere } from "@/lib/offline/form-summary";
import type { QueuedMutation } from "@/lib/offline/types";
import { entryPairs, entryReason, entryTitle } from "@/lib/offline/waiting-text";
import { createdBy, localListPath, localRecordAt, localRecordPath } from "@/lib/offline/local-records";
import { buttonVariants } from "@/components/ui/button";
import { dateTag } from "@/lib/days";

/**
 * Your own saves that have not reached FLEETWISE yet, on the screens they belong to (offline-first,
 * phase 3, 17 Dec 2026). With no signal a screen is the copy kept on the phone, from before the save,
 * so without this a reading saved offline was nowhere to be seen until it synced. Shown on the page it
 * was saved from, on any page about a record it names (the vehicle, the job card), and for a field
 * capture on its list. It goes the moment the save is sent, and the screen then reloads (SyncStatus).
 */
export function WaitingHere({ locale }: { locale: Lang }) {
  const pathname = usePathname() ?? "/";
  const [items, setItems] = useState<QueuedMutation[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => {
      // Only this person's (the account on this phone now): another login's saves are theirs.
      const me = storedActorId();
      void listMutations()
        .then((all) => {
          if (alive) setItems(all.filter((m) => m.scope === "app" && Boolean(me) && m.actor_id === me));
        })
        .catch(() => undefined);
    };
    load();
    const unsub = subscribe(load);
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  // A record made offline also waits on its own list (records made offline), where it opens.
  const onList = (m: QueuedMutation) => {
    const made = createdBy(m);
    return !!made && localListPath(made.kind) === pathname;
  };
  const here = items.filter((m) => belongsHere(m, pathname) || onList(m)).sort((a, b) => a.queued_at - b.queued_at);
  // The record's own screen drawn on the phone (/on-phone) already shows all of this.
  if (!here.length || pathname === "/queue" || localRecordAt(pathname, items)) return null;
  const lang = dateTag(locale);
  // A record made offline opens here, before it is sent (not when this IS its screen).
  const opens = (m: QueuedMutation) => {
    const path = localRecordPath(m);
    return path && path !== pathname ? path : null;
  };
  const time = (at: number) =>
    new Date(at).toLocaleString(lang, { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <section
      aria-label={t("offline.waitingTitle", locale)}
      className="mb-4 rounded-xl border border-callout-info-edge bg-callout-info-bg px-4 py-3 text-sm text-callout-info-ink"
      data-testid="waiting-here"
    >
      <h2 className="font-semibold">{t("offline.waitingHere", locale).replace("{count}", String(here.length))}</h2>
      <p className="mt-0.5">{t("offline.waitingHelp", locale)}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {here.slice(0, 5).map((m) => {
          const reason = entryReason(m, locale);
          const pairs = entryPairs(m).slice(0, 4);
          return (
            <li key={m.client_id} className="min-w-0 rounded-lg bg-surface/70 px-3 py-2 text-ink">
              <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="min-w-0 break-words font-medium">{entryTitle(m, locale)}</span>
                <span className="shrink-0 text-xs text-ink-muted">{time(m.queued_at)}</span>
              </p>
              {pairs.length ? (
                <dl className="mt-1 flex flex-col gap-0.5">
                  {pairs.map(([label, value], i) => (
                    <div key={`${label}-${i}`} className="break-words">
                      <dt className="inline text-ink-muted">{label}: </dt>
                      <dd className="inline">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {reason ? <p className="mt-1 break-words text-status-due">{reason}</p> : null}
              {opens(m) ? (
                <Link
                  href={opens(m) as string}
                  className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-1" })}
                >
                  {t("offline.localOpen", locale)}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Link href="/queue" className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-2" })}>
        {here.length > 5 ? t("offline.waitingMore", locale).replace("{count}", String(here.length - 5)) : t("offline.waitingAll", locale)}
      </Link>
    </section>
  );
}
