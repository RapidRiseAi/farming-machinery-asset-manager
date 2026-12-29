"use client";

import { useSearchParams } from "next/navigation";
import { Select } from "@/components/ui/select";
import { showGroup, type ShowGroup } from "@/lib/calendar-groups";

/**
 * "Everything", or only the trips, the payments, the tasks (28 Dec 2026, open request 48). It stands beside the page's
 * title, where it takes nothing from the chosen day under the month. The choice is in the address: the board reads it
 * there, and a refresh, a Back or a tick keeps it.
 */
export function CalendarShow({ label, everything, groups }: { label: string; everything: string; groups: { key: ShowGroup; label: string }[] }) {
  const params = useSearchParams();
  const choose = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set("show", value);
    else next.delete("show");
    window.history.replaceState(null, "", `/calendar${next.size ? `?${next}` : ""}`);
  };
  const only = showGroup(params.get("show"));
  return (
    <Select aria-label={label} value={only ?? ""} onChange={(e) => choose(e.target.value)}
      className={only ? "w-auto border-brand-600 bg-brand-tint font-semibold text-brand-ink" : "w-auto"}>
      <option value="">{everything}</option>
      {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
    </Select>
  );
}
