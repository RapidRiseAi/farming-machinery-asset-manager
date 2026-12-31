/**
 * Say something to the person from anywhere in the browser: a save that went through, a
 * failed download, an action that did not go through. One `<NoticeHost/>` in the root
 * layout listens and shows it as a toast just above the phone's tab bar.
 *
 * A DOM event rather than a React context, so a component needs no provider above it and
 * the host costs every page one listener. The message arrives already translated: the
 * host is in the root layout, and importing the dictionaries there would put them in the
 * bundle every page loads first.
 */
export type NoticeTone = "success" | "error" | "warning" | "info";

export type Notice = {
  tone: NoticeTone;
  /** Already translated. */
  message: string;
  /** The dismiss button's word, translated; the host falls back to its own. */
  closeLabel?: string;
};

export const NOTICE_EVENT = "fw:notice";

/** Said before the host was listening (a page can finish starting before the root layout's last part does). */
const waiting: Notice[] = [];
let listening = false;

/** The host is here: what was said before it was, and from now on the event. */
export function noticeHostReady(): Notice[] {
  listening = true;
  return waiting.splice(0);
}

/** The host is gone: what is said next waits for the next one. */
export function noticeHostGone(): void {
  listening = false;
}

export function showNotice(notice: Notice): void {
  if (typeof window === "undefined") return; // the server: there is nobody to tell
  if (!listening) {
    waiting.push(notice);
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent<Notice>(NOTICE_EVENT, { detail: notice }));
  } catch {
    /* no CustomEvent: there is nobody to tell */
  }
}

/** A short confirmation, up for as long as it takes to read twice. */
const BRIEF_MS = 3_500;
/** A slow reader's pace, about 15 characters a second. */
const MS_PER_CHARACTER = 65;

/** How long a notice stays up: errors until read, confirmations as long as their words need. */
export function noticeDuration(tone: NoticeTone, message = ""): number {
  if (tone === "error" || tone === "warning") return 12_000;
  return Math.min(10_000, BRIEF_MS + message.length * MS_PER_CHARACTER);
}
