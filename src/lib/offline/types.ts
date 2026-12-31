// Offline mutation queue, shared types.
//
// A "mutation" is one field capture (a reading, a fault, a job-card line, a job
// completion) recorded on-device while offline. It carries a client-generated
// idempotency UUID + client timestamp so the /api/sync route can apply it exactly
// once. Conflicts remain reviewable and cannot roll a machine's meter backwards.

export type MutationType =
  | "log_reading"
  | "report_fault"
  | "add_job_line"
  | "complete_job"
  // The two captures made where the signal is worst, at the bowser, and beside the
  // machine at first light (20260920120000). Both name a machine and are app captures by
  // a signed-in person; neither is offered on the public QR scope.
  | "log_fuel"
  | "submit_checklist"
  // Any other form in the app, kept as it was filled in and sent again, as itself, when there is
  // signal (offline-first, phase 2, 16 Dec 2026). See forms.ts.
  | "form";

/** One field of a kept form: a value, or a file with its name. */
export type FormEntry = [name: string, value: string] | [name: string, file: Blob, filename: string];

export type MutationScope = "app" | "public";

export type QueuedMutation = {
  /** Client idempotency key (UUID v4). Stable across flush retries. */
  client_id: string;
  /** Account that captured the draft; never inferred from the account replaying it. */
  actor_id?: string;
  /** Retained rejects/conflicts are reviewable rather than silently discarded. */
  sync_error?: string;
  /** Client capture time (ISO 8601), retained for history and retry identity. */
  client_ts: string;
  type: MutationType;
  scope: MutationScope;
  /** Plain string fields, mirroring the online form field names. */
  fields: Record<string, string>;
  /** Optional captured media (fault photo / voice note). */
  photo?: Blob;
  voice?: Blob;
  /** Set once the server saved the capture, so its files can be sent to it on a later try. */
  entity_id?: string;
  farm_id?: string;
  /** When it was queued (for ordering + display). */
  queued_at: number;
  /** A kept save (type "form"): its action's stable name ("src/app/.../actions.ts#addLine"),
   *  the build's id for it when kept, the page it was sent from, its fields, and its title. */
  form_action?: string | null;
  form_action_id?: string;
  form_path?: string;
  form_entries?: FormEntry[];
  /** A save whose body was text (an action called with values, not a form). */
  form_text?: string;
  /** The page's router state when it was saved, sent back with it. */
  form_tree?: string;
  form_title?: string;
  /** What the person filled in, as the screen showed it (label, value), to show it while it waits. */
  form_summary?: [string, string][];
  /** When the screen it was made on was drawn (lib/offline/seen.ts), sent with it so a field the
   *  person never touched cannot undo someone else's newer change. */
  seen_at?: string | null;
  /** The record this save makes, and the id it will have (records made offline, local-records.ts). */
  creates?: { kind: string; id: string };
  /** The fields the person typed into, for "change it" before it is sent (form-summary.ts). */
  form_fields?: { name: string; label: string; type: "text" | "number" | "date" | "long"; places?: number }[];
};
