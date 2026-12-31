"use client";

import { useEffect, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { dequeue, listMutations, subscribe } from "@/lib/offline/queue";
import { flush } from "@/lib/offline/sync";
import type { QueuedMutation } from "@/lib/offline/types";
import { entryPairs, entryReason, entryTitle } from "@/lib/offline/waiting-text";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { CheckIcon } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty-state";

async function blobData(blob?: Blob): Promise<string | undefined> {
  if (!blob) return undefined;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// userId undefined: the server could not read who this is (a failed profile read on a bad
// connection), so the browser's own session decides whose captures to show.
export function QueueRecovery({ userId, locale }: { userId: string | null | undefined; locale: Lang }) {
  const [items, setItems] = useState<QueuedMutation[]>([]);
  const [other, setOther] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let visibleActor: string | null = null;
    const refresh = () => { void listMutations().then(all => {
      if (!active) return;
      const own = all.filter(m => m.scope === "public" || (visibleActor && m.actor_id === visibleActor));
      setItems(own); setOther(all.length - own.length); setReady(true);
    }).catch(() => { if (active) { setError(true); setReady(true); } }); };
    // Cached server props must not expose the previous account's drafts after a
    // sign-out or an account change in another tab. This only controls local display;
    // the API still validates the real authenticated session before every write.
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      visibleActor = userId === undefined ? (session?.user.id ?? null) : session?.user.id === userId ? userId : null;
      setItems(previous => previous.filter(m => m.scope === "public" || m.actor_id === visibleActor));
      refresh();
    });
    refresh(); const unsub = subscribe(refresh);
    return () => { active = false; unsub(); subscription.unsubscribe(); };
  }, [userId]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError(false);
    try { await action(); } catch { setError(true); } finally { setBusy(false); }
  };
  const download = async (item: QueuedMutation) => {
    const file = { ...item, photo: await blobData(item.photo), voice: await blobData(item.voice) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url;
    anchor.download = `fleetwise-capture-${item.client_id}.json`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="flex flex-col gap-3" aria-busy={busy}>
    {error ? <p role="alert" className="text-status-overdue">{t("offline.storageFailed", locale)}</p> : null}
    {other > 0 ? <p role="status" className="text-sm text-sand-600">{t("offline.otherAccount", locale)}</p> : null}
    {/* Only when there is something to retry: a disabled filled button over an empty
        queue still read as the thing to press. The empty state below says why not. */}
    {items.length ? <Button type="button" disabled={busy} onClick={() => void run(flush)}>{t("offline.retryAll", locale)}</Button> : null}
    {ready && !items.length ? (
      <div role="status" className="rounded-2xl border border-sand-200 bg-surface shadow-card">
        <EmptyState icon={<CheckIcon />} title={t("offline.emptyTitle", locale)} hint={t("offline.emptyQueue", locale)} />
      </div>
    ) : null}
    {items.map((item) => (
      <article key={item.client_id} className="flex flex-col gap-3 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card sm:p-5">
        <div>
          <h2 className="break-words font-semibold text-ink">{entryTitle(item, locale)}</h2>
          <p className="mt-0.5 text-sm text-ink-muted">{dateTime(new Date(item.queued_at), locale)}</p>
        </div>
        {/* Why it was kept, in words: a changed plan, profile or access is said as such (B3). */}
        {item.sync_error ? <p className="rounded-xl bg-callout-warn-bg px-3 py-2 text-sm text-callout-warn-ink">{entryReason(item, locale)}</p> : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
          {entryPairs(item).map(([key, value], i) => (
            <div key={`${key}-${i}`} className="min-w-0">
              <dt className="text-xs text-ink-muted">{key}</dt>
              <dd className="mt-0.5 break-words font-medium text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => download(item))}>{t("offline.exportCapture", locale)}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => {
            if (window.confirm(t("offline.removeConfirm", locale))) void run(() => dequeue(item.client_id));
          }}>{t("offline.removeCopy", locale)}</Button>
        </div>
      </article>
    ))}
  </div>;
}
