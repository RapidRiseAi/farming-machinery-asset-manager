"use client";

import { useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { useFieldsReturning } from "@/components/ui/fields-restored";
import { segmentClass, segmentedBarClass } from "@/components/ui/segmented";

type Term = "monthly" | "annual";

/** What a plan costs this account on one term, already written out. */
export type PlanTerm = {
  /** "R1 485,00 a month" */
  total: string;
  /** "15 spaces at R99,00" */
  detail: string;
  /** "Save R2 970,00 a year" */
  saves?: string;
  /** The plan and the term of today. */
  current: boolean;
};

export type PlanOption = {
  plan: string;
  name: string;
  blurb: string;
  gains: string[];
  loses: string[];
  terms: Record<Term, PlanTerm | null>;
};

/** The same plan on today's price list, for an agreement from before support equipment. */
const TODAYS_LIST = "todays-list";

/**
 * The three plans with what each would cost THIS account, on both terms (31 Dec 2026, open request 48).
 *
 * Changing plan was two dropdowns without one price: "Complete" and "Annual (2 months free)", and what that came to was
 * only said after pressing on. Nothing is chosen when it opens, so the form itself says what is still missing, and what
 * a plan adds or takes away stands under the one that is chosen.
 */
export function PlanChoice({ options, term: first, list, canKeep, words }: {
  options: PlanOption[];
  term: Term;
  /** Offered beside the plan of today when its agreement has no terms for support equipment. */
  list?: { title: string; note: string };
  /** Asking for a first plan: the one already open may be chosen too. */
  canKeep: boolean;
  words: { howOften: string; monthly: string; annual: string; choosePlan: string; now: string; gains: string; loses: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState<Term>(first);
  const [picked, setPicked] = useState("");
  // The term is a hidden box, which a refused save does not put back by itself.
  useFieldsReturning(box, (sent) => {
    const back = sent("billing_period")[0];
    if (back === "monthly" || back === "annual") setTerm(back);
    setPicked(sent("current_list")[0] === "1" ? TODAYS_LIST : (sent("plan")[0] ?? ""));
  });

  const open = (o: PlanOption, t: Term) => o.terms[t] != null && (canKeep || !o.terms[t]?.current);
  const chooseTerm = (t: Term) => {
    setTerm(t);
    const still = options.find((o) => o.plan === picked);
    if (!still || !open(still, t)) setPicked("");
  };

  const look = (on: boolean, off = false) =>
    cn("rounded-xl border", on ? "border-brand-500 bg-brand-tint" : off ? "border-edge-soft bg-surface-sunken" : "border-edge bg-surface");

  return (
    <div ref={box} className="flex flex-col gap-3">
      <input type="hidden" name="billing_period" value={term} />
      {picked === TODAYS_LIST ? <input type="hidden" name="current_list" value="1" /> : null}
      <div className={segmentedBarClass()} role="group" aria-label={words.howOften}>
        {(["monthly", "annual"] as const).map((t) => (
          <button key={t} type="button" onClick={() => chooseTerm(t)} aria-pressed={term === t} className={segmentClass(term === t)}>
            {t === "monthly" ? words.monthly : words.annual}
          </button>
        ))}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{words.choosePlan}</legend>
        {options.map((o) => {
          const price = o.terms[term];
          if (!price) return null;
          const free = open(o, term);
          const on = picked === o.plan;
          return (
            <div key={o.plan} className="contents">
              <div className={look(on, !free)}>
                <label className={cn("flex items-start gap-3 p-4", free && "cursor-pointer")}>
                  <input
                    type="radio" name="plan" value={o.plan} required
                    checked={on} disabled={!free} onChange={() => setPicked(o.plan)}
                    className="mt-0.5 size-5 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-ink">{o.name}</span>
                      {price.current ? <span className="rounded-full border border-edge-mid bg-surface px-2 py-0.5 text-xs font-semibold text-ink-muted">{words.now}</span> : null}
                    </span>
                    <span className="mt-0.5 block text-lg font-bold tabular-nums tracking-tight text-ink">{price.total}</span>
                    <span className="block text-sm tabular-nums text-ink-muted">{price.detail}</span>
                    {price.saves ? <span className="mt-1 block text-sm font-semibold text-status-ok">{price.saves}</span> : null}
                    <span className="mt-1 block text-sm text-ink-muted">{o.blurb}</span>
                  </span>
                </label>
                {on && (o.gains.length > 0 || o.loses.length > 0) ? (
                  <div className="flex flex-col gap-3 border-t border-edge-soft px-4 py-3 text-sm">
                    <Features title={words.gains} items={o.gains} />
                    <Features title={words.loses} items={o.loses} />
                  </div>
                ) : null}
              </div>
              {list && price.current ? (
                <label className={cn("flex cursor-pointer items-start gap-3 p-4", look(picked === TODAYS_LIST))}>
                  <input
                    type="radio" name="plan" value={o.plan} required
                    checked={picked === TODAYS_LIST} onChange={() => setPicked(TODAYS_LIST)}
                    className="mt-0.5 size-5 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{list.title}</span>
                    <span className="mt-0.5 block text-sm text-ink-muted">{list.note}</span>
                  </span>
                </label>
              ) : null}
            </div>
          );
        })}
      </fieldset>
    </div>
  );
}

function Features({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-semibold text-ink">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}
