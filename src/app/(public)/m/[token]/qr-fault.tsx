"use client";

import { FaultCapture } from "@/components/fault-capture";
import { useDialogForm } from "@/components/ui/dialog-form";
import type { Lang } from "@/lib/i18n";

/** The fault form in the sticker page's pop-up. Client, so that it can be handed the pop-up's own close. */
export function QrFaultForm({ token, vehicle, redirectTo, locale }: { token: string; vehicle: { id: string; name: string }; redirectTo: string; locale: Lang }) {
  const { close } = useDialogForm();
  return <FaultCapture endpoint="/api/public/fault" variant="public" token={token} machines={[vehicle]} redirectTo={redirectTo} locale={locale} onDone={close} />;
}
