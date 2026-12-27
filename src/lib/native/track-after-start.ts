// "Record my route" ticked when a drive starts (27 Dec 2026, open request 45: "start tracking" as
// easy as starting the drive). The start form saves the drive and the screen reloads with the new
// drive's card; the route recorder on that card then starts recording by itself, once. Kept for a
// few minutes only, in this tab only, so an old tick never starts a recording on a later drive.

const KEY = "fleetwise:track-after-start";
/** Long enough for a slow phone to save the drive and show its card; short enough to mean "this one". */
export const TRACK_AFTER_START_MS = 3 * 60 * 1000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const store = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

export function markTrackAfterStart(now = Date.now(), where: Store | null = store()): void {
  try {
    where?.setItem(KEY, String(now));
  } catch {
    /* storage refused: the person taps Record my route themselves */
  }
}

/** True once, when a drive was just started with Record my route ticked; the mark is gone after. */
export function takeTrackAfterStart(now = Date.now(), where: Store | null = store()): boolean {
  try {
    const at = Number(where?.getItem(KEY) ?? "");
    where?.removeItem(KEY);
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < TRACK_AFTER_START_MS;
  } catch {
    return false;
  }
}
