import type { AssistantTurnResponse, AssistantClarification } from "@/lib/assistant/types";
import { clarificationFromSpeech } from "@/lib/assistant/spoken-clarification";
import { t, type Lang } from "@/lib/i18n";

export function confirmationAction(input: string, pending: AssistantTurnResponse | null) {
  if (pending?.kind !== "confirm") return null;
  if (Date.parse(pending.proposal.expiresAt) <= Date.now()) return null;
  const code = pending.proposal.proposalId.slice(0, 8).toUpperCase();
  if (input.trim().toUpperCase() === `CONFIRM ${code}`) return "confirm" as const;
  if (input.trim().toUpperCase() === `REJECT ${code}`) return "reject" as const;
  return null;
}

export function clarificationAnswer(input: string, pending: AssistantTurnResponse): AssistantClarification | null {
  if (pending.kind !== "clarify" || !pending.fields[0]) return null;
  const field = pending.fields[0];
  if (field.type === "select") {
    const index = /^\d+$/.test(input.trim()) ? Number(input.trim()) - 1 : -1;
    const option = field.options[index] ?? field.options.find(o => o.label.toLowerCase() === input.trim().toLowerCase());
    if (option) return { interactionId: pending.conversationId, [field.name]: option.value };
  }
  return clarificationFromSpeech(pending.conversationId, field, input);
}

/**
 * A WhatsApp list holds at most ten rows, so a longer pick (thirteen vehicles, 16 Dec 2026) goes
 * out a page at a time: nine choices and a "MORE" row that shows the next nine, wrapping back to
 * the start after the last page. The numbers stay the list's own (10, 11, ...), so a typed number
 * or name still answers from any page.
 */
export const LIST_PAGE = 9;
export const MAX_LIST_ROWS = 10;
/** What a "More" row sends back, and what a person may type for it in either language. */
export const MORE_REPLY = "MORE";
const MORE_INPUT = /^\s*(?:more|meer)\s*\.?\s*$/i;

export function isMoreRequest(input: string): boolean {
  return MORE_INPUT.test(input);
}

/** The page after `page` of a pick with `count` choices, back to the first after the last. */
export function nextListPage(page: number | undefined, count: number): number {
  const pages = Math.max(1, Math.ceil(count / LIST_PAGE));
  return ((page ?? 0) + 1) % pages;
}

/** Same words, ignoring case, spaces and the closing mark: "Which machine?" twice is one line. */
const sameWords = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().replace(/[?.:!\s]+$/u, "").toLowerCase() === b.trim().replace(/[?.:!\s]+$/u, "").toLowerCase();

export function renderWhatsAppResponse(
  response: AssistantTurnResponse,
  origin: string,
  options: { lang?: Lang; page?: number } = {},
): string {
  const lang = options.lang ?? "en";
  switch (response.kind) {
    case "confirm": {
      const { proposal } = response;
      // The machine is usually one of the facts ("Machine: Hilux GD-6"): said once, not twice.
      const named = !!proposal.machineName && proposal.facts.some((f) => f.value === proposal.machineName);
      return [proposal.title, named ? null : proposal.machineName,
        ...proposal.facts.map(f => `${f.label}: ${f.value}`),
        `Reply CONFIRM ${proposal.proposalId.slice(0, 8).toUpperCase()} to save, or REJECT ${proposal.proposalId.slice(0, 8).toUpperCase()} to discard.`,
      ].filter(Boolean).join("\n");
    }
    case "clarify": {
      const field = response.fields[0];
      // The question is often the field's own label; it was sent twice ("What is the problem?").
      const label = sameWords(response.question, field?.label) ? null : field?.label;
      const choices = field?.type === "select" ? field.options : [];
      let shown = choices.map((o, i) => `${i + 1}. ${o.label}`);
      let more: string | null = null;
      if (choices.length > MAX_LIST_ROWS) {
        const pages = Math.ceil(choices.length / LIST_PAGE);
        const page = Math.min(Math.max(options.page ?? 0, 0), pages - 1);
        const from = page * LIST_PAGE;
        shown = shown.slice(from, from + LIST_PAGE);
        const next = (page + 1) % pages;
        const nextFrom = next * LIST_PAGE + 1;
        const nextTo = Math.min(choices.length, nextFrom + LIST_PAGE - 1);
        more = `${MORE_REPLY}. ${t(next === 0 ? "whatsapp.listFromTop" : "whatsapp.listMore", lang)
          .replace("{from}", String(nextFrom)).replace("{to}", String(nextTo))}`;
      }
      return [response.question, label,
        ...shown,
        more,
        choices.length ? t("whatsapp.pickOrName", lang) : null,
        t("whatsapp.orStartOver", lang),
      ].filter(Boolean).join("\n");
    }
    case "needs_consent": return `${response.explanation}\n${origin}/assistant`;
    case "answer": return `${response.message}${response.action && /^\/(?!\/)/.test(response.action.href) ? `\n${origin}${response.action.href}` : ""}`;
    case "error": return `${response.message}${response.code === "ai_paused" ? `\n${origin}/assistant` : ""}`;
  }
}
