"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { currentFarmId, requireProfile } from "@/lib/auth";
import { safePath } from "@/lib/safe-path";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { alertIdeasInbox } from "@/lib/support/emails";
import {
  IDEA_KINDS, IDEA_SCREENSHOT_BUCKET, IDEA_SCREENSHOT_MAX_BYTES, ideaScreenshotPath, screenshotType,
  type IdeaKind, type ScreenshotType,
} from "@/lib/ideas";

/**
 * Someone tells Rapid Rise what is not working, what could be better, or what they wish
 * FLEETWISE did (20261209200000).
 *
 * `public.send_feedback` decides who is sending from `auth.uid()` and which business it is
 * about: the farm posted here is only a hint, kept when they can reach it. The page they were
 * on is checked as a relative path; the app version is the build's own. The email to Rapid
 * Rise goes after the idea exists and may fail without undoing it; the in-app alert to every
 * real admin is written by the database in the same transaction.
 */

function bounce(code: string): never {
  redirect(`/ideas?error=${encodeURIComponent(code)}`);
}

/** No file (an empty field posts a 0-byte entry), a picture, or "bad" (too big or not a picture). */
async function readScreenshot(
  entry: FormDataEntryValue | null,
): Promise<null | "bad" | { bytes: Uint8Array; type: ScreenshotType }> {
  if (!entry || typeof entry === "string" || entry.size === 0) return null;
  if (entry.size > IDEA_SCREENSHOT_MAX_BYTES) return "bad";
  const bytes = new Uint8Array(await entry.arrayBuffer());
  const type = screenshotType(bytes.subarray(0, 16));
  return type ? { bytes, type } : "bad";
}

async function removeScreenshot(path: string): Promise<void> {
  const { error } = await createServiceClient().storage.from(IDEA_SCREENSHOT_BUCKET).remove([path]);
  if (error) captureError(error, { where: "ideas:send:screenshot-remove" });
}

export async function sendIdea(formData: FormData): Promise<void> {
  return runOnce(
    formData,
    "ideas:send",
    async () => {
      const profile = await requireProfile();

      const rawKind = String(formData.get("kind") ?? "");
      const kind: IdeaKind | null = (IDEA_KINDS as readonly string[]).includes(rawKind) ? (rawKind as IdeaKind) : null;
      if (!kind) bounce("idea-failed");
      const title = String(formData.get("title") ?? "").trim();
      const body = String(formData.get("body") ?? "").trim();
      if (!title) bounce("idea-need-title");

      const path = safePath(String(formData.get("path") ?? ""), "/ideas");
      const version = [process.env.NEXT_PUBLIC_BUILD_DATE, process.env.NEXT_PUBLIC_BUILD_COMMIT].filter(Boolean).join(" ");
      const farm = profile.role === "workshop" ? null : await currentFarmId(profile);

      // A screenshot, if they added one (20261210090000): checked by what it IS, stored before
      // the idea in their own folder, and handed to send_feedback, which files both together
      // or neither. Nothing exists yet, so a refusal here can still say so.
      const shot = await readScreenshot(formData.get("screenshot"));
      if (shot === "bad") bounce("idea-bad-screenshot");
      let shotPath: string | null = null;
      if (shot) {
        shotPath = ideaScreenshotPath(profile.id, randomUUID(), shot.type.ext);
        const { error: upError } = await createServiceClient()
          .storage.from(IDEA_SCREENSHOT_BUCKET)
          .upload(shotPath, shot.bytes, { contentType: shot.type.mime, upsert: false });
        if (upError) {
          captureError(upError, { where: "ideas:send:screenshot" });
          bounce("idea-failed");
        }
      }

      const supabase = await createClient();
      const { data, error } = await supabase.rpc("send_feedback", {
        p_kind: kind,
        p_title: title.slice(0, 160),
        p_body: body.slice(0, 4000),
        p_path: path,
        p_version: version || null,
        p_farm: farm,
        p_screenshot: shotPath,
      });
      if (error) {
        if (shotPath) await removeScreenshot(shotPath);
        if (error.code === "54000") bounce("idea-too-many");
        bounce(errorCode(error, "ideas:send", "idea-failed"));
      }

      // The idea exists from here on: nothing below may redirect to an error, or a retry
      // would send it twice.
      const outcome = await alertIdeasInbox({
        id: String(data ?? ""),
        kind: kind as IdeaKind,
        title: title.slice(0, 160),
        who: profile.name || "Someone",
        isTest: profile.is_test,
      });
      if (!outcome.sent && !["test-idea", "no-alert-address", "email-not-configured"].includes(outcome.reason)) {
        captureError(new Error(`idea alert email not sent: ${outcome.reason}`), { where: "ideas:send:alert-email" });
      }

      revalidatePath("/ideas");
      revalidatePath("/admin/ideas");
      return "/ideas?sent=1";
    },
    { whileRunning: "/ideas?error=still-saving" },
  );
}
