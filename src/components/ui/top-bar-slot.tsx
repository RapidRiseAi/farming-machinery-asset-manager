"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A page's own bar over the phone's top bar (16 Dec 2026, the founder): a conversation shows its
 * back button, its name and its tools there, as WhatsApp and ChatGPT do, instead of the app's
 * logo with an empty stretch beside it. It covers the whole row of the layout's sticky header
 * (`#fw-topbar-slot`), on phones only; a computer keeps the page's own header.
 */
export function TopBarSlot({ children, label }: { children: ReactNode; label: string }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTarget(document.getElementById("fw-topbar-slot"));
  }, []);
  if (!target) return null;
  return createPortal(
    <div role="toolbar" aria-label={label} className="absolute inset-0 z-10 flex items-center gap-1 bg-surface px-1.5 lg:hidden">
      {children}
    </div>,
    target,
  );
}
