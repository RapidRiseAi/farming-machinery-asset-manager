"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

/**
 * Whose statement it is. The one control that stands on the page: changing it goes there at once, because that is the
 * common move. The dates are in the heading of the list they are about (`ChangeDates`).
 */
export function StatementCustomer({ parties, selected, label }: { parties: { key: string; label: string }[]; selected: string; label: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  return (
    <Field label={label} htmlFor="party">
      <Select
        id="party"
        name="party"
        key={selected}
        defaultValue={selected}
        aria-busy={pending}
        data-needs-js=""
        onChange={(e) => {
          const q = new URLSearchParams(params.toString());
          q.set("party", e.target.value);
          start(() => router.push(`/statements?${q}`, { scroll: false }));
        }}
      >
        {parties.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </Select>
    </Field>
  );
}
