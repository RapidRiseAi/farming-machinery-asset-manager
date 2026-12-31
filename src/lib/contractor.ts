/** Trades that seldom look a part up; every other contractor has the parts list one tap from their first page. */
const WITHOUT_PARTS = new Set(["panel_beater", "towing", "other"]);

/** Whether this kind of contractor (`workshops.kind`) works from part numbers. */
export const usesParts = (kind: string | null | undefined): boolean => kind != null && !WITHOUT_PARTS.has(kind);
