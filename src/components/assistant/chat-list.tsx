"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { ChatIcon, PlusIcon } from "@/components/ui/icons";
import { buttonVariants } from "@/components/ui/button";
import { EARLIER_CHAT, type ChatSummary } from "@/lib/assistant/chats";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";

/** The link that opens one chat. */
export function chatHref(key: string): string {
  return `/assistant?chat=${encodeURIComponent(key)}`;
}

/**
 * The person's chats, most recently used first, with "New chat" on top (20261212100000). The
 * same list sits in the sidebar on a computer and in a sheet on a phone. Each chat is a link, so
 * opening one is an ordinary page load that reads its exchanges through RLS.
 */
export function ChatList({
  chats,
  activeKey,
  locale,
  onNavigate,
}: {
  chats: ChatSummary[];
  /** The chat on screen: its id, EARLIER_CHAT, or a new chat's id that is not in the list yet. */
  activeKey: string;
  locale: Lang;
  /** Called when a link is followed (closes the phone's sheet). */
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label={t("assistant.chats.title", locale)} className="flex flex-col gap-3">
      <Link href="/assistant" onClick={onNavigate} className={cn(buttonVariants({ variant: "secondary" }), "w-full justify-start")}>
        <PlusIcon aria-hidden />
        {t("assistant.chats.new", locale)}
      </Link>
      {chats.length === 0 ? (
        <p className="px-1 text-sm leading-6 text-ink-muted">{t("assistant.chats.none", locale)}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {chats.map((chat) => {
            const active = chat.key === activeKey;
            const title =
              chat.key === EARLIER_CHAT
                ? t("assistant.chats.earlier", locale)
                : (chat.title ?? t("assistant.chats.untitled", locale));
            return (
              <li key={chat.key}>
                <Link
                  href={chatHref(chat.key)}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "focus-ring flex min-h-[48px] items-start gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors",
                    active ? "bg-brand-tint text-ink" : "text-ink-muted hover:bg-surface-sunken hover:text-ink",
                  )}
                >
                  <ChatIcon aria-hidden className={cn("mt-0.5 shrink-0 text-base", active ? "text-brand-ink" : "text-ink-subtle")} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("line-clamp-2 break-words", active && "font-semibold")}>{title}</span>
                    <span className="mt-0.5 block text-2xs text-ink-subtle">
                      {shortDate(chat.lastAt, locale)}
                      {chat.whatsapp ? ` · ${t("assistant.chats.whatsapp", locale)}` : ""}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}

export type QuickAction = {
  key: string;
  label: string;
  /** What goes in the type bar. */
  text: string;
  /** A whole question: sent straight away. Otherwise it fills the bar to be finished. */
  send: boolean;
};

/** The quick actions under the type bar, as chips that scroll sideways on a phone. */
export function QuickActions({
  actions,
  disabled,
  onPick,
  locale,
  leading,
}: {
  actions: QuickAction[];
  disabled: boolean;
  onPick: (action: QuickAction) => void;
  locale: Lang;
  /** A chip that comes first (hands-free). */
  leading?: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={t("assistant.quick.title", locale)}
      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {leading}
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          disabled={disabled}
          onClick={() => onPick(action)}
          className="focus-ring inline-flex min-h-[40px] shrink-0 items-center rounded-full border border-edge-soft bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-brand-300 hover:bg-brand-tint disabled:cursor-not-allowed disabled:opacity-50"
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}


