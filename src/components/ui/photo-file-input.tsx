"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { compressImage } from "@/lib/image-compress";
import { FileInput } from "@/components/ui/file-input";

/**
 * A file field for a form that sends its file through one server action: the client page
 * (no account, so no direct upload) and, since 10 December 2026, a screenshot with an idea
 * (`accept` narrows it to pictures there). A phone photo is often 3 to 8 MB and the action
 * body must stay under Vercel's 4.5 MB limit. So a photo is made smaller here, the moment it is chosen, and put back in the field
 * as a JPEG: 2000 px on the long edge is plenty to read a licence disc or a slip. A PDF, or a
 * photo the browser cannot read, is sent as it is and the server says if it is too big.
 *
 * Making a photo smaller takes a few seconds on a slow phone, and pressing Send in that time
 * used to post the full-size photo: a long upload that Vercel then refused (seen on the live
 * check, 8 Dec 2026). So the form is held while a photo is being made ready, or while the
 * file is still over the limit, and the field says why.
 */
type Hold = "none" | "preparing" | "too-big";

export function PhotoFileInput({
  id,
  name,
  maxBytes,
  tooBigLabel,
  preparingLabel,
  chooseLabel,
  accept = "image/jpeg,image/png,image/webp,application/pdf",
}: {
  id: string;
  name: string;
  maxBytes: number;
  tooBigLabel: string;
  preparingLabel: string;
  chooseLabel: string;
  accept?: string;
}) {
  const [hold, setHold] = useState<Hold>("none");
  // The submit listener reads these at the moment of sending, without subscribing again.
  const holdRef = useRef<Hold>("none");
  const choice = useRef(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const setBoth = (next: Hold) => {
    holdRef.current = next;
    setHold(next);
  };

  useEffect(() => {
    const form = wrapRef.current?.closest("form");
    if (!form) return;
    // A capture listener on the form runs before React handles the submit, and React does
    // not start a form action for a submit that was prevented: nothing is sent, no button
    // spins, and the person can press Send again once the photo is ready.
    const onSubmit = (event: SubmitEvent) => {
      if (holdRef.current === "none") return;
      event.preventDefault();
      wrapRef.current?.querySelector("input")?.focus();
    };
    form.addEventListener("submit", onSubmit, true);
    return () => form.removeEventListener("submit", onSubmit, true);
  }, []);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // A second choice while the first is still being made smaller wins: the first one's
    // result must not replace it when it finishes.
    const mine = ++choice.current;
    setBoth("none");
    if (!file) return;
    if (file.type.startsWith("image/") && file.size > maxBytes / 2 && typeof DataTransfer !== "undefined") {
      setBoth("preparing");
      try {
        const blob = await compressImage(file, 2000, 0.82);
        if (mine !== choice.current) return;
        if (blob.size < file.size) {
          const smaller = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
          const dt = new DataTransfer();
          dt.items.add(smaller);
          input.files = dt.files;
        }
      } catch {
        // Kept as chosen; the size check below and the server decide.
      }
      if (mine !== choice.current) return;
    }
    setBoth((input.files?.[0]?.size ?? 0) > maxBytes ? "too-big" : "none");
  }

  return (
    <div ref={wrapRef} data-file-hold={hold}>
      <FileInput
        id={id}
        name={name}
        chooseLabel={chooseLabel}
        accept={accept}
        onChange={onChange}
        data-needs-js=""
      />
      {hold === "preparing" ? (
        <p className="mt-1 text-sm text-sand-600" role="status">{preparingLabel}</p>
      ) : null}
      {hold === "too-big" ? <p className="mt-1 text-sm text-status-overdue" role="alert">{tooBigLabel}</p> : null}
    </div>
  );
}
