"use client";

import { useState, type ChangeEvent } from "react";
import { compressImage } from "@/lib/image-compress";
import { Input } from "@/components/ui/input";

/**
 * The client page's file field. A phone photo is often 3 to 8 MB and the page sends its file
 * through one server action (no account, so no direct upload), under Vercel's 4.5 MB body
 * limit. So a photo is made smaller here, the moment it is chosen, and put back in the field
 * as a JPEG: 2000 px on the long edge is plenty to read a licence disc or a slip. A PDF, or a
 * photo the browser cannot read, is sent as it is and the server says if it is too big.
 */
export function ClientFileInput({ id, name, maxBytes, tooBigLabel }: { id: string; name: string; maxBytes: number; tooBigLabel: string }) {
  const [tooBig, setTooBig] = useState(false);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    setTooBig(false);
    if (!file) return;
    if (file.type.startsWith("image/") && file.size > maxBytes / 2 && typeof DataTransfer !== "undefined") {
      try {
        const blob = await compressImage(file, 2000, 0.82);
        if (blob.size < file.size) {
          const smaller = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
          const dt = new DataTransfer();
          dt.items.add(smaller);
          input.files = dt.files;
        }
      } catch {
        // Kept as chosen; the size check below and the server decide.
      }
    }
    setTooBig((input.files?.[0]?.size ?? 0) > maxBytes);
  }

  return (
    <>
      <Input
        id={id}
        name={name}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={onChange}
        data-needs-js=""
      />
      {tooBig ? <p className="mt-1 text-sm text-status-overdue" role="alert">{tooBigLabel}</p> : null}
    </>
  );
}
