/**
 * Ideas and problems (20261209200000): the vocabulary shared by the sender's page and Rapid
 * Rise's inbox. Kept free of server and client code so both, and the tests, can use it.
 */

export const IDEA_KINDS = ["problem", "improvement", "feature"] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];

export const IDEA_STATUSES = ["received", "looking", "planned", "built", "not_now"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

/** Still to be decided: what the admin inbox opens on, and what its tile counts. */
export function isOpenIdea(status: IdeaStatus): boolean {
  return status === "received" || status === "looking";
}

/** A badge tone per status: a person reads at a glance where theirs stands. */
export function ideaStatusTone(status: IdeaStatus): "neutral" | "info" | "brand" | "ok" | "warning" {
  switch (status) {
    case "received":
      return "neutral";
    case "looking":
      return "info";
    case "planned":
      return "brand";
    case "built":
      return "ok";
    case "not_now":
      return "warning";
  }
}

export type IdeaRow = {
  id: string;
  kind: IdeaKind;
  title: string;
  body: string;
  status: IdeaStatus;
  reply: string | null;
  created_at: string;
  decided_at: string | null;
  screenshot_path?: string | null;
};

/**
 * A screenshot with an idea (20261210090000). It travels through one server action, so its cap
 * (in the limits catalogue) keeps it under Vercel's 4.5 MB body with room for the form, like a
 * client's file; a phone photo is made smaller in the browser first.
 */
export { IDEA_SCREENSHOT_MAX_BYTES } from "@/lib/limits";
export const IDEA_SCREENSHOT_BUCKET = "feedback";

export type ScreenshotType = { ext: "jpg" | "png" | "webp"; mime: "image/jpeg" | "image/png" | "image/webp" };

/**
 * What the file IS, from its first bytes, never from the name or the type the browser sent:
 * the picture is shown to Rapid Rise, so anything that is not really a JPEG, PNG or WebP is
 * refused. Needs at least the first 12 bytes.
 */
export function screenshotType(head: Uint8Array): ScreenshotType | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (head.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  if (head.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { ext: "png", mime: "image/png" };
  // RIFF....WEBP
  if (head.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { ext: "webp", mime: "image/webp" };
  return null;
}

/** Where a sender's screenshot is kept. The database refuses any other folder for them. */
export function ideaScreenshotPath(userId: string, fileId: string, ext: ScreenshotType["ext"]): string {
  return `ideas/${userId}/${fileId}.${ext}`;
}
