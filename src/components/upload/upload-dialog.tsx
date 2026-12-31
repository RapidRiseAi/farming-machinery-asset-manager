"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition, type ComponentProps, type ReactNode } from "react";
import type { ButtonSize, ButtonVariant } from "@/components/ui/button";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { ReportPending } from "@/components/ui/pending-guard";
import type { DirectUploadState } from "./use-direct-upload";
import { UploadField } from "./upload-field";

/**
 * "Add a photo", "Add a manual": a button whose pop-up holds the upload box.
 *
 * The box stood open on the page, two buttons and a tick above everything that was there to look at (31 Dec 2026, open
 * request 48). The pop-up stays while the file is on its way, and until the page underneath shows it: closed the moment
 * the server had it, the new photo came a second later and people added it again.
 */
export function UploadDialog({
  trigger,
  triggerIcon,
  triggerVariant = "secondary",
  triggerSize = "sm",
  title,
  description,
  closeLabel,
  field,
}: {
  trigger: string;
  triggerIcon?: ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  title?: string;
  description?: string;
  closeLabel: string;
  field: Omit<ComponentProps<typeof UploadField>, "finish" | "onDone" | "onStateChange">;
}) {
  return (
    <DialogForm
      trigger={trigger}
      triggerIcon={triggerIcon}
      triggerVariant={triggerVariant}
      triggerSize={triggerSize}
      title={title ?? trigger}
      description={description}
      closeLabel={closeLabel}
      size="md"
    >
      <UploadThenClose {...field} />
    </DialogForm>
  );
}

const ON_ITS_WAY: readonly DirectUploadState["phase"][] = ["preparing", "starting", "sending", "checking"];

function UploadThenClose(field: Omit<ComponentProps<typeof UploadField>, "finish" | "onDone" | "onStateChange">) {
  const router = useRouter();
  const { close } = useDialogForm();
  const [phase, setPhase] = useState<DirectUploadState["phase"]>("idle");
  const [saved, setSaved] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = ON_ITS_WAY.includes(phase) || refreshing;
  const onStateChange = useCallback((state: DirectUploadState) => setPhase(state.phase), []);
  const onDone = useCallback(() => {
    setSaved(true);
    startRefresh(() => router.refresh());
  }, [router]);
  // After ReportPending has let go of the pop-up: a child's effect runs before this one.
  useEffect(() => {
    if (saved && !busy) close();
  }, [saved, busy, close]);
  return (
    <>
      <ReportPending pending={busy} />
      <UploadField {...field} finish="generic" onDone={onDone} onStateChange={onStateChange} />
    </>
  );
}
