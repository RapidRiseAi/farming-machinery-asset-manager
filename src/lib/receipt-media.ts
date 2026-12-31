import type { SupabaseClient } from "@supabase/supabase-js";
import { captureError } from "@/lib/observability";
import { soft } from "@/lib/supabase/must";
import { maxBytesForMime, mediaClassOf } from "@/lib/limits";
import { commitUpload, storeHeldBytes } from "@/lib/upload/server";

/**
 * The supplier's own tax invoice, attached to an expense (G6, bucket from migration 0430).
 *
 * `partner-receipts` and its policies were created with the expenses table; the column
 * `partner_expenses.receipt_path` has been on the row since then. Only the way to put a
 * file there was missing, which meant the one document SARS actually asks a vendor to
 * hold could not be held.
 *
 * Reading goes through the CALLER'S RLS client: the 0430 policies scope this bucket to
 * `app.user_workshop_id()` by the first path segment. Writing goes through the upload pipeline
 * (below), which reserves the path in the caller's session first.
 */

const SIGNED_TTL = 60 * 60;

/** What a supplier hands over: a phone photo, a scan, or a PDF off their system. */
const ALLOWED = /^(image\/(png|jpe?g|webp|heic|heif)|application\/pdf)$/i;

/**
 * A stored receipt: `path` goes on the expense (receipt_path), then `commit` finishes the upload,
 * so the nightly sweep leaves the file.
 */
export type ReceiptUpload =
  | { path: string; commit: () => Promise<boolean> }
  | { error: "too_big" | "wrong_type" | "no_file" | "failed" };

/**
 * Store a receipt and return its object path. Never throws, the caller shows the reason.
 *
 * Since 11 December 2026 through the upload pipeline (lib/upload/server.ts, storeHeldBytes): the
 * path is reserved in the person's session, so the 0430 policies still decide whose folder it is,
 * and the bytes are judged like any upload. A direct write is refused once reserved paths are
 * enforced. The path is the pipeline's, under the workshop's folder.
 */
export async function uploadReceipt(
  supabase: SupabaseClient,
  file: unknown,
  workshopId: string,
  expenseId: string,
  userId: string,
): Promise<ReceiptUpload> {
  if (!(file instanceof File) || file.size === 0) return { error: "no_file" };
  if (!ALLOWED.test(file.type)) return { error: "wrong_type" };
  if (file.size > maxBytesForMime(file.type)) return { error: "too_big" };
  const mediaClass = mediaClassOf(file.type);
  if (mediaClass !== "photo" && mediaClass !== "pdf") return { error: "wrong_type" };

  const stored = await storeHeldBytes(supabase, {
    target: { kind: "partner_expense", id: expenseId, farmId: null, workshopId },
    label: "receipt", mediaClass, mime: file.type.split(";")[0].trim().toLowerCase(),
    data: new Uint8Array(await file.arrayBuffer()), userId,
  }, { commit: false });
  if (stored.state === "refused") {
    // The caller tells the person; this tells us, as nobody reads a failed upload otherwise.
    if (stored.code === "upload-too-large" || stored.code === "upload-too-large-for-storage") return { error: "too_big" };
    if (stored.code === "upload-wrong-type") return { error: "wrong_type" };
    captureError(new Error(`receipt refused: ${stored.code}`), { where: "receipts:upload" });
    return { error: "failed" };
  }
  return {
    path: stored.intent.object_path,
    commit: async () => {
      const committed = await commitUpload(supabase, stored.svc, stored.intent, { recordId: expenseId });
      if (committed.state === "refused") captureError(new Error(`receipt commit refused: ${committed.code}`), { where: "receipts:commit" });
      return committed.state === "finalised";
    },
  };
}

/**
 * The photo or PDF of their invoice that came along with a purchase just saved: stored, put on it, and the upload
 * finished, or the nightly sweep would take the file back.
 *
 * Null when it stuck or none was sent, else the code to say. The purchase stands either way: losing a captured invoice
 * because a photo did not stick would be the worse outcome, and the row says it has no invoice until one is attached.
 */
export async function keepPostedReceipt(
  supabase: SupabaseClient,
  file: unknown,
  { expenseId, workshopId, userId }: { expenseId: string; workshopId: string; userId: string },
): Promise<string | null> {
  if (!(file instanceof File) || file.size === 0) return null;
  const up = await uploadReceipt(supabase, file, workshopId, expenseId, userId);
  if ("error" in up) return `receipt-${up.error}`;
  const { error } = await supabase.from("partner_expenses").update({ receipt_path: up.path }).eq("id", expenseId);
  if (error) {
    captureError(error, { where: "receipts:link" });
    return "receipt-failed";
  }
  return (await up.commit()) ? null : "receipt-failed";
}

/** Signed URLs for a page-worth of receipts, keyed by path. One round trip, not N. */
export async function signedReceiptUrls(
  supabase: SupabaseClient,
  paths: readonly (string | null | undefined)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => !!p))];
  const out = new Map<string, string>();
  if (wanted.length === 0) return out;

  // Soft, like one missing object below: the links fail, the rows still say a receipt is
  // attached, and the page goes on.
  const data = soft(
    await supabase.storage.from("partner-receipts").createSignedUrls(wanted, SIGNED_TTL),
    "receipts:signed-urls",
  );
  for (const row of data ?? []) {
    // createSignedUrls reports per-object failures inline rather than throwing, so a single
    // missing object (deleted behind our back) must not take the whole page down.
    if (row.path && row.signedUrl && !row.error) out.set(row.path, row.signedUrl);
  }
  return out;
}

/**
 * Whether this expense is claiming VAT it cannot yet support with a document.
 *
 * The founder's call was to WARN, never block: capture happens in a yard on a phone and
 * the paper arrives later, so refusing the save would just push the record back into a
 * shoebox. But an input-VAT claim with no tax invoice behind it is the thing an auditor
 * disallows, so it has to be visible, on the row, and totalled on the VAT return.
 */
export function claimNeedsProof(e: {
  vat_cents: number;
  vat_claimable: boolean;
  receipt_path: string | null;
}): boolean {
  return e.vat_claimable && e.vat_cents > 0 && !e.receipt_path;
}
