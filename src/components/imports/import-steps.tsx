import type { ChangeEvent, ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { DocumentsIcon } from "@/components/ui/icons";
import { SHEET_ACCEPT } from "@/lib/sheet-chosen";

/**
 * What somebody does to bring a file in, numbered, each step with its button beside it. The vehicle list and the bank
 * statement each drew their own (29 Dec 2026, open request 48).
 */
export function ImportSteps({ steps }: { steps: { title: string; hint: ReactNode; action?: ReactNode }[] }) {
  return (
    <Card>
      <ol className="flex flex-col divide-y divide-edge-soft">
        {steps.map((step, i) => (
          <li key={step.title} className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center self-start rounded-full bg-brand-tint text-sm font-bold text-brand-ink">{i + 1}</span>
            <div className="min-w-0 flex-1 basis-56">
              <h2 className="font-semibold text-ink">{step.title}</h2>
              <p className="mt-0.5 break-words text-sm text-ink-muted">{step.hint}</p>
            </div>
            {step.action}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** The button that chooses the sheet: the main thing to press until one is chosen, and a quieter one after. */
export function ChooseSheet({ label, chosen, onFile }: { label: string; chosen: boolean; onFile: (e: ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <label className={buttonVariants({ variant: chosen ? "secondary" : "primary", className: "cursor-pointer focus-within:ring-2 focus-within:ring-brand-600 max-sm:w-full" })}>
      <DocumentsIcon className="text-lg" aria-hidden />
      {label}
      <input type="file" accept={SHEET_ACCEPT} className="sr-only" onChange={onFile} />
    </label>
  );
}
