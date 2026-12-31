"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { captureTileClass } from "./capture-tile";
import { CameraIcon, CheckIcon, PaperclipIcon } from "./icons";

/**
 * One file that goes along with a form: photographed now, or picked from the phone (a till slip, a supplier's PDF).
 *
 * Two ways and one box. A file input without `capture` opens the phone's files, and in the FLEETWISE app it cannot open
 * the camera at all, so the camera has a tile of its own and what it takes is put into the same box: the form sends one
 * file under one name. The tile that was used then says what it holds, in place of the browser's "No file chosen", which
 * speaks the phone's language and not the app's (29 Dec 2026, open request 48).
 */
export function PhotoOrFile({ name, id, takeLabel, chooseLabel, accept = "image/*,application/pdf", "aria-describedby": says }: {
  name: string;
  id: string;
  takeLabel: string;
  chooseLabel: string;
  accept?: string;
  /** Put there by `Field`: the hint under it is read out with it. */
  "aria-describedby"?: string;
}) {
  const box = useRef<HTMLInputElement>(null);
  const [held, setHeld] = useState<{ way: "camera" | "files"; name: string } | null>(null);

  const took = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !box.current) return;
    const chosen = new DataTransfer();
    chosen.items.add(file);
    box.current.files = chosen.files;
    setHeld({ way: "camera", name: takeLabel });
  };
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setHeld(file ? { way: "files", name: file.name } : null);
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <label className={captureTileClass(held?.way === "camera" ? "added" : "idle")}>
        {held?.way === "camera" ? <CheckIcon className="text-xl" aria-hidden /> : <CameraIcon className="text-xl" aria-hidden />}
        <span>{takeLabel}</span>
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={took} />
      </label>
      <label className={captureTileClass(held?.way === "files" ? "added" : "idle")}>
        {held?.way === "files" ? <CheckIcon className="text-xl" aria-hidden /> : <PaperclipIcon className="text-xl" aria-hidden />}
        <span className="line-clamp-2 max-w-full break-words">{held?.way === "files" ? held.name : chooseLabel}</span>
        <input ref={box} id={id} type="file" name={name} accept={accept} aria-describedby={says} className="sr-only" onChange={picked} />
      </label>
    </div>
  );
}
