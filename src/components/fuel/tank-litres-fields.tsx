"use client";

import { useState } from "react";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { num } from "@/lib/num";
import { typedNumber } from "@/lib/typed-number";

/** A tank to choose, and how much goes in it when that is known. */
export type TankChoice = { id: string; name: string; capacity: number | null };

/**
 * Which tank, and how many litres, for a delivery and for a measurement. More than the chosen tank holds is said under
 * the box while it is typed: 25 000 for 2 500 is one nought. It is said and not refused, because the size on file is as
 * often the wrong one, and the litres are in the tank either way.
 *
 * One tank needs no choosing: it is named, and sent along.
 */
export function TankLitresFields({ prefix, tanks, defaultTankId, labels }: {
  prefix: string;
  tanks: TankChoice[];
  defaultTankId: string;
  labels: { tank: string; choose: string; litres: string; over: string; unit: string };
}) {
  const [tankId, setTankId] = useState(tanks.some((k) => k.id === defaultTankId) ? defaultTankId : tanks.length === 1 ? tanks[0].id : "");
  const [litres, setLitres] = useState("");
  const holds = tanks.find((k) => k.id === tankId)?.capacity ?? null;
  const typed = typedNumber(litres);
  const over = holds != null && holds > 0 && typed != null && typed > holds;
  return (
    <>
      {tanks.length === 1 ? (
        <div className="sm:col-span-2">
          <input type="hidden" name="tank_id" value={tanks[0].id} />
          <FactList><Fact label={labels.tank} value={tanks[0].name} /></FactList>
        </div>
      ) : (
        <Field label={labels.tank} htmlFor={`${prefix}_tank`} required>
          <Select id={`${prefix}_tank`} name="tank_id" required value={tankId} onChange={(e) => setTankId(e.target.value)}>
            <option value="" disabled>{labels.choose}</option>
            {tanks.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </Select>
        </Field>
      )}
      <Field
        label={labels.litres}
        htmlFor={`${prefix}_litres`}
        required
        hint={over ? <span className="font-medium text-status-due">{labels.over.replace("{cap}", `${num(holds, 0)}\u00a0${labels.unit}`)}</span> : undefined}
      >
        <Input id={`${prefix}_litres`} name="litres" type="number" inputMode="decimal" step="0.1" min={0} required value={litres} onChange={(e) => setLitres(e.target.value)} />
      </Field>
    </>
  );
}
