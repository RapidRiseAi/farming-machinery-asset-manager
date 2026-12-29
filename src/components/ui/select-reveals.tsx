"use client";

import { useRef, useState, type ReactNode } from "react";
import { SelectField, type SelectFieldProps } from "./field";
import { useFieldsRestored } from "./fields-restored";

/**
 * A list, and what only some of its answers ask for (29 Dec 2026, open request 48): the unit of a number, the answers
 * of a choice, the name of somebody who is not on the list. A key may name several answers, with spaces. Asking for all of them at once read as more to fill in.
 * The fields stay in the form either way, as in `TickReveals`.
 */
export function SelectReveals({ panels, onChange, ...select }: SelectFieldProps & { panels: Record<string, ReactNode> }) {
  const box = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(String(select.defaultValue ?? ""));
  useFieldsRestored(box, () => setValue(box.current?.querySelector("select")?.value ?? ""));
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      <SelectField
        {...select}
        onChange={(e) => {
          setValue(e.target.value);
          onChange?.(e);
        }}
      />
      {Object.entries(panels).map(([answer, panel]) => (
        <div key={answer} hidden={!answer.split(" ").includes(value)}>{panel}</div>
      ))}
    </div>
  );
}
