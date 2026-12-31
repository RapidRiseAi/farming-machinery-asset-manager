import { cn } from "./cn";

/**
 * The look of one row in an `ActionMenu`.
 *
 * == Why it is its own module =================================================
 * Four components render a menu row and none of them can do it with a `className`:
 * `ActionMenu` itself, and the three things that appear INSIDE one, which are
 * `DialogForm` (open a form over this row), `ConfirmDialog` (delete this row) and
 * `SubmitButton` (post a one-field lifecycle action for this row). Each of those
 * otherwise renders through `buttonVariants`, which already supplies `justify-center`
 * and its own padding; `cn` does not de-duplicate conflicting Tailwind utilities, so
 * passing row padding as a `className` leaves both in the class list and the result is
 * a centred, doubly padded button.
 *
 * It lives here rather than in `action-menu.tsx` so that `SubmitButton` does not have
 * to import `ActionMenu`, and with it `Overlay`, `createPortal` and a focus trap, into
 * the module graph of every form in the product that has nothing to do with menus.
 *
 * == NEVER re-export this from a "use client" module ==========================
 * `action-menu.tsx` briefly carried `export { menuItemClass }` as a convenience, and a
 * plain function re-exported from a client module is not a function any more: it is a
 * CLIENT REFERENCE. A Server Component may render it as a component or pass it as a
 * prop, and calling it throws
 *
 *   Attempted to call menuItemClass() from the server but menuItemClass is on the
 *   client. It's not possible to invoke a client function from the server.
 *
 * which took down the whole of `/machines/[id]` to its error boundary. `tsc` cannot see
 * it, because the types are identical and correct; `next build` cannot see it, because
 * it compiles; the error exists only at render.
 *
 * Worse, it hides. `/incidents` had the same bad import and PASSED every gate, because
 * its one `menuItemClass()` call sits behind `r.job_card_id` and the test farm's
 * incident has no job card. It would have crashed for the first customer who linked a
 * repair to an accident. Server Components import it from here, directly, and this
 * module has no "use client" for exactly that reason.
 */
export function menuItemClass(
  tone: "default" | "danger" = "default",
  className?: string,
): string {
  return cn(
    "focus-ring inline-flex min-h-[52px] w-full items-center justify-start gap-3 rounded-xl px-2 py-1 text-left text-base",
    "font-medium leading-snug transition-colors focus-visible:ring-inset sm:min-h-[48px] sm:text-sm",
    PICTURE,
    // `callout-danger-ink` and not `danger-600`: the callout triple is the one pair
    // verified to clear 4.5:1 on its own tint in BOTH themes, and this row is tinted
    // on hover. A fixed shade from the scale fails that in dark mode.
    tone === "danger"
      ? "text-callout-danger-ink hover:bg-callout-danger-bg [&>svg]:bg-callout-danger-bg [&>svg]:text-callout-danger-ink"
      : cn("text-ink hover:bg-surface-sunken active:bg-sand-100", PLAIN),
    className,
  );
}

/**
 * The picture every row carries (`menu-rows.test.ts` keeps it so): a soft square before the words, as the phone's own
 * menu draws it, so that two lists of things to do look like one app (31 Dec 2026). Drawn from here, on whatever icon the
 * row holds and wherever it stands in it. A spinner takes the same place without the square: a turning square looks broken.
 */
const PICTURE =
  "[&>svg]:order-first [&>svg]:size-9 [&>svg]:shrink-0 [&>svg]:rounded-xl [&>svg]:p-2 [&>svg.animate-spin]:bg-transparent";
const PLAIN = "[&>svg]:bg-brand-tint [&>svg]:text-brand-ink";

/**
 * A menu row that holds a control (language, appearance, text size) rather than being one.
 * The same box as `menuItemClass()` (height, padding, icon gap) so its icon and
 * label start on the same line as the link rows around it, and no hover, because the row
 * itself does nothing when pressed: the control on its right does (8 Dec 2026).
 */
export const MENU_CONTROL_ROW = cn("flex min-h-[52px] w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-2 py-1 text-left sm:min-h-[48px]", PICTURE, PLAIN);
