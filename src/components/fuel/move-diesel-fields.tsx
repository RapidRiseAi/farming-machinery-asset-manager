"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { num } from "@/lib/num";
import { typedNumber } from "@/lib/typed-number";

/** A tank as the move dialog sees it: what the count says is in it, or null when there is nothing to count from. */
export type MoveTank = { id: string; name: string; balance: number | null };

/**
 * From, To and Litres for "Move diesel", with the count in view (18 Dec 2026, the founder: three
 * phones moved diesel out of a bowser that held less, "now we are in a minus which shouldnt be
 * possible").
 *
 * A move that takes the source below zero by the count is asked about, not refused: the count is wrong
 * as often as the person (a delivery nobody recorded), and the diesel has already moved. Ticking the
 * box saves it; the database flags it for the owner either way (20261218130000), including when the
 * count changed after this screen was drawn, or the move was made offline.
 */
export function MoveDieselFields({
  tanks,
  labels,
}: {
  tanks: MoveTank[];
  labels: { from: string; to: string; litres: string; short: string; shortAlready: string; confirm: string; unit: string };
}) {
  const [from, setFrom] = useState(tanks[0]?.id ?? "");
  const [litres, setLitres] = useState("");
  const tank = tanks.find((tk) => tk.id === from);
  const n = typedNumber(litres) ?? 0;
  const short = !!tank && tank.balance != null && n > 0 && n > tank.balance;
  const l = (v: number) => `${num(v, 1)}\u00a0${labels.unit}`;

  return (
    <>
      <Field label={labels.from} htmlFor="mv_from" required>
        <Select id="mv_from" name="from_tank_id" required value={from} onChange={(e) => setFrom(e.target.value)}>
          {tanks.map((tk) => <option key={tk.id} value={tk.id}>{tk.name}</option>)}
        </Select>
      </Field>
      <Field label={labels.to} htmlFor="mv_to" required>
        <Select id="mv_to" name="to_tank_id" required defaultValue={tanks[1]?.id}>
          {tanks.map((tk) => <option key={tk.id} value={tk.id}>{tk.name}</option>)}
        </Select>
      </Field>
      <Field label={labels.litres} htmlFor="mv_litres" required>
        <Input
          id="mv_litres"
          name="litres"
          type="number"
          inputMode="decimal"
          step="0.1"
          min={0.1}
          required
          value={litres}
          onChange={(e) => setLitres(e.target.value)}
        />
      </Field>
      {short && tank ? (
        <div role="alert" className="flex flex-col gap-1 rounded-xl border border-status-overdue/40 bg-status-overdue/5 p-3 sm:col-span-2">
          <p className="text-sm font-medium text-status-overdue">
            {((tank.balance ?? 0) <= 0 ? labels.shortAlready : labels.short)
              .split("{tank}").join(tank.name).replace("{balance}", () => l(tank.balance ?? 0)).replace("{litres}", () => l(n))}
          </p>
          <Checkbox name="short_ok" value="1" required label={labels.confirm} />
        </div>
      ) : null}
    </>
  );
}
