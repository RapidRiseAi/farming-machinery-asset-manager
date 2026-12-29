"use client";

import { useState, type ReactNode } from "react";
import { Checkbox, type CheckboxProps } from "./checkbox";

/**
 * A tick, and what it asks for once it is ticked (29 Dec 2026, open request 48). A date that only matters when a box is
 * ticked stood under the empty box and read as one more thing to fill in. The fields stay in the form either way, so
 * their starting values are sent as before.
 */
export function TickReveals({ children, defaultChecked = false, onChange, ...tick }: CheckboxProps & { children: ReactNode }) {
  const [on, setOn] = useState(Boolean(defaultChecked));
  return (
    <>
      <Checkbox
        {...tick}
        defaultChecked={defaultChecked}
        onChange={(e) => {
          setOn(e.target.checked);
          onChange?.(e);
        }}
      />
      <div hidden={!on} className="pb-1 pl-8 pt-1">{children}</div>
    </>
  );
}
