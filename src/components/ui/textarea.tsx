import type { TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean;
};

/** Multiline text input. Pair with `Field`. */
export function Textarea({ className, invalid, rows = 4, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(
        "block w-full rounded-xl border border-sand-300 bg-surface px-3.5 py-2.5 text-base text-ink",
        "placeholder:text-sand-400 shadow-xs transition-colors",
        "focus:border-brand-500 focus:shadow-[0_0_0_4px_rgb(0_87_44/0.12)] focus-ring disabled:cursor-not-allowed disabled:bg-sand-100 disabled:opacity-70",
        "aria-[invalid=true]:border-status-overdue",
        className,
      )}
      {...props}
    />
  );
}
