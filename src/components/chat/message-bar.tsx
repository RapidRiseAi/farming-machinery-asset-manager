"use client";

import { cn } from "@/components/ui/cn";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { CHAT_BODY, type Draft, type ChatRoom } from "@/lib/chat/protocol";
import { LIMITS, VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MAX_MS, mediaClassOf } from "@/lib/limits";
import { stableRequestId, uploadFile } from "@/lib/upload/client";
import { preferredMimeType } from "@/components/assistant/offline-voice";
import { CameraIcon, MicIcon, PaperclipIcon, SendIcon, Spinner, TrashIcon } from "@/components/ui/icons";
import { ReportPending } from "@/components/ui/pending-guard";
import { chatRequest, TaskState, useChatTask } from "./shared";

/**
 * The message bar, as WhatsApp has it (founder, 12 December 2026: "I don't want to go into a menu to
 * send a voice note"). A paperclip sends a photo or PDF straight away (with what is typed as its
 * caption); the microphone records a voice note right in the bar and the arrow sends it; with text
 * typed the microphone becomes Send. Recording is the browser's own (MediaRecorder): no assistant,
 * no transcription, no paid provider. Files go through the upload pipeline against the draft, which
 * keeps its id, so a retry after a lost response is the same message.
 */
/** The conversation's ground: sunken, with a faint dot grid fixed to the screen (so the type bar's
 *  strip and the conversation behind it line up dot for dot). */
export const CHAT_WALLPAPER = "bg-surface-sunken bg-fixed [background-image:radial-gradient(rgb(127_127_127/0.12)_1px,transparent_1px)] [background-size:16px_16px]";

export function MessageBar({ room, user, locale, draft, setDraft, onSent }: {
  room: ChatRoom; user: string; locale: Lang; draft: Draft; setDraft: (d: Draft) => void; onSent: () => Promise<void>;
}) {
  const task = useChatTask();
  const box = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const sendOnStop = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [micFailed, setMicFailed] = useState(false);
  // Grows with what is typed, up to about five lines, then scrolls inside itself.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft.body]);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    if (recorder.current?.state === "recording") { sendOnStop.current = false; recorder.current.stop(); }
    stream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const empty = !draft.body.trim();
  const target = { kind: "chat_message" as const, id: draft.id, farmId: room.farm_id, workshopId: null };

  const finish = async () => {
    await chatRequest("", { action: "send", room: room.id, id: draft.id, body: draft.body });
    setDraft({ id: crypto.randomUUID(), body: "" });
    void onSent().catch(() => undefined);
  };
  /** One file onto the draft, then the message goes. */
  const sendFile = (file: File, kind: "voice" | "file") => task.run(async () => {
    const mime = (file.type || "").split(";")[0].toLowerCase();
    const mediaClass = kind === "voice" ? "voice" : mediaClassOf(mime);
    if (!mediaClass || mediaClass === "command_audio") throw new Error("chat-file-type");
    await chatRequest("", { action: "prepare", room: room.id, id: draft.id });
    const outcome = await uploadFile({
      file, mime, mediaClass, target,
      label: kind === "voice" ? "voice" : "document",
      requestId: await stableRequestId(`chat:${user}:${draft.id}:${kind}`, file),
      finish: "generic",
      attachmentKind: kind === "voice" ? "voice" : mediaClass === "photo" ? "photo" : "doc",
    });
    if (!outcome.ok) throw new Error(outcome.code);
    await finish();
  });

  const sendText = () => {
    if (empty) return;
    void task.run(finish);
  };

  const startRecording = async () => {
    setMicFailed(false);
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = audio;
      const mime = preferredMimeType();
      const r = new MediaRecorder(audio, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: LIMITS.recorderAudioBitsPerSecond.value });
      recorder.current = r;
      chunks.current = [];
      let bytes = 0;
      const started = Date.now();
      r.ondataavailable = (e) => {
        if (!e.data.size) return;
        chunks.current.push(e.data);
        bytes += e.data.size;
        if (bytes >= VOICE_NOTE_MAX_BYTES) { sendOnStop.current = true; r.stop(); }
      };
      r.onstop = () => {
        if (timer.current) clearInterval(timer.current);
        audio.getTracks().forEach((track) => track.stop());
        setRecording(false);
        if (!sendOnStop.current || !chunks.current.length) return;
        const type = (r.mimeType || "audio/webm").split(";")[0];
        const file = new File(chunks.current, `voice-${crypto.randomUUID()}.${type === "audio/mp4" ? "m4a" : "webm"}`, { type });
        void sendFile(file, "voice");
      };
      sendOnStop.current = false;
      setSeconds(0);
      setRecording(true);
      r.start(1000);
      timer.current = setInterval(() => {
        const elapsed = Date.now() - started;
        setSeconds(Math.floor(elapsed / 1000));
        if (elapsed >= VOICE_NOTE_MAX_MS) { sendOnStop.current = true; r.stop(); }
      }, 250);
    } catch {
      setRecording(false);
      setMicFailed(true);
    }
  };
  const stopRecording = (send: boolean) => {
    sendOnStop.current = send;
    if (recorder.current?.state === "recording") recorder.current.stop();
  };

  // WhatsApp's bar (16 Dec 2026): the words in a rounded pill with the paperclip and camera inside
  // it on the right, and one round green button beside the pill: the microphone, or Send once
  // something is typed. Recording fills the pill with the timer and a bin to throw it away.
  const icon = "focus-ring mb-px grid size-11 shrink-0 place-items-center rounded-full text-xl text-ink-muted transition-colors hover:text-ink disabled:opacity-50";
  const big = "focus-ring grid size-12 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow-btn transition-colors hover:bg-brand-700 disabled:bg-brand-600/40";
  return (
    // A strip of the same wallpaper (fixed to the screen, so its dots line up with the
    // conversation's) carries the bar: messages pass under it, never show around it, and it
    // sits right on the tab bar with no band of plain page between (16 Dec 2026).
    <div className={cn("sticky bottom-[calc(var(--tabbar-h)+var(--safe-bottom))] z-20 -mx-3 mt-2 px-2 pb-2 pt-2 sm:-mx-5 sm:px-3 sm:pb-3 lg:bottom-0", CHAT_WALLPAPER)} data-chat-bar="">
      <ReportPending pending={recording || task.busy} />
      <div className="flex items-end gap-2">
        <div className="flex min-h-[48px] min-w-0 flex-1 items-end rounded-[24px] border border-edge-soft bg-surface pl-1 pr-1 shadow-xs focus-within:border-brand-ink/40">
          {recording ? (
            <>
              <button type="button" onClick={() => stopRecording(false)} aria-label={t("chat.cancelVoice", locale)} className={icon}>
                <TrashIcon />
              </button>
              <p role="status" className="flex min-h-[46px] flex-1 items-center gap-2 px-2 text-base text-ink">
                <span className="size-2.5 animate-pulse rounded-full bg-status-overdue" aria-hidden />
                {t("chat.recordingBar", locale).replace("{time}", `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`)}
              </p>
            </>
          ) : (
            <>
              <textarea ref={box} rows={1} value={draft.body} maxLength={CHAT_BODY} aria-label={t("chat.write", locale)} placeholder={t("chat.write", locale)}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                onKeyDown={(e) => {
                  // Enter sends where there is a keyboard and a mouse; on a phone Enter is a new line.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
                    e.preventDefault();
                    sendText();
                  }
                }}
                className="block max-h-40 min-h-[46px] min-w-0 flex-1 resize-none bg-transparent px-3 py-[11px] text-base leading-6 text-ink placeholder:text-ink-subtle focus:outline-none focus-visible:outline-none" />
              <button type="button" onClick={() => fileInput.current?.click()} disabled={task.busy} aria-label={t("chat.attachFile", locale)} className={icon}>
                <PaperclipIcon />
              </button>
              {empty ? (
                <button type="button" onClick={() => cameraInput.current?.click()} disabled={task.busy} aria-label={t("chat.takePhoto", locale)} className={icon}>
                  <CameraIcon />
                </button>
              ) : null}
              <input ref={fileInput} type="file" accept="image/*,application/pdf" className="sr-only" tabIndex={-1} aria-hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void sendFile(file, "file");
                }} />
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void sendFile(file, "file");
                }} />
            </>
          )}
        </div>
        {recording ? (
          <button type="button" onClick={() => stopRecording(true)} aria-label={t("chat.sendVoice", locale)} className={big}>
            <SendIcon className="text-lg" />
          </button>
        ) : empty ? (
          <button type="button" onClick={() => void startRecording()} disabled={task.busy} aria-label={t("chat.recordVoice", locale)} className={big}>
            {task.busy ? <Spinner /> : <MicIcon className="text-xl" />}
          </button>
        ) : (
          <button type="button" onClick={sendText} disabled={task.busy} aria-label={t("chat.send", locale)} className={big}>
            {task.busy ? <Spinner /> : <SendIcon className="text-lg" />}
          </button>
        )}
      </div>
      {micFailed ? <p role="alert" className="mt-1 px-3 text-sm text-status-overdue">{t("chat.recordFailed", locale)}</p> : null}
      <TaskState {...task} locale={locale} />
    </div>
  );
}
