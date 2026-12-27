"use client";

import { useEffect, useRef, useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { isNativeApp } from "@/lib/native/platform";
import { takeTrackAfterStart } from "@/lib/native/track-after-start";
import {
  nativeRecordingState, openNativeSettings, startNativeRecording, stopNativeRecording, subscribeNativeRecording,
  type NativeRecordingState,
} from "@/lib/native/recorder";
import type { RecorderLabels } from "./recorder-labels";

/**
 * Records a route from the phone. In a browser it works only while this screen stays open (a web
 * page cannot follow a phone once the screen locks), so it says so plainly and asks the phone to
 * stay awake; points are held and sent every half minute, and a batch that fails is sent with the
 * next. In the Android app (B6) it starts the app's own recorder instead: a foreground service with
 * a notification that keeps going with the screen locked, until the person stops it or the drive
 * ends.
 *
 * 27 Dec 2026 (open request 45, "start tracking"): a drive started with Record my route ticked starts
 * recording here by itself, once (track-after-start.ts), and the button says plainly which it is: a
 * red dot to record, a beating green one while it records.
 */
const SEND_EVERY_MS = 30_000;

type Held = { lat: number; lng: number; at: string; speed: number | null; accuracy: number | null };

export function RouteRecorder({ sessionId, ownerId, labels }: { sessionId: string; ownerId: string; labels: RecorderLabels }) {
  const [native, setNative] = useState(false);
  useEffect(() => setNative(isNativeApp()), []);
  return native
    ? <NativeRouteRecorder sessionId={sessionId} ownerId={ownerId} labels={labels} />
    : <BrowserRouteRecorder sessionId={sessionId} labels={labels} />;
}

function NativeRouteRecorder({ sessionId, ownerId, labels }: { sessionId: string; ownerId: string; labels: RecorderLabels }) {
  const [recording, setRecording] = useState<NativeRecordingState>(nativeRecordingState());
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribeNativeRecording(setRecording), []);
  const mine = recording.status === "recording" && recording.sessionId === sessionId;
  const mineRef = useRef(mine);
  mineRef.current = mine;

  const toggle = async () => {
    setBusy(true);
    try {
      if (mine) await stopNativeRecording(null);
      else await startNativeRecording({ owner: ownerId, sessionId, labels: { title: labels.notificationTitle, message: labels.notificationMessage } });
    } finally {
      setBusy(false);
    }
  };

  // Ticked on Start driving: record now, as if the person had tapped it.
  useEffect(() => {
    if (!mineRef.current && takeTrackAfterStart()) void toggle();
    // Once, when the card first shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status =
    recording.status === "denied" ? labels.nativeDenied
    : recording.status === "stopped" && recording.reason === "ended" ? labels.nativeEnded
    : mine ? `${labels.nativeRecording}${recording.queued > 0 ? ` ${labels.nativeQueued.replace("{n}", String(recording.queued))}` : ""}`
    : labels.nativeDisclosure;

  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={busy} aria-pressed={mine} className={recordButtonClass(mine)} onClick={() => void toggle()}>
        <RecordDot on={mine} /> {mine ? labels.stop : labels.start}
      </button>
      <p role="status" className="text-xs text-ink-muted">{status}</p>
      {recording.status === "denied" ? (
        <button type="button" className={buttonVariants({ variant: "ghost", size: "sm" })} onClick={() => void openNativeSettings()}>
          {labels.openSettings}
        </button>
      ) : null}
    </div>
  );
}

function BrowserRouteRecorder({ sessionId, labels }: { sessionId: string; labels: RecorderLabels }) {
  const [on, setOn] = useState(false);
  const [denied, setDenied] = useState(false);
  const held = useRef<Held[]>([]);

  // Ticked on Start driving: record now.
  useEffect(() => {
    if (takeTrackAfterStart()) setOn(true);
  }, []);

  useEffect(() => {
    if (!on) return;
    let wake: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };
    const stayAwake = () => void nav.wakeLock?.request("screen").then((lock) => { wake = lock; }).catch(() => undefined);
    stayAwake();
    // A phone drops the screen lock whenever this page is hidden (a call, another app), and
    // does not give it back: ask again when the page is in front once more.
    const onVisible = () => {
      if (document.visibilityState === "visible") stayAwake();
    };
    document.addEventListener("visibilitychange", onVisible);

    const watch = navigator.geolocation.watchPosition(
      (p) => {
        held.current.push({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          at: new Date(p.timestamp).toISOString(),
          speed: p.coords.speed == null ? null : p.coords.speed * 3.6,
          accuracy: p.coords.accuracy,
        });
      },
      () => {
        setDenied(true);
        setOn(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000 },
    );

    const send = async () => {
      if (held.current.length === 0) return;
      const batch = held.current;
      held.current = [];
      const response = await fetch("/api/positions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, points: batch }),
      }).catch(() => null);
      // No signal: keep them for the next try.
      if (!response?.ok) held.current = [...batch, ...held.current].slice(-200);
    };
    const timer = setInterval(() => void send(), SEND_EVERY_MS);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      navigator.geolocation.clearWatch(watch);
      clearInterval(timer);
      void send();
      void wake?.release().catch(() => undefined);
    };
  }, [on, sessionId]);

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-pressed={on}
        className={recordButtonClass(on)}
        onClick={() => {
          setDenied(false);
          setOn(!on);
        }}
      >
        <RecordDot on={on} /> {on ? labels.stop : labels.start}
      </button>
      <p role="status" className="text-xs text-ink-muted">
        {denied ? labels.denied : on ? `${labels.recording} ${labels.keepOpen}` : labels.keepOpen}
      </p>
    </div>
  );
}

/** Record my route, or Stop while it records: the same size as the driving card's other buttons. */
function recordButtonClass(on: boolean): string {
  return cn(buttonVariants({ variant: "secondary", fullWidth: true }), on && "border-brand-600 bg-callout-ok-bg text-brand-ink");
}

/** A red dot to record; a beating green one while it records, as a recording app shows it. */
function RecordDot({ on }: { on: boolean }) {
  return (
    <span aria-hidden className="relative flex size-3 shrink-0">
      {on ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" /> : null}
      <span className={cn("relative inline-flex size-3 rounded-full", on ? "bg-status-ok" : "bg-status-overdue")} />
    </span>
  );
}
