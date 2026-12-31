import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { localDay } from "@/lib/format";
import { captureError } from "@/lib/observability";
import { readAll, readByIds, type Pageable } from "@/lib/supabase/read-all";

type Row = Record<string, unknown>;
type Names = Map<string, string>;
type Source = { from: string; columns: string; when: RegExp; label: (row: Row, names: Names) => unknown };

const PEOPLE = /(^|_)by(_user)?$|(^|_)user_id$|^driver_id$|^assigned_(to|operator_id)$/;

/**
 * The names a record points at in another place than the business's own lists: a person who has left, a vehicle that was
 * removed, a contractor whose link has ended. Read by the ids that stand on records this person may read, and the name only.
 */
const ON_RECORD: readonly Source[] = [
  { from: "machines", columns: "id, name", when: /machine|trailer|^parent_id$/, label: (r) => r.name },
  { from: "users", columns: "id, name", when: PEOPLE, label: (r) => r.name },
  { from: "workshops", columns: "id, name", when: /^workshop_id$/, label: (r) => r.name },
  { from: "stock_items", columns: "id, part_catalogue_id", when: /^stock_item_id$/, label: (r) => r.part_catalogue_id },
  { from: "parts_catalogue", columns: "id, part_no, description", when: /^(part_catalogue_id|stock_item_id)$/, label: (r) => join([r.part_no, r.description]) },
  { from: "checklist_templates", columns: "id, name", when: /^template_id$/, label: (r) => r.name },
  { from: "checklist_template_fields", columns: "id, label", when: /^template_field_id$/, label: (r) => r.label },
  { from: "service_templates", columns: "id, name", when: /^template_id$/, label: (r) => r.name },
];

const about = (row: Row, names: Names, what: unknown) => join([names.get(String(row.machine_id)), what], ", ");
/** The first words of a longer text, whole words only. */
const short = (words: string) => (words.length > 60 ? `${words.slice(0, 60).replace(/\s+\S*$/, "")}…` : words);
const onDay = (value: unknown) => (typeof value === "string" ? localDay(value) : null);

/** The business's own records that others point at, called by what a person would call them. */
const OWN: readonly Source[] = [
  { from: "fuel_tanks", columns: "id, name", when: /tank_id$/, label: (r) => r.name },
  { from: "service_plan_lines", columns: "id, task", when: /^service_plan_line_id$/, label: (r) => r.task },
  { from: "service_kits", columns: "id, name", when: /^service_kit_id$/, label: (r) => r.name },
  { from: "job_cards_visible", columns: "id, machine_id, date_in, created_at", when: /job_card_id$|^parent_id$/, label: (r, n) => about(r, n, r.date_in ?? onDay(r.created_at)) },
  { from: "faults", columns: "id, machine_id, description", when: /fault_id$|^parent_id$/, label: (r, n) => about(r, n, short(String(r.description ?? ""))) },
  { from: "work_requests_visible", columns: "id, machine_id, title", when: /^(work_request_id|parent_id)$/, label: (r, n) => about(r, n, r.title) },
  { from: "checklist_instances", columns: "id, machine_id, template_name, created_at", when: /instance_id$|^parent_id$/, label: (r, n) => about(r, n, join([r.template_name, onDay(r.created_at)], ", ")) },
  { from: "trips", columns: "id, number", when: /^trip_id$/, label: (r) => `Trip ${String(r.number)}` },
  { from: "driving_sessions", columns: "id, machine_id, started_at", when: /session_id$/, label: (r, n) => about(r, n, onDay(r.started_at)) },
  { from: "tyres", columns: "id, brand, size, serial_no", when: /^tyre_id$/, label: (r) => join([r.brand, r.size, r.serial_no]) },
  { from: "finance_agreements", columns: "id, lender, agreement_number", when: /^(agreement_id|parent_id)$/, label: (r) => join([r.lender, r.agreement_number]) },
  { from: "asset_field_definitions", columns: "id, label", when: /^definition_id$/, label: (r) => r.label },
  { from: "import_batches", columns: "id, file_name", when: /^batch_id$/, label: (r) => r.file_name },
  { from: "fuel_card_statements", columns: "id, file_name", when: /^statement_id$/, label: (r) => r.file_name },
  { from: "partner_documents", columns: "id, number", when: /document_id$|^quote_id$/, label: (r) => r.number },
  { from: "billing_invoices", columns: "id, invoice_ref", when: /^invoice_id$/, label: (r) => r.invoice_ref },
];

/** The most rows of one of the lists above that are read to put a name to an id; past it the id stands there. */
const MOST = 20_000;

function join(parts: unknown[], by = " "): string {
  return parts.filter((p) => typeof p === "string" && p !== "").join(by);
}

/**
 * What the ids in these rows are called, for the Excel copy of the export. Only the lists that the rows point at are read.
 * A list that cannot be read leaves the ids standing: a workbook without a name in it is still the person's record.
 */
export async function exportNames(session: SupabaseClient, svc: SupabaseClient, farmId: string, tables: Iterable<readonly Row[]>): Promise<Names> {
  const ids = new Map<string, Set<string>>();
  for (const rows of tables) for (const row of rows) for (const [key, value] of Object.entries(row)) {
    if (value == null || !/(_id|_ids|_by|_user|_to)$/.test(key)) continue;
    const set = ids.get(key) ?? new Set<string>();
    for (const v of Array.isArray(value) ? value : [value]) if (typeof v === "string") set.add(v);
    ids.set(key, set);
  }
  const names: Names = new Map();
  const wanted = (when: RegExp) => [...ids].filter(([key]) => when.test(key)).flatMap(([, set]) => [...set]);
  const put = (source: Source, rows: Row[]) => {
    for (const row of rows) {
      const label = source.label(row, names);
      if (typeof label === "string" && label.trim()) names.set(String(row.id), names.get(label) ?? label);
    }
  };
  const failed = (source: Source, error: unknown) => captureError(error, { where: "export:names", extra: { list: source.from } });

  // The vehicles first: a job card, a drive and a problem are called after theirs.
  const own = OWN.filter((s) => wanted(s.when).length > 0);
  const lists = await Promise.all(own.map(async (source) => ({
    source,
    read: await readAll<Row>(() => session.from(source.from).select(source.columns).eq("farm_id", farmId) as unknown as Pageable, { maxRows: MOST }),
  })));
  const vehicles = new Set(lists.flatMap(({ read }) => (read.data ?? []).map((r) => r.machine_id)).filter((id): id is string => typeof id === "string"));
  for (const source of ON_RECORD) {
    const some = new Set(wanted(source.when));
    if (source.from === "machines") for (const id of vehicles) some.add(id);
    // A shelf item is called by its part, so the parts of the items just read are looked up too.
    if (source.from === "parts_catalogue") for (const id of names.values()) if (/^[0-9a-f-]{36}$/i.test(id)) some.add(id);
    if (some.size === 0) continue;
    const read = await readByIds<Row>([...some], (chunk) => svc.from(source.from).select(source.columns).in("id", chunk) as unknown as Pageable);
    if (read.error) failed(source, read.error);
    else put(source, read.data ?? []);
  }
  for (const [id, label] of names) if (names.has(label)) names.set(id, names.get(label) as string);
  for (const { source, read } of lists) {
    if (read.error) failed(source, read.error);
    else put(source, read.data ?? []);
  }
  return names;
}
