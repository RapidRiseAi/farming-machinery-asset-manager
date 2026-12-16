/**
 * Choices on WhatsApp as buttons and lists, not numbers to type (founder, 12 December 2026).
 *
 * The conversation writes its replies as text with numbered choices ("1. Report a new problem
 * ..."), and reads a typed "1" back. This turns such a reply into WhatsApp's interactive
 * messages at the moment it is sent: up to three short choices become reply buttons, up to ten
 * become a list, and "Reply CONFIRM X or REJECT X" becomes two buttons. Each button's id is
 * exactly what the person would have typed, so a tap arrives as the same text (protocol.ts reads
 * button and list replies) and every flow keeps working unchanged. Anything else stays text.
 *
 * Limits from Meta's interactive messages: body 1024 characters, button title 20, at most 3
 * buttons; list button label 20, row title 24, row description 72, at most 10 rows.
 */

const OPTION = /^\s*(\d{1,3})[.)]\s+(.+?)\s*$/;
/** The last row of one page of a long pick: tapping it sends MORE, as typing it would. */
const MORE_ID = "MORE";
const MORE_LINE = /^\s*MORE[.)]\s+(.+?)\s*$/;
const CONFIRM = /Reply CONFIRM ([A-Z0-9]{4,12}) to save, or REJECT ([A-Z0-9]{4,12}) to discard\.?/;
/** "Reply 1, 2 or 3." (and the Afrikaans) says how to type a choice: with buttons it is not needed. */
const REPLY_NUMBERS = /^\s*(?:Reply|Antwoord) \d+(?:, ?\d+)*(?: (?:or|of) \d+)?\.\s*/i;

export type WhatsAppContent = Record<string, unknown>;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** Labels in the person's language for the two fixed buttons and the list's opening button. */
export type InteractiveLabels = { confirm: string; reject: string; choose: string };
const DEFAULT_LABELS: InteractiveLabels = { confirm: "Confirm", reject: "Discard", choose: "Choose" };

export function whatsappContent(reply: string, labels: InteractiveLabels = DEFAULT_LABELS): WhatsAppContent {
  const text = { type: "text", text: { body: reply, preview_url: false } };

  // A proposal to confirm: two buttons carrying the exact words the flow expects.
  const confirm = CONFIRM.exec(reply);
  if (confirm) {
    const body = reply.replace(CONFIRM, "").replace(/\n?Type NEW to start another request\.?/, "").trim();
    if (!body || body.length > 1024) return text;
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: {
          buttons: [
            { type: "reply", reply: { id: `CONFIRM ${confirm[1]}`, title: clip(labels.confirm, 20) } },
            { type: "reply", reply: { id: `REJECT ${confirm[2]}`, title: clip(labels.reject, 20) } },
          ],
        },
      },
    };
  }

  // Numbered choices: the lines "1. ...", in order. A page of a longer pick starts further on
  // ("10. ...") and ends with a "MORE. ..." line (conversation.ts), which becomes a row too.
  const lines = reply.split("\n");
  const options: { id: string; label: string }[] = [];
  const rest: string[] = [];
  const paged = lines.some((l) => MORE_LINE.test(l));
  let first = 1;
  for (const line of lines) {
    const m = OPTION.exec(line);
    const more = MORE_LINE.exec(line);
    if (m && options.length === 0 && paged) first = Number(m[1]);
    if (m && Number(m[1]) === first + options.length && !options.some((o) => o.id === MORE_ID)) options.push({ id: m[1], label: m[2] });
    else if (more && options.length > 0) options.push({ id: MORE_ID, label: more[1] });
    else {
      const kept = line.replace(REPLY_NUMBERS, "");
      if (kept.trim() || !REPLY_NUMBERS.test(line)) rest.push(kept);
    }
  }
  if (options.length < 2 || options.length > 10) return text;
  const body = rest.join("\n").trim() || clip(options.map((o) => `${o.id}. ${o.label}`).join("\n"), 1024);
  if (body.length > 1024) return text;

  if (options.length <= 3 && options.every((o) => o.label.length <= 20)) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: { buttons: options.map((o) => ({ type: "reply", reply: { id: o.id, title: o.label } })) },
      },
    };
  }
  return {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: body },
      action: {
        button: clip(labels.choose, 20),
        sections: [{
          title: clip(labels.choose, 24),
          rows: options.map((o) => ({
            id: o.id,
            title: clip(o.label, 24),
            ...(o.label.length > 24 ? { description: clip(o.label, 72) } : {}),
          })),
        }],
      },
    },
  };
}
