import "server-only";
import { headers } from "next/headers";
import { isDrawnTime, SEEN_HEADER } from "@/lib/offline/seen";

/**
 * Does this save say when its screen was drawn? Then the database sorts out a clash with someone
 * else's newer change itself, field by field (20261217090000: theirs stays, a real clash waits for
 * a decision), and an action that used to refuse the whole save as "changed meanwhile" lets it
 * through. A save without it (an old page, an old phone's kept save) keeps the old refusal.
 */
export async function editIsReviewed(): Promise<boolean> {
  try {
    return isDrawnTime((await headers()).get(SEEN_HEADER));
  } catch {
    return false;
  }
}
