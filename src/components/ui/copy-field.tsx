"use client";

import { useState } from "react";
import { buttonVariants, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { CopyIcon, CheckIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";

/** Copies text that is too long to show in a field, such as the message to send. */
export function CopyButton({
  value,
  label,
  copiedLabel,
  variant = "primary",
  size = "sm",
  fullWidth,
}: {
  value: string;
  label: string;
  copiedLabel: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore: the link and the code are still on screen to copy by hand.
    }
  }

  return (
    <button type="button" onClick={copy} className={buttonVariants({ variant, size, fullWidth })}>
      {copied ? <CheckIcon className="shrink-0 text-base" /> : <CopyIcon className="shrink-0 text-base" />}
      {copied ? copiedLabel : label}
    </button>
  );
}

/**
 * Read-only value (an access link or its code) with a copy-to-clipboard button. Client
 * component, clipboard access needs the browser. Falls back to selecting the text
 * if the Clipboard API is unavailable.
 */
export function CopyField({
  value,
  label,
  copyLabel,
  copiedLabel,
}: {
  value: string;
  /** What the value is ("Link", "Code"), for a screen reader: the box itself has no words of its own. */
  label: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore, the value stays visible/selectable for a manual copy.
    }
  }

  return (
    <div className="flex items-stretch gap-2">
      <Input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 bg-surface-sunken font-mono" />
      <button type="button" onClick={copy} className={buttonVariants({ variant: "secondary", className: "shrink-0" })}>
        {copied ? <CheckIcon className="text-lg text-status-ok" /> : <CopyIcon className="text-lg" />}
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}
