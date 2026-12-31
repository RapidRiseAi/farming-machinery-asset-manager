"use client";

import { useCallback, useEffect, useState } from "react";
import { Toast } from "./toast";
import { NOTICE_EVENT, noticeDuration, noticeHostGone, noticeHostReady, type Notice } from "@/lib/notice";

/** More than this and the oldest goes: a stack of toasts hides the page they are about. */
const MAX_SHOWN = 3;

const isConfirmation = (notice: Notice) => notice.tone === "success" || notice.tone === "info";

/**
 * Shows what `showNotice()` says, from anywhere in the app. One instance, in the root
 * layout, so the signed-out pages (login, the public document page) have it too.
 *
 * Fixed just above the phone's tab bar, overlaying the page rather than pushing it down. The
 * same message twice is shown once; a button tapped five times during a failure should not
 * stack five apologies. A new confirmation takes the place of the one before it (29 Dec 2026):
 * somebody working quickly had three of them over the page, the oldest long out of date. What
 * went wrong stays until it is read. The box that holds them is always on the page, empty or not: a
 * screen reader only says what is put into a live region it already knew (28 Dec 2026).
 */
export function NoticeHost({ closeLabel }: { closeLabel: string }) {
  const [notices, setNotices] = useState<Array<Notice & { id: number }>>([]);

  useEffect(() => {
    let next = 0;
    const show = (notice: Notice | null | undefined) => {
      if (!notice || typeof notice.message !== "string" || !notice.message) return;
      setNotices((current) => {
        if (current.some((shown) => shown.message === notice.message)) return current;
        next += 1;
        const kept = isConfirmation(notice) ? current.filter((shown) => !isConfirmation(shown)) : current;
        return [...kept, { ...notice, id: next }].slice(-MAX_SHOWN);
      });
    };
    const onNotice = (event: Event) => show((event as CustomEvent<Notice>).detail);
    window.addEventListener(NOTICE_EVENT, onNotice);
    // What a page said before this was listening (a save's confirmation on arrival).
    for (const notice of noticeHostReady()) show(notice);
    return () => {
      window.removeEventListener(NOTICE_EVENT, onNotice);
      noticeHostGone();
    };
  }, []);

  const dismiss = useCallback((id: number) => setNotices((current) => current.filter((shown) => shown.id !== id)), []);

  return (
    <div
      data-notices
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 pb-safe print:hidden lg:bottom-6"
    >
      {notices.map((notice) => (
        <NoticeToast key={notice.id} notice={notice} closeLabel={closeLabel} onGone={dismiss} />
      ))}
    </div>
  );
}

/**
 * One notice. Its own component so the dismiss callback keeps one identity for the life of
 * the toast: `Toast` restarts its timer when that callback changes, so an inline arrow
 * would restart every toast's countdown each time another notice arrived.
 */
function NoticeToast({
  notice,
  closeLabel,
  onGone,
}: {
  notice: Notice & { id: number };
  closeLabel: string;
  onGone: (id: number) => void;
}) {
  const { id } = notice;
  const gone = useCallback(() => onGone(id), [onGone, id]);
  return (
    <Toast
      tone={notice.tone}
      message={notice.message}
      duration={noticeDuration(notice.tone, notice.message)}
      closeLabel={notice.closeLabel ?? closeLabel}
      onDismissed={gone}
      className="pointer-events-auto w-full max-w-md"
    />
  );
}
