"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/select";

/**
 * A long list of periods as the phone's own picker (28 Dec 2026, open request 48): a year of VAT periods as chips
 * filled the first screen before the amount it is about. `PeriodChips` hands over to this when there are more than five.
 */
export function PeriodSelect({ label, options, value }: { label: string; options: { href: string; label: string }[]; value: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="sm:max-w-sm">
      <Select
        aria-label={label}
        aria-busy={pending}
        value={value}
        onChange={(e) => {
          const href = e.target.value;
          start(() => router.push(href, { scroll: false }));
        }}
      >
        {options.map((o) => (
          <option key={o.href} value={o.href}>{o.label}</option>
        ))}
      </Select>
    </div>
  );
}
