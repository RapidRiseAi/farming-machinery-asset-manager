import "server-only";

import { headers } from "next/headers";
import { listWithResult } from "@/components/ui/result-params";

/**
 * Where a save on a list goes back to: the list as it was being worked through. Marking one unpaid purchase as paid used
 * to put a person back among all of them, to set the filter again for the next (30 Dec 2026, open request 48).
 *
 *   const back = await backToList("/expenses");
 *   redirect(back("?saved=1"));
 *
 * The page says where it is in the request's own Referer; a save kept offline is sent from some other page, and then the
 * whole list shows. The tab a page is on comes back too. `without` names what must not: a word in the address that opens
 * a pop-up.
 */
export async function backToList(path: string, { without }: { without?: readonly string[] } = {}): Promise<(result: string) => string> {
  const from = (await headers()).get("referer");
  return (result) => listWithResult(from, path, result, without);
}
