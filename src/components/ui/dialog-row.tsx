import type { ReactNode } from "react";
import { cn } from "./cn";
import { DialogForm } from "./dialog-form";
import { ChevronRightIcon } from "./icons";
import { ROW_LINE, ROW_PRESS, RowBody, type RowParts } from "./link-row";

/**
 * A row of a `RowList` that opens a pop-up instead of a page: all there is to know about something too small for a page of
 * its own (a fill on a fuel card), and what can be changed on it. The same columns, size and chevron as `LinkRow`.
 *
 * `footer` stands under the row and is not part of what is tapped: the one or two buttons that settle it from the list.
 */
export function DialogRow({
  id,
  dialogTitle,
  description,
  closeLabel,
  size = "md",
  footer,
  children,
  ...parts
}: RowParts & {
  id?: string;
  dialogTitle: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  size?: "md" | "lg";
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li id={id}>
      <DialogForm
        triggerLook="bare"
        triggerClassName={cn(ROW_LINE, ROW_PRESS, "w-full text-left")}
        trigger={<><RowBody {...parts} /><ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" /></>}
        title={dialogTitle}
        description={description}
        closeLabel={closeLabel}
        size={size}
      >
        {children}
      </DialogForm>
      {footer ? <div className="flex flex-wrap gap-2 px-4 pb-3.5 sm:px-5">{footer}</div> : null}
    </li>
  );
}
