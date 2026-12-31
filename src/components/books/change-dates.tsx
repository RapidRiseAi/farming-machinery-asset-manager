"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { chipClass } from "@/components/ui/chip";
import { DialogForm, DialogPair, useDialogForm } from "@/components/ui/dialog-form";
import { TextField } from "@/components/ui/field";
import { CalendarIcon } from "@/components/ui/icons";

type Props = {
  /** The page these dates are for, and what else its address must keep (whose account, which payment). */
  path: string;
  keep?: Record<string, string>;
  from: string;
  to: string;
  /** The stretches people ask for by name. */
  quick: { key: string; from: string; to: string; label: string }[];
  words: { change: string; title: string; from: string; to: string; show: string; cancel: string; close: string };
};

/**
 * Which stretch of time an account covers: one button, and the choices behind it.
 *
 * A supplier's account had a card of its own for this ("Which period", four chips and a button), a customer's statement a
 * sentence and a button beside the customer (30 Dec 2026, open request 48). The dates belong to the list they are about,
 * so both have this in that list's heading: a named stretch goes at one tap, or two dates are typed.
 */
export function ChangeDates(props: Props) {
  const { words } = props;
  return (
    <DialogForm
      trigger={words.change} triggerIcon={<CalendarIcon />} triggerVariant="secondary" triggerSize="sm"
      title={words.title} closeLabel={words.close} size="md"
    >
      <Dates {...props} />
    </DialogForm>
  );
}

/** Inside the pop-up, so it can close it once the dates are chosen. */
function Dates({ path, keep = {}, from, to, quick, words }: Props) {
  const router = useRouter();
  const { close } = useDialogForm();
  const go = (a: string, b: string) => {
    // Typed the wrong way round, they still name one stretch.
    const [first, last] = a <= b ? [a, b] : [b, a];
    close();
    router.push(`${path}?${new URLSearchParams({ ...keep, from: first, to: last })}`, { scroll: false });
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const typed = new FormData(e.currentTarget);
        go(String(typed.get("from") || from), String(typed.get("to") || to));
      }}
    >
      <div className="flex flex-wrap gap-2">
        {quick.map((q) => (
          <button
            key={q.key} type="button" aria-pressed={q.from === from && q.to === to}
            className={chipClass(q.from === from && q.to === to)} onClick={() => go(q.from, q.to)}
          >
            {q.label}
          </button>
        ))}
      </div>
      <DialogPair>
        <TextField id="dates-from" name="from" type="date" label={words.from} defaultValue={from} required />
        <TextField id="dates-to" name="to" type="date" label={words.to} defaultValue={to} required />
      </DialogPair>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>{words.cancel}</Button>
        <Button type="submit">{words.show}</Button>
      </div>
    </form>
  );
}
