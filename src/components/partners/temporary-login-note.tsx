"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

/**
 * What a temporary contractor login is, in full on the contractor's home page and in one line on every other page
 * (31 Dec 2026, open request 48: the whole explanation took a quarter of a phone's screen above every single page).
 */
export function TemporaryLoginNote({ home, title, body, cta }: { home: string; title: string; body: string; cta: string }) {
  const full = usePathname() === home;
  return (
    <div
      role="note"
      data-temporary-login=""
      className={cn(
        "mb-5 flex justify-between gap-3 rounded-xl border border-brand-200 bg-brand-tint/40 px-4 sm:flex-row sm:items-center sm:gap-4",
        full ? "flex-col items-start py-3" : "items-center py-2",
      )}
    >
      <p className="min-w-0 text-sm text-sand-700 sm:flex-1">
        <span className="font-semibold text-sand-900">{title}</span>{full ? ` ${body}` : null}
      </p>
      <Link href="/become-a-partner" className={buttonVariants({ variant: "secondary", size: "sm", className: "shrink-0" })}>{cta}</Link>
    </div>
  );
}
