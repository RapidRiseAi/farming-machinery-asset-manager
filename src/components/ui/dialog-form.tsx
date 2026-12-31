"use client";

/**
 * Capture forms in a dialog. Client module; the form inside is server-rendered.
 *
 *   <DialogForm trigger={t("tyres.add", locale)} title={t("tyres.addTitle", locale)}
 *     closeLabel={t("ui.close", locale)}>
 *     <form action={addTyre}>
 *       <DialogFields>
 *         <Field label=...><Input name="serial" /></Field>
 *         <DialogSection title={t(SECTION_KEY, locale)}>...optional fields...</DialogSection>
 *       </DialogFields>
 *       <DialogActions cancelLabel={t("common.cancel", locale)}>
 *         <SubmitButton>{t("common.save", locale)}</SubmitButton>
 *       </DialogActions>
 *     </form>
 *   </DialogForm>
 *
 * `DialogForm` props: `trigger`, `title`, `closeLabel`, `description?`, `size?`
 * ("lg" two-column | "md"), `defaultOpen?` (open on arrival, e.g. after a GET step or
 * a `?new=1` link), `triggerVariant?`, `triggerSize?`, `triggerFullWidth?`,
 * `triggerIcon?`, `triggerClassName?`, `triggerLabel?`, `triggerLook?` ("button" |
 * "menuItem"), `triggerTone?`.
 * `DialogActions`: `cancelLabel`, `note?`; closes the dialog when the form's submit
 * succeeds; when it is refused (?error=), the dialog stays, or reopens after the page
 * remounts, with what was typed and the reason in its action bar.
 * `DialogSection`: `title`, `defaultOpen?`; a collapsed group of optional fields that
 * spans both columns of `DialogFields` and says on its row what is filled in inside.
 * `DialogFields`: `columns?` (1 | 2). `DialogPair`: two short fields side by side on a phone too.
 * `useDialogForm()`: `{ close, titleId }` for anything inside that must close it.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { Overlay } from "./dialog";
import { Button, type ButtonSize, type ButtonVariant } from "./button";
import { menuItemClass } from "./menu-item";
import { ActionTileBody, actionTileClass } from "./action-tile";
import { Disclosure } from "./disclosure";
import { CloseIcon } from "./icons";
import { cn } from "./cn";
import { PendingGuardProvider, usePendingContainer } from "./pending-guard";
import { heldFields, heldLine } from "./fold-holds";
import { restoreFields, useFieldsRestored } from "./fields-restored";
import { KeptNote } from "./kept-note";
import { keepWords } from "./keep-words";

/**
 * A form that lives in a dialog instead of on the page.
 *
 * == The problem this solves ==================================================
 * Counted across the app, capture forms were revealed in four different ways, and
 * three of them cost something:
 *
 *   · ALWAYS OPEN. `/settings` renders twenty-two fields and `/suppliers` its whole
 *     "add a supplier" form with no disclosure at all, so the list you came to read
 *     starts below a form you did not ask for.
 *   · A URL ROUND TRIP. `/tyres` and `/incidents` reveal a row's form by navigating
 *     to `?check=<id>`, so revealing fields costs a full server render, and the URL
 *     you are left holding reopens the form next time you land on it.
 *   · COLLAPSED BUT RENDERED. `/suppliers` puts each row's eight-field edit form in a
 *     `<details>`, so every row ships its form to the browser to keep it hidden.
 *   · A DIALOG, which is what `/jobcards` already does, correctly, and what the rest
 *     of this file makes cheap enough to use everywhere.
 *
 * The fix is not to remove fields. It is to stop showing them until they are asked
 * for, without a navigation: the page shows what IS, a button asks for what is NEW.
 *
 * == Why children are server-rendered =========================================
 * `children` is a `<form action={serverAction}>` built by the Server Component that
 * renders this dialog. React sends it as part of the RSC payload and this client
 * component only mounts it, so server actions, `Field`, `SubmitButton` and the
 * offline capture hooks all keep working exactly as they do inline. Nothing about a
 * form has to change to move into a dialog except where it is wrapped.
 *
 * == Why it closes itself =====================================================
 * Every server action in this app ends in `redirect("/tyres?saved=added")`. That is
 * a soft navigation: this component keeps its position in the tree, so React keeps
 * its state, so `open` stays true and the dialog sits there holding a stale form
 * over the row it just wrote. `DialogActions` watches `useFormStatus()` for the
 * pending edge and closes on the way down. An action that redirects with `?error=`
 * closes too, and the page's `<Flash>` reports it, which is where every other error
 * on this product is already read.
 */

/** What a dialog reopened after a refused save puts back: the fields and the reason. */
type Restore = { fields: Array<[string, string]>; message: string };

type DialogFormState = {
  close: () => void;
  titleId: string;
  /**
   * Names this dialog in the retry snapshot, in a way that survives the page remounting:
   * its title and trigger text, and its place among triggers with the same text. Null when
   * that cannot be worked out (no plain-text title, or the trigger is not on the page).
   */
  retryIdentity: () => string | null;
  /** Set when this dialog reopened itself after a refused save, until DialogActions applies it. */
  restoreRef: { current: Restore | null };
};

const DialogFormContext = createContext<DialogFormState | null>(null);

/**
 * Lets anything inside the dialog close it, most usefully a Cancel button that is
 * rendered on the server, inside the form, and so cannot hold the open state itself.
 */
export function useDialogForm(): DialogFormState {
  const ctx = useContext(DialogFormContext);
  if (!ctx) {
    throw new Error("useDialogForm must be used inside a DialogForm.");
  }
  return ctx;
}

export type DialogFormProps = {
  /** Trigger label. */
  trigger: ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  triggerFullWidth?: boolean;
  triggerIcon?: ReactNode;
  triggerClassName?: string;
  /** Accessible name for the trigger when its label is an icon only. */
  triggerLabel?: string;
  title: ReactNode;
  /** One line under the title saying what this form is for. */
  description?: ReactNode;
  closeLabel: string;
  /** `lg` for a two-column form, `md` for a handful of fields. */
  size?: "md" | "lg";
  /**
   * `menuItem` styles the trigger as a row in an `ActionMenu` instead of a button.
   *
   * Without this the two look like different kinds of thing stacked in one menu, and
   * `triggerClassName` cannot fix it: `cn` does not de-duplicate, so button padding
   * and menu-row padding would both land.
   *
   * `bare` is a plain button wearing only `triggerClassName`: a whole row that opens its
   * own form (a task on the calendar, 28 Dec 2026).
   */
  triggerLook?: "button" | "menuItem" | "tile" | "bare";
  triggerTone?: "default" | "danger";
  /** For a `tile`: one short line under the label saying what it records. */
  triggerHint?: ReactNode;
  /**
   * Open on arrival. For a server-rendered page that should land with the dialog up,
   * e.g. step two after a GET step, or a "record one" link carrying `?new=1`. Read
   * once at mount; closing it afterwards is the person's choice.
   */
  defaultOpen?: boolean;
  children: ReactNode;
};

/**
 * Trigger button + the dialog its form lives in.
 *
 * Bottom sheet on a phone (within thumb reach, which is the whole reason `Overlay`
 * has a responsive alignment) and a centred modal once there is a mouse.
 */
export function DialogForm({
  trigger,
  triggerVariant = "primary",
  triggerSize = "md",
  triggerFullWidth,
  triggerIcon,
  triggerClassName,
  triggerLabel,
  title,
  description,
  closeLabel,
  size = "lg",
  triggerLook = "button",
  triggerTone = "default",
  triggerHint,
  defaultOpen = false,
  children,
}: DialogFormProps) {
  const [open, setOpen] = useState(defaultOpen);
  /** Something was filled in since it was opened; a ref, because typing must not draw the dialog again. */
  const touchedRef = useRef(false);
  const touched = () => {
    touchedRef.current = true;
  };
  const [kept, setKept] = useState(false);
  /** "Start over" puts a fresh form in the place of this one. */
  const [round, setRound] = useState(0);
  const uid = useId();
  const titleId = `dialog-form-title-${uid}`;
  const descId = `dialog-form-desc-${uid}`;
  // Not while its form is saving: closing would unmount the form mid-request, and the
  // dialog reopened would offer a fresh, unlocked Save (pending-guard.tsx).
  const { busyRef, rootRef, value: guard } = usePendingContainer();
  // Closed on purpose (Cancel, Close) or because it was saved: the next time it opens it is empty.
  const close = useCallback(() => {
    if (busyRef.current) return;
    touchedRef.current = false;
    setKept(false);
    setOpen(false);
  }, [busyRef]);
  // Closed by a tap beside it, Back or Esc, which is easily done by accident: a form somebody had begun to fill in
  // stays as it was, out of sight, and says so when it is opened again (29 Dec 2026, open request 48).
  const dismiss = useCallback(() => {
    if (busyRef.current) return;
    setKept(touchedRef.current);
    setOpen(false);
  }, [busyRef]);
  const startOver = () => {
    touchedRef.current = false;
    setKept(false);
    setRound((n) => n + 1);
  };
  const openDialog = () => setOpen(true);
  const restoreRef = useRef<Restore | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // React's useId does not survive the remount (a server id becomes a client one), so the
  // snapshot is keyed by what the person sees instead.
  const retryBase = [title, trigger].map((part) => (typeof part === "string" ? part : "")).join("|");
  const retryIdentity = useCallback(() => {
    const button = triggerRef.current;
    if (!button || retryBase === "|") return null;
    const same = [...document.querySelectorAll(`[data-retry-key="${CSS.escape(retryBase)}"]`)];
    return `${retryBase}#${same.indexOf(button)}`;
  }, [retryBase]);

  // A refused save redirects back with ?error=, and Next mounts the page afresh for the new
  // address: this dialog and everything typed in it were gone, the reason left at the top
  // of the page. So DialogActions keeps a snapshot as it submits (retry snapshot below);
  // when this same dialog mounts again and the page now shows a new error banner, it
  // reopens with the fields put back and the reason inside it.
  useEffect(() => {
    const identity = retryIdentity();
    const snapshot = identity ? readRetrySnapshot(identity) : null;
    if (!snapshot) return;
    let tries = 0;
    let timer = 0;
    const look = () => {
      const message = pageErrorMessage();
      if (message && message !== snapshot.bannerBefore) {
        clearRetrySnapshot();
        restoreRef.current = { fields: snapshot.fields, message };
        setOpen(true);
        return;
      }
      if (tries >= WATCH_TRIES * 2) {
        clearRetrySnapshot();
        return;
      }
      tries += 1;
      timer = window.setTimeout(look, WATCH_EVERY_MS);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [retryIdentity]);

  // Stable, so nothing inside the form re-renders because this dialog did (see the note in
  // pending-guard.tsx on what a mid-save re-render does to the form's status).
  const context = useMemo(() => ({ close, titleId, retryIdentity, restoreRef }), [close, titleId, retryIdentity]);

  return (
    <>
      {triggerLook === "tile" ? (
        <button
          ref={triggerRef}
          type="button"
          aria-label={triggerLabel}
          aria-haspopup="dialog"
          data-retry-key={retryBase}
          onClick={openDialog}
          className={actionTileClass(triggerVariant === "primary", triggerClassName)}
        >
          <ActionTileBody icon={triggerIcon} label={trigger} hint={triggerHint} primary={triggerVariant === "primary"} />
        </button>
      ) : triggerLook === "menuItem" || triggerLook === "bare" ? (
        <button
          ref={triggerRef}
          type="button"
          aria-label={triggerLabel}
          aria-haspopup="dialog"
          data-retry-key={retryBase}
          onClick={openDialog}
          className={triggerLook === "bare" ? triggerClassName : menuItemClass(triggerTone, triggerClassName)}
        >
          {triggerIcon}
          {trigger}
        </button>
      ) : (
        <Button
          ref={triggerRef}
          type="button"
          variant={triggerVariant}
          size={triggerSize}
          fullWidth={triggerFullWidth}
          leftIcon={triggerIcon}
          aria-label={triggerLabel}
          aria-haspopup="dialog"
          data-retry-key={retryBase}
          className={triggerClassName}
          onClick={openDialog}
        >
          {trigger}
        </Button>
      )}

      <Overlay
        open={open}
        kept={kept}
        onClose={dismiss}
        align="responsive"
        wide={size === "lg"}
        labelledBy={titleId}
        describedBy={description ? descId : undefined}
      >
        <PendingGuardProvider value={guard}>
          <DialogFormContext.Provider value={context}>
            <div ref={rootRef} className="contents">
              {/*
                Sticky rather than fixed: `Overlay`'s panel is the scroll container, so a
                long form scrolls under a header that keeps saying which form it is. On a
                phone that matters by field six.
              */}
              {/*
                The title block is as tall as the Close button and centres its content, so
                a one-line title sits level with Close (it used to ride 12px high against a
                48px button), while a title with a description still starts at the top.
                This matches `Modal`'s header in dialog.tsx.
              */}
              <div className="sticky top-0 z-10 border-b border-sand-100 bg-surface px-5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold leading-snug tracking-tight text-balance text-ink">
                    {keepWords(title)}
                  </h2>
                <button
                  type="button"
                  onClick={close}
                  data-pending-lock=""
                  className="focus-ring -mr-1 inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-lg px-2 text-xl text-sand-500 hover:bg-sand-100 disabled:opacity-50 sm:min-h-[40px]"
                >
                  <CloseIcon />
                  <span className="text-sm font-medium">{closeLabel}</span>
                </button>
                </div>
                {/* Under the title and Close, not beside Close: four words a line made it six lines tall. */}
                {description ? <p id={descId} className="pb-1 text-sm text-sand-600">{keepWords(description)}</p> : null}
              </div>
              {kept ? <KeptNote className="border-b" onStartOver={startOver} /> : null}
              <div key={round} className="px-5 py-4" onInputCapture={touched} onChangeCapture={touched}>{children}</div>
            </div>
          </DialogFormContext.Provider>
        </PendingGuardProvider>
      </Overlay>
    </>
  );
}

/**
 * The dialog's action bar: Cancel, plus whatever submits.
 *
 * Must be rendered inside the `<form>`, because that is what makes `useFormStatus()`
 * report this form's submission and not some other form on the page.
 *
 * Sticky to the bottom of the scrolling panel so "Save" is reachable without scrolling
 * a seventeen-field form to its end first. The negative margins let it span the
 * dialog's full width while the form itself keeps its padding.
 */
export function DialogActions({
  children,
  cancelLabel,
  /** Left-aligned note, e.g. which fields are required. */
  note,
}: {
  children: ReactNode;
  cancelLabel: string;
  note?: ReactNode;
}) {
  const { close, retryIdentity, restoreRef } = useDialogForm();
  const { pending } = useFormStatus();
  const wasPending = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  // The page's error message after a save that failed, shown here instead of closing.
  const [failure, setFailure] = useState<string | null>(null);
  // What the page's error banner said when the save started (a DOM read, never state, while
  // pending): only a new message after it settles is this save's failure.
  const bannerBefore = useRef("");
  const searchBefore = useRef("");

  useEffect(() => {
    if (pending) {
      wasPending.current = true;
      bannerBefore.current = pageErrorMessage();
      searchBefore.current = window.location.search;
      const form = bar.current?.closest("form");
      const identity = retryIdentity();
      if (form && identity) writeRetrySnapshot(identity, form, bannerBefore.current);
      return;
    }
    if (!wasPending.current) return;
    wasPending.current = false;
    // A failed save redirects back with ?error=, and the page renders its message as an
    // error banner (Flash, role="alert"). Closing threw away everything typed and left the
    // message at the top of the page, off-screen on a phone. So stay open, fields intact,
    // and show that message here.
    //
    // Next performs an action's redirect AFTER the form stops pending, so the outcome is
    // not on the page yet when this runs: watch briefly. A new error banner keeps the
    // dialog open; the address moving to a page without an error (a success redirect)
    // closes it at once; an action that only refreshed closes after the watch. Nothing here
    // sets state while the form is pending (see pending-guard.tsx for why that matters).
    let tries = 0;
    let timer = 0;
    const watch = () => {
      const message = pageErrorMessage();
      if (message && message !== bannerBefore.current) {
        // Still mounted (the action refreshed without a new address): the fields are here.
        clearRetrySnapshot();
        setFailure(message);
        return;
      }
      const search = window.location.search;
      const movedOn = search !== searchBefore.current && !/[?&]error=/.test(search);
      if (movedOn || tries >= WATCH_TRIES) {
        if (movedOn) clearRetrySnapshot();
        setFailure(null);
        close();
        return;
      }
      tries += 1;
      timer = window.setTimeout(watch, WATCH_EVERY_MS);
    };
    watch();
    return () => window.clearTimeout(timer);
  }, [pending, close, retryIdentity]);

  // Reopened after a refused save (DialogForm): put the fields back and say why.
  useEffect(() => {
    const restore = restoreRef.current;
    const form = bar.current?.closest("form");
    if (!restore || !form) return;
    restoreRef.current = null;
    restoreFields(form, restore.fields);
    setFailure(restore.message);
  }, [restoreRef]);

  return (
    <div ref={bar} className="sticky bottom-0 -mx-5 mt-4 flex flex-wrap [.flex-col>&]:mt-1 items-center justify-end gap-2 border-t border-sand-100 bg-surface px-5 py-3">
      {failure ? (
        <p role="alert" className="w-full rounded-lg bg-callout-danger-bg px-3 py-2 text-sm font-medium text-callout-danger-ink">
          {failure}
        </p>
      ) : null}
      {note ? <p className="mr-auto text-xs text-sand-500 max-sm:w-full">{note}</p> : null}
      <Button type="button" variant="ghost" onClick={close} disabled={pending}>
        {cancelLabel}
      </Button>
      {children}
    </div>
  );
}

/** How long DialogActions watches for a save's outcome: up to 1.5 s, every 100 ms. */
const WATCH_EVERY_MS = 100;
const WATCH_TRIES = 15;

/**
 * The retry snapshot: what a dialog was sending, kept for this tab for a minute, so the
 * same dialog can reopen with it if the page comes back with an error (DialogForm). One at
 * a time, keyed by the dialog and the page; files and the request id are left out.
 */
const RETRY_KEY = "fw:dialog-retry";
const RETRY_MS = 60_000;
type RetrySnapshot = { key: string; path: string; at: number; bannerBefore: string; fields: Array<[string, string]> };

function writeRetrySnapshot(key: string, form: HTMLFormElement, bannerBefore: string) {
  const fields: Array<[string, string]> = [];
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string" && name !== "request_id" && !name.startsWith("$ACTION")) fields.push([name, value]);
  }
  const snapshot: RetrySnapshot = { key, path: window.location.pathname, at: Date.now(), bannerBefore, fields };
  try {
    window.sessionStorage.setItem(RETRY_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage unavailable: a refused save closes the dialog, as before */
  }
}

function readRetrySnapshot(key: string): RetrySnapshot | null {
  try {
    const snapshot = JSON.parse(window.sessionStorage.getItem(RETRY_KEY) ?? "null") as RetrySnapshot | null;
    if (!snapshot || snapshot.key !== key || snapshot.path !== window.location.pathname) return null;
    if (Date.now() - snapshot.at > RETRY_MS) {
      clearRetrySnapshot();
      return null;
    }
    return snapshot;
  } catch {
    return null;
  }
}

function clearRetrySnapshot() {
  try {
    window.sessionStorage.removeItem(RETRY_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** The text of the page's error banner (a Flash with tone "error"), or "" when there is none. */
function pageErrorMessage(): string {
  const banner = document.querySelector('main [role="alert"]');
  return banner?.querySelector("span.min-w-0")?.textContent?.trim() || banner?.textContent?.trim() || "";
}

/**
 * A named, collapsed group of fields inside a dialog form.
 *
 * == Why a dialog is not enough on its own ====================================
 * Moving `/incidents`' capture form into a dialog hides twenty-two fields behind a
 * button, which fixes the page and not the form: the dialog then opens onto the same
 * twenty-two fields. Only five of them are ever needed to record that a bakkie hit a
 * gate (which machine, what kind, when, where, what happened); the rest are the SAPS
 * reference, the other driver's insurer, and a claim that does not exist yet on the
 * day of the accident.
 *
 * So the required few stay open and the rest become sections. Nothing is removed and
 * nothing moves to another screen, which matters because the person filling this in
 * may well have all of it in front of them on an insurer's letter.
 *
 * Closed, it says on its own row what is filled in inside ("John Deere · 6120M · Year 2019"), so
 * nothing is hidden from a person changing a record and the form still fits a phone
 * (29 Dec 2026: opening every fold with a value in it made Edit machine five screens long). Open it
 * by default only when its fields are what the person came for.
 *
 * A field inside that the form still needs opens the fold (`FieldChecks`): a Save that pointed at a
 * box nobody could see did nothing at all.
 */
export function DialogSection({
  title,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [holds, setHolds] = useState("");
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const read = () => setHolds(heldLine(heldFields(root), document.documentElement.lang));
    read();
    root.addEventListener("toggle", read, true);
    return () => root.removeEventListener("toggle", read, true);
  }, []);
  useFieldsRestored(ref, () => {
    if (ref.current) setHolds(heldLine(heldFields(ref.current), document.documentElement.lang));
  });
  return (
    <div ref={ref} className="sm:col-span-2">
      <Disclosure
        summary={
          <>
            <span className="block">{title}</span>
            {holds ? <span className="mt-0.5 line-clamp-2 break-words text-xs font-normal text-ink-muted group-open:hidden">{holds}</span> : null}
          </>
        }
        variant="inline"
        defaultOpen={defaultOpen}
      >
        <DialogFields className="pt-1">{children}</DialogFields>
      </Disclosure>
    </div>
  );
}

/**
 * Two short fields side by side on a phone as well: a rate and a term, a first and a last day. On a wider screen they
 * are two ordinary cells of `DialogFields`. Not for a field with a long hint under it, which would be four lines tall.
 */
export function DialogPair({ children }: { children: ReactNode }) {
  return <div className="field-pair grid grid-cols-2 gap-3 sm:contents [&>*]:min-w-0">{children}</div>;
}

/** Grid for the fields inside a dialog form. One column on a phone, two from `sm`. */
export function DialogFields({
  children,
  columns = 2,
  className,
}: {
  children: ReactNode;
  columns?: 1 | 2;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-3", columns === 2 && "sm:grid-cols-2", className)}>
      {children}
    </div>
  );
}
