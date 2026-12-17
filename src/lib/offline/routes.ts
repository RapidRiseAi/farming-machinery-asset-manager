// Which detail screens to keep on the phone (offline-first, phase 1). Pure, so it is tested alone.

export type OfflineRows = {
  machines: { id: string }[];
  jobs: { id: string }[];
  faults: { id: string }[];
  documents: { id: string }[];
  clients: { id: string }[];
  /** Work requests (both sides), from offline-first phase 4. */
  work?: { id: string }[];
};

/** At most this many detail screens per person: a big fleet must not turn every warm into a crawl. */
export const OFFLINE_DETAIL_MAX = 600;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The addresses, most used first: every vehicle, the job cards and problems still open or from the
 * last weeks, the quotes and invoices still in play, work requests, and a partner's clients. Only
 * well-formed ids become addresses.
 */
/** The page the service worker shows for a record made offline, before FLEETWISE has it. */
export const ON_PHONE_PATH = "/on-phone";

export function offlineDetailPaths(rows: OfflineRows): string[] {
  // First: the screen that draws a record made on this phone before it is sent (records made offline).
  const out: string[] = [ON_PHONE_PATH];
  const add = (prefix: string, list: { id: string }[]) => {
    for (const r of list) if (UUID.test(r.id)) out.push(`${prefix}/${r.id}`);
  };
  add("/machines", rows.machines);
  add("/jobcards", rows.jobs);
  add("/faults", rows.faults);
  add("/documents", rows.documents);
  add("/work", rows.work ?? []);
  add("/contractor/clients", rows.clients);
  return [...new Set(out)].slice(0, OFFLINE_DETAIL_MAX);
}
