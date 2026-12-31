// Records made on this phone with no signal, opened and worked on before FLEETWISE has them
// (17 Dec 2026, the founder: "if i make a record offline i should be able to view it and use it etc
// as normally ... obviously the other users cant see the record someone else made offline").
//
// A record made offline is a kept save (forms.ts, or a field capture) that CREATES something. Its id
// is chosen on the phone and kept by FLEETWISE when it arrives (the form's request or intake id,
// 20261217100000; a reported problem keeps its capture id until it arrives, then FLEETWISE's), so:
// * it opens at its own address (/jobcards/<id>): the service worker draws /on-phone there;
// * what is added to it on the phone names it by that id, and is sent after it (the queue's order);
// * once it arrives, the same address shows FLEETWISE's own screen.
// Only the person who made it sees it: the queue is theirs, on their phone.

import type { QueuedMutation } from "./types";
import { fieldName, typedFields } from "./waiting-text";

export const LOCAL_KINDS = ["machine", "job_card", "work_request", "client", "client_vehicle", "document", "fault"] as const;
export type LocalKind = (typeof LOCAL_KINDS)[number];

export function isLocalKind(value: unknown): value is LocalKind {
  return typeof value === "string" && (LOCAL_KINDS as readonly string[]).includes(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_IN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Where each kind's own screen and list are. A client's vehicle has no screen: its client's. */
const SCREEN: Record<Exclude<LocalKind, "client_vehicle">, string> = {
  machine: "/machines",
  job_card: "/jobcards",
  work_request: "/work",
  client: "/contractor/clients",
  document: "/documents",
  fault: "/faults",
};

export function localListPath(kind: LocalKind): string {
  return kind === "client_vehicle" ? SCREEN.client : SCREEN[kind];
}

/** What a kept save makes, and the id it will have: from the form's marks, or a reported problem. */
export function createdBy(m: QueuedMutation): { kind: LocalKind; id: string } | null {
  if (m.type === "form") {
    const made = m.creates;
    return made && isLocalKind(made.kind) && UUID.test(made.id) ? { kind: made.kind, id: made.id.toLowerCase() } : null;
  }
  if (m.type === "report_fault" && UUID.test(m.client_id)) return { kind: "fault", id: m.client_id.toLowerCase() };
  return null;
}

/** The field of a kept form that names the parent (a client's vehicle names its client). */
export function fieldOf(m: QueuedMutation, name: string): string | null {
  if (m.type !== "form") {
    const v = (m.fields as Record<string, unknown> | undefined)?.[name];
    return typeof v === "string" ? v : null;
  }
  return typedFields(m).find(([n]) => n === name)?.[1] ?? null;
}

/** The address a record made offline opens at. */
export function localRecordPath(m: QueuedMutation): string | null {
  const made = createdBy(m);
  if (!made) return null;
  if (made.kind === "client_vehicle") {
    const client = fieldOf(m, "client_id");
    return client && UUID.test(client) ? `${SCREEN.client}/${client.toLowerCase()}` : null;
  }
  return `${SCREEN[made.kind]}/${made.id}`;
}

/** The record made offline that this address shows, if one waits on this phone. */
export function localRecordAt(pathname: string, items: QueuedMutation[]): { entry: QueuedMutation; kind: LocalKind; id: string } | null {
  const match = /^\/(machines|jobcards|work|documents|faults|contractor\/clients)\/([0-9a-f-]{36})$/i.exec(pathname);
  if (!match) return null;
  const id = match[2].toLowerCase();
  for (const entry of items) {
    const made = createdBy(entry);
    if (made && made.kind !== "client_vehicle" && made.id === id && `${SCREEN[made.kind]}/${id}` === `/${match[1]}/${id}`) {
      return { entry, kind: made.kind, id };
    }
  }
  return null;
}

/** Every id a kept save names (its fields and its form). */
export function idsNamed(m: QueuedMutation): Set<string> {
  const out = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    for (const hit of value.match(UUID_IN) ?? []) out.add(hit.toLowerCase());
  };
  for (const v of Object.values((m.fields as Record<string, unknown> | undefined) ?? {})) add(v);
  for (const entry of m.form_entries ?? []) if (entry.length === 2) add(entry[1]);
  add(m.form_text);
  add(m.form_path);
  return out;
}

/** What was added on this phone to a record made offline (a line, a vehicle, a quote for a new client). */
export function addedTo(id: string, items: QueuedMutation[]): QueuedMutation[] {
  const key = id.toLowerCase();
  return items.filter((m) => createdBy(m)?.id !== key && idsNamed(m).has(key));
}

/** The records made offline that a kept save depends on (to wait for them, and to go with them). */
export function dependsOn(m: QueuedMutation, items: QueuedMutation[]): string[] {
  const own = createdBy(m)?.id;
  const named = idsNamed(m);
  const out: string[] = [];
  for (const other of items) {
    const made = createdBy(other);
    if (made && made.id !== own && named.has(made.id)) out.push(other.client_id);
  }
  return out;
}

/** A record made offline and everything added to it on the phone: what "delete before it is sent" removes. */
export function withEverythingAdded(entry: QueuedMutation, items: QueuedMutation[]): QueuedMutation[] {
  const made = createdBy(entry);
  if (!made) return [entry];
  const out = new Map<string, QueuedMutation>([[entry.client_id, entry]]);
  // A client's vehicle made offline can itself have things added (a quote naming it): follow once more.
  for (const m of addedTo(made.id, items)) {
    out.set(m.client_id, m);
    const child = createdBy(m);
    if (child) for (const g of addedTo(child.id, items)) out.set(g.client_id, g);
  }
  return [...out.values()];
}

/** The records of one kind made offline, for a picker: id and what the person called it. */
export function localChoices(kind: LocalKind, items: QueuedMutation[]): { id: string; label: string }[] {
  return items.flatMap((m) => {
    const made = createdBy(m);
    if (!made || made.kind !== kind) return [];
    const name = fieldOf(m, "name") ?? fieldOf(m, "reg_no") ?? fieldOf(m, "description") ?? "";
    return [{ id: made.id, label: name.trim() || made.id.slice(0, 8) }];
  });
}

/**
 * A kept save with some typed-in fields changed ("change it" before it is sent): the same save,
 * same id and place in the queue, carrying the new values, its summary updated to match.
 */
export function withChangedFields(m: QueuedMutation, changes: Record<string, string>): QueuedMutation {
  const names = Object.keys(changes);
  if (!names.length) return m;
  const next: QueuedMutation = { ...m };
  if (m.type === "form" && m.form_entries) {
    next.form_entries = m.form_entries.map((entry) => {
      if (entry.length !== 2) return entry;
      const name = fieldName(entry[0]);
      return Object.prototype.hasOwnProperty.call(changes, name) ? [entry[0], changes[name]] : entry;
    });
  } else if (m.type !== "form") {
    next.fields = { ...(m.fields as Record<string, string>), ...changes };
  }
  const labels = new Map((m.form_fields ?? []).map((f) => [f.name, f.label]));
  let summary = [...(m.form_summary ?? [])];
  for (const name of names) {
    const label = labels.get(name);
    if (!label) continue;
    const value = changes[name].replace(/\s+/g, " ").trim();
    const at = summary.findIndex(([l]) => l === label);
    if (at >= 0) summary = value ? summary.map((p, i) => (i === at ? [label, value] : p)) : summary.filter((_, i) => i !== at);
    else if (value) summary.push([label, value]);
  }
  next.form_summary = summary.length ? (summary as [string, string][]) : undefined;
  // Tried again from the start: a refusal of the old values does not stand for the new ones.
  delete next.sync_error;
  return next;
}

const SENT_KEY = "fleetwise:sent-records";

/**
 * A problem reported offline has FLEETWISE's own id once it arrives (captures keep the server's id):
 * the phone remembers which, so its address made offline leads to the real one.
 */
export function rememberSentRecord(madeId: string, realId: string, store: Pick<Storage, "getItem" | "setItem"> | null = safeLocal()): void {
  if (!store || !UUID.test(madeId) || !UUID.test(realId)) return;
  try {
    const map = JSON.parse(store.getItem(SENT_KEY) ?? "{}") as Record<string, string>;
    map[madeId.toLowerCase()] = realId.toLowerCase();
    const keys = Object.keys(map);
    for (const k of keys.slice(0, Math.max(0, keys.length - 50))) delete map[k];
    store.setItem(SENT_KEY, JSON.stringify(map));
  } catch {
    /* storage full or off: the list of problems still has it */
  }
}

export function sentRecordId(madeId: string, store: Pick<Storage, "getItem"> | null = safeLocal()): string | null {
  try {
    const map = JSON.parse(store?.getItem(SENT_KEY) ?? "{}") as Record<string, string>;
    return map[madeId.toLowerCase()] ?? null;
  } catch {
    return null;
  }
}

function safeLocal(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A line of a quote or invoice made offline, as its kept form holds it (New document's Lines). */
export type KeptLine = { description: string; kind: string; qty: string; unitPrice: string; partNo: string };
/** Every field of a line's row. The server reads them side by side, so one left out here would move onto another line. */
const LINE_FIELDS = ["line_description", "line_kind", "line_qty", "line_unit_price", "line_part_no"] as const;

/** The lines a kept "New document" carries, in order (rows left empty are not lines). */
export function keptLines(m: QueuedMutation): KeptLine[] {
  const cols: Record<string, string[]> = {};
  for (const entry of m.form_entries ?? []) {
    if (entry.length !== 2) continue;
    const name = fieldName(entry[0]);
    if ((LINE_FIELDS as readonly string[]).includes(name)) (cols[name] ??= []).push(entry[1]);
  }
  const rows = Math.max(0, ...LINE_FIELDS.map((f) => cols[f]?.length ?? 0));
  const out: KeptLine[] = [];
  for (let i = 0; i < rows; i++) {
    const line = {
      description: cols.line_description?.[i] ?? "",
      kind: cols.line_kind?.[i] ?? "part",
      qty: cols.line_qty?.[i] ?? "",
      unitPrice: cols.line_unit_price?.[i] ?? "",
      partNo: cols.line_part_no?.[i] ?? "",
    };
    if (line.description.trim() || line.unitPrice.trim()) out.push(line);
  }
  return out;
}

/**
 * The kept quote or invoice with its lines replaced (one added, or one taken out) before it is
 * sent: the same save, in the same place in the queue. Lines go in as the form sends them, each row
 * whole, under the form's own field prefix, so the server reads them exactly as typed in the dialog.
 */
export function withLines(m: QueuedMutation, lines: KeptLine[]): QueuedMutation {
  const entries = m.form_entries ?? [];
  const prefix = entries.map((e) => /^(_?\d+_)/.exec(e[0])?.[1]).find(Boolean) ?? "";
  const kept = entries.filter((e) => e.length !== 2 || !(LINE_FIELDS as readonly string[]).includes(fieldName(e[0])));
  const rows: FormEntryLike[] = lines.flatMap((l) => [
    [`${prefix}line_description`, l.description],
    [`${prefix}line_kind`, l.kind],
    [`${prefix}line_qty`, l.qty],
    [`${prefix}line_unit_price`, l.unitPrice],
    [`${prefix}line_part_no`, l.partNo],
  ] as FormEntryLike[]);
  // Before React's own root row ("0"): the server reads the body as it streams, and builds the form
  // from the fields that came BEFORE that row; a line after it was silently left out (found by
  // sending one, 17 Dec 2026).
  const root = kept.findIndex((e) => /^\d+$/.test(e[0]));
  const at = root === -1 ? kept.length : root;
  const next: QueuedMutation = { ...m, form_entries: [...kept.slice(0, at), ...rows, ...kept.slice(at)] };
  delete next.sync_error;
  return next;
}
type FormEntryLike = [string, string];

/** Whether the prices on a kept quote or invoice were typed with VAT in them: one tick for all its lines. */
export function keptPricesInclVat(m: QueuedMutation): boolean {
  return (m.form_entries ?? []).some((e) => e.length === 2 && fieldName(e[0]) === "lines_incl_vat");
}
