/**
 * Ideas and problems (20261209200000): the vocabulary shared by the sender's page and Rapid
 * Rise's inbox. Kept free of server and client code so both, and the tests, can use it.
 */

export const IDEA_KINDS = ["problem", "improvement", "feature"] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];

export const IDEA_STATUSES = ["received", "looking", "planned", "built", "not_now"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

/** Still to be decided: what the admin inbox opens on, and what its tile counts. */
export function isOpenIdea(status: IdeaStatus): boolean {
  return status === "received" || status === "looking";
}

/** A badge tone per status: a person reads at a glance where theirs stands. */
export function ideaStatusTone(status: IdeaStatus): "neutral" | "info" | "brand" | "ok" | "warning" {
  switch (status) {
    case "received":
      return "neutral";
    case "looking":
      return "info";
    case "planned":
      return "brand";
    case "built":
      return "ok";
    case "not_now":
      return "warning";
  }
}

export type IdeaRow = {
  id: string;
  kind: IdeaKind;
  title: string;
  body: string;
  status: IdeaStatus;
  reply: string | null;
  created_at: string;
  decided_at: string | null;
};
