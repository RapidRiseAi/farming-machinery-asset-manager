import type { ReactNode } from "react";
import { cn } from "./cn";
import { CheckIcon, WarningIcon, InfoIcon } from "./icons";
import { ClearResultParams, ResultNotice } from "./clear-result-params";

export type FlashTone = "success" | "error" | "info" | "warning";

/**
 * The four tones, on the FLEETWISE palette.
 *
 * These were previously stock Tailwind, green-200/red-50/amber-800/blue-700 -
 * four colour families that appear nowhere in the brand, on the most widely
 * rendered component in the product (143 call sites).
 *
 * Each triple is verified: the text clears 4.5:1 on its own tint, and the tint
 * is distinguishable from both the cream page ground and a white card. Note
 * `info` is a warm neutral rather than a blue, there is no blue in this
 * palette, and an informational notice does not need a hue of its own when it
 * already has an icon and words.
 */
const TONES: Record<FlashTone, { wrap: string; icon: ReactNode }> = {
  success: {
    wrap: "border-callout-ok-edge bg-callout-ok-bg text-callout-ok-ink",
    icon: <CheckIcon />,
  },
  error: {
    wrap: "border-callout-danger-edge bg-callout-danger-bg text-callout-danger-ink",
    icon: <WarningIcon />,
  },
  warning: {
    wrap: "border-callout-warn-edge bg-callout-warn-bg text-callout-warn-ink",
    icon: <WarningIcon />,
  },
  info: {
    wrap: "border-callout-info-edge bg-callout-info-bg text-callout-info-ink",
    icon: <InfoIcon />,
  },
};

export type FlashProps = {
  /** The message to display. Render nothing when empty/undefined. */
  message?: ReactNode;
  tone?: FlashTone;
  className?: string;
  /**
   * Which result parameters to take out of the address bar once this message is on
   * screen. Default: every known outcome key (`RESULT_PARAMS`: saved, error, deleted,
   * added, sent, ...), never a filter, tab or step. Pass a list to narrow it, or `false`
   * for a message that must survive a refresh (a "do not pay again" warning) or a page
   * that must ship no client component at all.
   */
  clearParams?: readonly string[] | false;
  /**
   * Keep a success on the page. Only for one the person acts on ("Check your email for the link"):
   * a plain confirmation is said above the tab bar and goes by itself.
   */
  inline?: boolean;
};

/**
 * A confirmation this short is a notice above the tab bar; a longer one (an import's counts, what
 * happens next) is a thing to read, so it stays on the page.
 */
const NOTICE_MAX = 120;

/**
 * What an action did, said once. Feed it a message derived from searchParams, e.g. the
 * existing `?saved=1` / `?error=` pattern:
 *
 *   <Flash tone="success" message={searchParams.saved ? t("ui.saved", locale) : undefined} />
 *
 * A short success is a notice above the phone's tab bar and goes by itself (28 Dec 2026): the
 * page stays where it was after a save, and a banner at its top moved everything down and was
 * often out of sight. An error, a warning, or anything longer or with a link in it stays on the
 * page as a banner, for this view, and comes into view when it is off the screen.
 *
 * What does NOT stay is the parameter: a tiny client child strips the result keys from the
 * URL with `history.replaceState` once the message is shown, so a refresh, a Back or a shared
 * link does not say "Saved" again. See `clear-result-params.tsx`.
 */
export function Flash({ message, tone = "info", className, clearParams, inline = false }: FlashProps) {
  if (!message) return null;
  if (tone === "success" && !inline && clearParams !== false && typeof message === "string" && message.length <= NOTICE_MAX) {
    return <ResultNotice message={message} tone={tone} keys={clearParams} />;
  }
  const s = TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium",
        s.wrap,
        className,
      )}
    >
      <span className="mt-0.5 shrink-0 text-lg" aria-hidden>
        {s.icon}
      </span>
      <span className="min-w-0">{message}</span>
      {clearParams === false ? null : <ClearResultParams keys={clearParams} reveal />}
    </div>
  );
}

/**
 * Protects result keys from EVERY Flash on the page, not just one. `clearParams={false}`
 * only stops the Flash it is set on; another Flash (an always-on warning, say) would still
 * clear the key. Render this next to a message whose parameter must survive a refresh.
 * A hidden marker, no JavaScript of its own: `ClearResultParams` reads it.
 */
export function KeepResultParams({ keys }: { keys: readonly string[] }) {
  // Literal attribute name so it greps; it must equal KEEP_RESULT_PARAMS_ATTR.
  return <span hidden data-keep-result-params={keys.join(" ")} />;
}
