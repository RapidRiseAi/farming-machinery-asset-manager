"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Button, buttonVariants } from "@/components/ui/button";
import { DownloadLink } from "@/components/ui/download-link";
import { ReportPending } from "@/components/ui/pending-guard";
import { t, type Lang } from "@/lib/i18n";
import type { DownloadLabels } from "@/lib/interaction-labels";
import { newRequestId } from "@/lib/request-id";
import { createSingleFlight } from "@/lib/single-flight";
import { num } from "@/lib/num";
import { dateTag } from "@/lib/days";
import { cn } from "@/components/ui/cn";
import { InfoTip } from "@/components/ui/info-tip";

type Part = { n: number; name: string; bytes: number; sha256: string; entries: number; kind: string };
type Table = { name: string; rows: number; status: string };
type Job = {
  id: string;
  status: "records" | "files" | "finishing" | "ready" | "failed" | "expired" | "cancelled";
  tables: Table[];
  parts: Part[];
  files_total: number;
  files_done: number;
  files_missing: number;
  bytes_total: number;
  bytes_done: number;
  last_error: string | null;
  expires_at: string | null;
  removed_at: string | null;
  created_at: string;
};

const RUNNING = new Set(["records", "files", "finishing"]);
const megabytes = (bytes: number) => num(bytes / 1_000_000, bytes < 10_000_000 ? 1 : 0);
/** A few small photos are not "0,0 MB". */
const sizeOf = (bytes: number) => (bytes < 100_000 ? `${num(Math.max(1, bytes / 1000), 0)} kB` : `${megabytes(bytes)} MB`);
const fill = (s: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((out, [k, v]) => out.split(`{${k}}`).join(v), s);

const ERROR_KEYS: Record<string, string> = {
  "export-limit": "exportJob.errLimit",
  "export-not-allowed": "exportJob.errNotAllowed",
  "retrieval-owner-only": "errors.retrievalOwnerOnly",
  "retrieval-ended": "errors.retrievalEnded",
  "export-gone": "exportJob.errGone",
};

/**
 * The complete export (20261120110000): records AND photos, PDFs and kept voice notes, prepared
 * in steps while this page is open (and finished overnight if it is closed), then offered as
 * numbered ZIP parts and a list of what is in it, through private links that last ten minutes and
 * are made again on every press while the archive is kept. What is left out is said, never shown.
 *
 * The parts say what they hold and the records open in Excel (31 Dec 2026): it was "Part 1", with
 * a file of code in it.
 */
export function CompleteExport({ farmId, locale, labels, quiet = false }: {
  farmId: string;
  locale: Lang;
  labels: DownloadLabels;
  /** Another button on the page comes first: this one stands back. */
  quiet?: boolean;
}) {
  const router = useRouter();
  const [job, setJob] = useState<Job | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const driving = useRef(false);
  const alive = useRef(true);

  const say = useCallback((code: string) => t(ERROR_KEYS[code] ?? "exportJob.errFailed", locale), [locale]);

  const call = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(path, { cache: "no-store", ...init });
    const body = (await response.json().catch(() => ({}))) as { job?: Job | null; jobs?: Job[]; error?: string; url?: string; outcome?: string };
    if (!response.ok) throw new Error(body.error ?? "export-failed");
    return body;
  }, []);

  // Moves a running job on, one bounded step at a time, while the page is open.
  const drive = useCallback(async (start: Job) => {
    if (driving.current) return;
    driving.current = true;
    let current: Job | null = start;
    let failures = 0;
    try {
      while (alive.current && current && RUNNING.has(current.status) && failures < 3) {
        try {
          const body = await call(`/api/farm/export/jobs/${current.id}/step`, { method: "POST" });
          if (body.job) {
            current = body.job;
            setJob(body.job);
          }
          failures = body.outcome === "error" ? failures + 1 : 0;
          if (body.outcome === "busy") await new Promise((r) => setTimeout(r, 3000));
        } catch (e) {
          failures += 1;
          setError(say(e instanceof Error ? e.message : "export-failed"));
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
      if (failures >= 3) setError(t("exportJob.paused", locale));
    } finally {
      driving.current = false;
    }
  }, [call, locale, say]);

  useEffect(() => {
    alive.current = true;
    call(`/api/farm/export/jobs?farm=${encodeURIComponent(farmId)}`)
      .then((body) => {
        const latest = body.jobs?.[0] ?? null;
        setJob(latest);
        if (latest && RUNNING.has(latest.status)) void drive(latest);
      })
      .catch((e) => setError(say(e instanceof Error ? e.message : "export-failed")))
      .finally(() => setLoaded(true));
    return () => {
      alive.current = false;
    };
  }, [call, drive, farmId, say]);

  const flight = useMemo(() => createSingleFlight<[() => Promise<void>]>(async (work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(say(e instanceof Error ? e.message : "export-failed"));
    } finally {
      setBusy(false);
    }
  }), [say]);

  const start = () => flight.run(async () => {
    requestId.current ??= newRequestId();
    const body = await call("/api/farm/export/jobs", {
      method: "POST",
      headers: { "content-type": "application/json", "x-request-id": requestId.current },
      body: JSON.stringify({ farm: farmId }),
    });
    requestId.current = null;
    if (body.job) {
      setJob(body.job);
      void drive(body.job);
    }
  });

  const download = (n: number) => flight.run(async () => {
    if (!job) return;
    const body = await call(`/api/farm/export/jobs/${job.id}/download?part=${n}`);
    if (!body.url) return;
    window.location.assign(body.url);
    // Taking the records is noted with the business, and closing an account waits for that note.
    setTimeout(() => { if (alive.current) router.refresh(); }, 1500);
  });

  const retry = () => flight.run(async () => {
    if (!job) return;
    const body = await call(`/api/farm/export/jobs/${job.id}/retry`, { method: "POST" });
    if (body.job) {
      setJob(body.job);
      void drive(body.job);
    }
  });

  const rows = job ? job.tables.reduce((n, tb) => n + tb.rows, 0) : 0;
  const ready = job?.status === "ready" && !job.removed_at;
  const running = !!job && RUNNING.has(job.status);
  const copied = job ? job.files_done + job.files_missing : 0;
  const small = "text-sm text-ink-muted";
  /** "Your records, in Excel", and "Photos and documents, part 2" when there is more than one of a kind. */
  const partLabel = (p: Part) => {
    const same = job?.parts.filter((other) => other.kind === p.kind) ?? [];
    const name = t(p.kind === "records" ? "exportJob.partRecords" : "exportJob.partFiles", locale);
    return same.length > 1 ? `${name}, ${fill(t("exportJob.partOf", locale), { n: String(same.indexOf(p) + 1) })}` : name;
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportPending pending={busy} />
      <p className={small}>{t("exportJob.lead", locale)} <InfoTip>{t("exportJob.scope", locale)}</InfoTip></p>

      {running && job ? (
        <div role="status">
          <p className="font-medium text-ink">
            {job.status === "records"
              ? fill(t("exportJob.progressRecords", locale), { rows: num(rows, 0) })
              : job.status === "files"
                ? fill(t("exportJob.progressFiles", locale), {
                    done: String(copied), total: String(job.files_total),
                    mb: megabytes(job.bytes_done), totalMb: megabytes(job.bytes_total),
                  })
                : t("exportJob.progressFinishing", locale)}
          </p>
          {job.status === "files" && job.files_total > 0 ? (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
              <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, Math.round((copied / job.files_total) * 100))}%` }} />
            </div>
          ) : null}
          <p className={cn("mt-2", small)}>{t("exportJob.keepOpen", locale)}</p>
        </div>
      ) : null}

      {ready && job ? (
        <div>
          <p className="font-medium text-ink">
            {fill(t(rows > 0 ? "exportJob.ready" : "exportJob.readyFiles", locale), {
              rows: num(rows, 0),
              files: String(job.files_done),
              mb: megabytes(job.parts.reduce((n, p) => n + p.bytes, 0)),
            })}
          </p>
          <ul className="mt-2 divide-y divide-edge-soft border-y border-edge-soft">
            {job.parts.map((p) => (
              <li key={p.n} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block font-medium text-ink">{partLabel(p)}</span>
                  <span className={cn("block tabular-nums", small)}>{sizeOf(p.bytes)}</span>
                </span>
                <Button type="button" variant="secondary" size="sm" className="shrink-0" disabled={busy} onClick={() => void download(p.n)}>
                  <span className="sr-only">{partLabel(p)}: </span>{t("exportJob.download", locale)}
                </Button>
              </li>
            ))}
            <li className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 font-medium text-ink">{t("exportJob.manifest", locale)}</span>
              <DownloadLink
                href={`/api/farm/export/jobs/${job.id}/download?contents=1`} labels={labels}
                className={buttonVariants({ variant: "secondary", size: "sm", className: "shrink-0" })}
              >
                <span className="sr-only">{t("exportJob.manifest", locale)}: </span>{t("exportJob.download", locale)}
              </DownloadLink>
            </li>
          </ul>
          {job.expires_at ? (
            <p className={cn("mt-2", small)}>
              {fill(t("exportJob.keptUntil", locale), { date: new Date(job.expires_at).toLocaleString(dateTag(locale), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) })}
            </p>
          ) : null}
          {job.files_missing > 0 ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-callout-warn-ink">
              <p className="min-w-0">{fill(t(job.files_missing === 1 ? "exportJob.missingOne" : "exportJob.missing", locale), { n: String(job.files_missing) })}</p>
              <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void retry()}>
                {t("exportJob.retry", locale)}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {job?.status === "failed" ? <p className="text-sm font-medium text-status-overdue">{t("exportJob.failed", locale)}</p> : null}
      {error ? <p role="alert" className="text-sm font-medium text-status-overdue">{error}</p> : null}

      {loaded && !running ? (
        <div>
          <Button type="button" variant={ready || quiet ? "secondary" : "primary"} disabled={busy} onClick={() => void start()}>
            {t(ready ? "exportJob.again" : "exportJob.start", locale)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
