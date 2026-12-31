/** Programs that fetch a link to draw its preview or to check it, by the name they give themselves. */
const ROBOT = /bot\b|crawler|spider|facebookexternalhit|facebookcatalog|meta-external|^whatsapp\/|skypeuripreview|bingpreview|embedly|headlesschrome|^(?:curl|wget|python|java|go-http-client|okhttp|node)\b/i;

/**
 * Whether a page was fetched by somebody's browser, and not by a chat or mail program that only wants a picture of the
 * link. WhatsApp fetches a link the moment it is pasted, so "They opened it" stood on a quote its customer had never
 * seen (31 Dec 2026, open request 48). Cubot is a make of phone.
 */
export function openedInBrowser(agent: string | null | undefined): boolean {
  return !!agent && !ROBOT.test(agent.replace(/cubot/gi, ""));
}
