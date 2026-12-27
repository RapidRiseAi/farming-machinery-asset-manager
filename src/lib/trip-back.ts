/**
 * Where a trip's start or finish goes back to (26 Dec 2026): the map, the driver's home, Driver
 * activity, or (27 Dec 2026) the trip's own panel of the map; never anywhere else a form could name.
 * Otherwise the trip's page.
 */
const BACK = new Set(["/map", "/driver", "/driver/activity"]);

export function tripBack(formData: FormData, id: string): string {
  const back = String(formData.get("back") ?? "");
  if (BACK.has(back)) return back;
  // The trip's panel of the map, and only this trip's: a form cannot send a trip's finish elsewhere.
  if (back === `/map/trips/${id}`) return back;
  return `/trips/${id}`;
}
