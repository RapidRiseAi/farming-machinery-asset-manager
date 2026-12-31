import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addedTo, createdBy, dependsOn, localChoices, localRecordAt, localRecordPath, rememberSentRecord, sentRecordId,
  withChangedFields, withEverythingAdded,
} from "./local-records";
import { createsOf } from "./forms";
import type { QueuedMutation } from "./types";

const CLIENT = "c1000000-0000-4000-8000-000000000001";
const DOC = "d1000000-0000-4000-8000-000000000001";
const VEH = "e1000000-0000-4000-8000-000000000001";
const JOB = "a1000000-0000-4000-8000-000000000001";

const form = (id: string, at: number, entries: [string, string][], creates?: { kind: string; id: string }): QueuedMutation => ({
  client_id: id, client_ts: "2026-12-17T08:00:00.000Z", type: "form", scope: "app", fields: {}, queued_at: at,
  form_entries: entries, creates,
});

const client = form("k1", 1, [["1_request_id", CLIENT], ["1_name", "Swartland Vervoer"]], { kind: "client", id: CLIENT });
const vehicle = form("k2", 2, [["1_request_id", VEH], ["1_client_id", CLIENT], ["1_name", "Truck 7"]], { kind: "client_vehicle", id: VEH });
const quote = form("k3", 3, [["1_request_id", DOC], ["1_partner_client_id", CLIENT], ["1_partner_client_vehicle_id", VEH]], { kind: "document", id: DOC });
const line: QueuedMutation = {
  client_id: "k4", client_ts: "2026-12-17T08:00:00.000Z", type: "add_job_line", scope: "app", queued_at: 4,
  fields: { job_card_id: JOB, kind: "part", description: "Filter" },
};
const job = form("k5", 0, [["1_intake_capture", JOB], ["1_reported_problem", "Leak"]], { kind: "job_card", id: JOB });
const all = [job, client, vehicle, quote, line];

test("a create form says what it makes and the id FLEETWISE will keep", () => {
  const el = { getAttribute: (n: string) => (n === "data-offline-create" ? "job_card" : n === "data-offline-id" ? "intake_capture" : null) } as unknown as Element;
  assert.deepEqual(createsOf(el, [["1_intake_capture", JOB.toUpperCase()], ["1_x", "y"]]), { kind: "job_card", id: JOB });
  assert.equal(createsOf(el, [["1_intake_capture", "not-an-id"]]), undefined);
  // React 19 names them "_1_..." (found on a real kept save, 17 Dec 2026).
  assert.deepEqual(createsOf(el, [["_1_intake_capture", JOB], ["_1___pressed", "_r_4_"]]), { kind: "job_card", id: JOB });
  assert.equal(createsOf(null, [["1_request_id", CLIENT]]), undefined);
});

test("a record made offline opens at its own address; a client's vehicle at its client", () => {
  assert.equal(localRecordPath(client), `/contractor/clients/${CLIENT}`);
  assert.equal(localRecordPath(vehicle), `/contractor/clients/${CLIENT}`);
  assert.equal(localRecordPath(job), `/jobcards/${JOB}`);
  assert.equal(localRecordAt(`/jobcards/${JOB}`, all)?.entry.client_id, "k5");
  assert.equal(localRecordAt(`/machines/${JOB}`, all), null, "the id under another kind's address is not it");
  assert.equal(localRecordAt(`/contractor/clients/${CLIENT}`, all)?.kind, "client");
  const fault: QueuedMutation = { client_id: JOB.replace("a1", "f1"), client_ts: "", type: "report_fault", scope: "app", queued_at: 9, fields: {} };
  assert.deepEqual(createdBy(fault), { kind: "fault", id: JOB.replace("a1", "f1") });
});

test("what was added on the phone goes with it, waits for it, and goes when it is deleted", () => {
  assert.deepEqual(addedTo(CLIENT, all).map((m) => m.client_id), ["k2", "k3"]);
  assert.deepEqual(addedTo(JOB, all).map((m) => m.client_id), ["k4"]);
  assert.deepEqual(dependsOn(quote, all).sort(), ["k1", "k2"]);
  assert.deepEqual(dependsOn(client, all), []);
  assert.deepEqual(withEverythingAdded(client, all).map((m) => m.client_id).sort(), ["k1", "k2", "k3"]);
});

test("a new client and vehicle can be chosen in other forms", () => {
  assert.deepEqual(localChoices("client", all), [{ id: CLIENT, label: "Swartland Vervoer" }]);
  assert.deepEqual(localChoices("client_vehicle", all), [{ id: VEH, label: "Truck 7" }]);
  assert.deepEqual(localChoices("machine", all), []);
});

test("changing it before it is sent keeps the save and its place, with the new values", () => {
  const kept = { ...client, sync_error: "need-name", form_fields: [{ name: "name", label: "Name", type: "text" as const }], form_summary: [["Name", "Swartland Vervoer"]] as [string, string][] };
  const changed = withChangedFields(kept, { name: "Swartland Transport" });
  assert.equal(changed.client_id, kept.client_id);
  assert.equal(changed.queued_at, kept.queued_at);
  assert.deepEqual(changed.form_entries?.find(([n]) => n === "1_name"), ["1_name", "Swartland Transport"]);
  assert.deepEqual(changed.form_summary, [["Name", "Swartland Transport"]]);
  assert.equal(changed.sync_error, undefined, "tried again from the start");
  assert.deepEqual(withChangedFields(line, { description: "Oil filter" }).fields.description, "Oil filter");
  const react19 = { ...kept, form_entries: [["_1_name", "Swartland Vervoer"], ["_1___pressed", "_r_4_"]] as [string, string][] };
  assert.deepEqual(withChangedFields(react19, { name: "X" }).form_entries?.[0], ["_1_name", "X"]);
});

test("a problem reported offline leads to FLEETWISE's own one after it arrives", () => {
  const box = new Map<string, string>();
  const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
  rememberSentRecord(JOB, DOC, store);
  assert.equal(sentRecordId(JOB, store), DOC);
  assert.equal(sentRecordId(CLIENT, store), null);
});

test("a quote made offline takes and loses lines before it is sent, still one save", async () => {
  const { keptLines, keptPricesInclVat, withLines } = await import("./local-records");
  const doc = form("k9", 9, [
    ["_1_request_id", DOC], ["_1_subject", "Service"],
    ["_1_line_description", "Filter"], ["_1_line_qty", "2"], ["_1_line_unit_price", "150"], ["_1_line_kind", "part"], ["_1_line_part_no", "F-100"],
    ["_1_line_description", ""], ["_1_line_qty", "1"], ["_1_line_unit_price", ""], ["_1_line_kind", "part"], ["_1_line_part_no", ""],
    ["_1_lines_incl_vat", "1"], ["0", "[\"$K1\"]"],
  ], { kind: "document", id: DOC });
  assert.deepEqual(keptLines(doc), [{ description: "Filter", kind: "part", qty: "2", unitPrice: "150", partNo: "F-100" }], "an empty row is not a line");
  const added = withLines(doc, [...keptLines(doc), { description: "Labour", kind: "labour", qty: "3", unitPrice: "400", partNo: "" }]);
  assert.equal(added.client_id, doc.client_id);
  assert.deepEqual(keptLines(added).map((l) => l.description), ["Filter", "Labour"]);
  assert.ok(added.form_entries?.some(([n, v]) => n === "_1_line_description" && v === "Labour"), "under the form's own prefix");
  assert.ok(added.form_entries?.some(([n]) => n === "_1_lines_incl_vat"), "the rest of the form is kept");
  // The server builds the form from the fields before React's root row: every line sits before it.
  const names = (added.form_entries ?? []).map(([n]) => n);
  assert.ok(names.lastIndexOf("_1_line_unit_price") < names.indexOf("0"), "lines before the root row");
  assert.equal(names[names.length - 1], "0");
  const without = withLines(added, keptLines(added).slice(1));
  assert.deepEqual(keptLines(without), [{ description: "Labour", kind: "labour", qty: "3", unitPrice: "400", partNo: "" }]);
  // The part number went with its own line: left behind, the server gave it to the next one.
  assert.ok(!without.form_entries?.some(([, v]) => v === "F-100"), "no part number of a line that was taken out");
  assert.equal(keptPricesInclVat(added), true);
  assert.equal(keptPricesInclVat({ ...added, form_entries: added.form_entries?.filter(([n]) => n !== "_1_lines_incl_vat") }), false);
});
