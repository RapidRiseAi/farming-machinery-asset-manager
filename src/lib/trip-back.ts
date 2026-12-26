/**
 * Where a trip's start or finish, pressed on the driving card, goes back to (26 Dec 2026): the map,
 * the driver's home or Driver activity; never anywhere else a form could name. Otherwise the trip.
 */
const BACK = new Set(["/map", "/driver", "/driver/activity"]);

export function tripBack(formData: FormData, id: string): string {
  const back = String(formData.get("back") ?? "");
  return BACK.has(back) ? back : `/trips/${id}`;
}
