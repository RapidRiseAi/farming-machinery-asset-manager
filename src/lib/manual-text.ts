import "server-only";

// A manual's own text, read on our server (17 Dec 2026, the founder: "you can build the rest").
//
// Most machine manuals are PDFs a manufacturer made from text, so their words are in the file: read
// here, free, in a second, with no AI and no spending hold. A scanned manual (pictures of pages) has
// no text to read; mostlyText says so, and only then does the AI reader read the pictures
// (manual-reader.ts), inside the owner's spending limit.

import { extractText, getDocumentProxy } from "unpdf";
import { MANUAL_MAX_PAGES, type ManualReadOutput } from "@/lib/manuals";

/** A page with fewer letters than this is a picture, a blank or a cover, not readable text. */
export const TEXT_PAGE_MIN_CHARS = 40;

/** The PDF's text, page by page (at most MANUAL_MAX_PAGES), or null when the file cannot be opened. */
export async function readPdfText(bytes: Uint8Array): Promise<{ total: number; pages: { page: number; text: string }[] } | null> {
  try {
    // A copy: pdf.js may take the buffer over, and the caller still holds it.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const pages = (Array.isArray(text) ? text : [text])
      .slice(0, MANUAL_MAX_PAGES)
      .map((t, i) => ({ page: i + 1, text: typeof t === "string" ? t : "" }));
    return { total: totalPages, pages };
  } catch {
    return null;
  }
}

/**
 * Is this a text PDF? At least half of its pages carry real text. A scanned manual with a typed
 * cover page is not: its other pages would be indexed as empty and every question would miss.
 */
export function mostlyText(read: { total: number; pages: { text: string }[] }): boolean {
  if (!read.total || !read.pages.length) return false;
  const withText = read.pages.filter((p) => p.text.replace(/\s+/g, "").length >= TEXT_PAGE_MIN_CHARS).length;
  return withText >= Math.max(1, Math.ceil(Math.min(read.total, read.pages.length) / 2));
}

/** The text read here, in the shape the index takes (no units: nothing was paid for). */
export function asReadOutput(read: { pages: { page: number; text: string }[] }): ManualReadOutput {
  return { pages: read.pages, units: {}, costUsd: 0 };
}
