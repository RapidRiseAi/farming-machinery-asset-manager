"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * The few words the shared parts say by themselves, already translated by the server. A shared part that is on every
 * page must not import the dictionaries (they would travel with every page), and asking every one of the two hundred
 * forms to pass these in would be the same two lines two hundred times.
 */
export type UiWords = {
  /** On a form opened again after it was closed by accident: what was filled in is still in it. */
  kept: string;
  /** Beside it: empty the form. */
  startOver: string;
};

const Words = createContext<UiWords>({ kept: "", startOver: "" });

export function UiWordsProvider({ words, children }: { words: UiWords; children: ReactNode }) {
  return <Words.Provider value={words}>{children}</Words.Provider>;
}

export const useUiWords = (): UiWords => useContext(Words);
