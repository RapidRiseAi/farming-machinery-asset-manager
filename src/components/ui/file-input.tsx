"use client";

import { useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { PaperclipIcon } from "./icons";
import { cn } from "./cn";

/**
 * A file box in the reader's own language (29 Dec 2026, open request 48). The browser's own says "Choose File, No file
 * chosen" in the phone's language whatever the app is set to. The real input lies over the whole box, so a tap, the
 * keyboard and a dropped file all work as before, also without JavaScript.
 */
export function FileInput({
  chooseLabel,
  onChange,
  className,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { chooseLabel: string }) {
  const [name, setName] = useState("");
  return (
    <div className={cn("relative flex min-h-[48px] items-center gap-2.5 rounded-lg border border-sand-300 bg-surface px-3.5 text-sm font-medium text-ink focus-within:ring-2 focus-within:ring-brand-500/40 hover:bg-sand-50 sm:min-h-[44px]", className)}>
      <PaperclipIcon className="shrink-0 text-base text-ink-muted" aria-hidden />
      <span className="min-w-0 break-words">{name || chooseLabel}</span>
      <input
        {...input}
        type="file"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setName(event.currentTarget.files?.[0]?.name ?? "");
          onChange?.(event);
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  );
}
