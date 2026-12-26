"use client";

import { useRouter } from "next/navigation";
import { UploadField } from "@/components/upload/upload-field";
import type { Lang } from "@/lib/i18n";

/**
 * Add a photo to a problem already reported (26 Dec 2026): a report can be saved while its
 * photo is not (a dropped connection after the save), and until now nothing could add one
 * afterwards. The same direct upload as at capture (reduced unless the original is kept, judged
 * by the server); the page reloads to show it.
 */
export function AddFaultPhoto({ locale, faultId, farmId }: { locale: Lang; faultId: string; farmId: string }) {
  const router = useRouter();
  return (
    <UploadField
      locale={locale}
      accept="photo"
      capture
      uploadLabel="photo"
      attachmentKind="photo"
      finish="generic"
      scope={`fault-photo:${faultId}`}
      target={{ kind: "fault", id: faultId, farmId }}
      onDone={() => router.refresh()}
    />
  );
}
