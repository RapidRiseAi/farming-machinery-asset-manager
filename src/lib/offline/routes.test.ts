import assert from "node:assert/strict";
import { test } from "node:test";
import { OFFLINE_DETAIL_MAX, ON_PHONE_PATH, offlineDetailPaths } from "./routes";

const id = (n: number) => `de000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("every vehicle, job card, problem, document, work request and client becomes its screen's address", () => {
  const paths = offlineDetailPaths({
    machines: [{ id: id(1) }], jobs: [{ id: id(2) }], faults: [{ id: id(3) }], documents: [{ id: id(4) }], clients: [{ id: id(5) }], work: [{ id: id(6) }],
  });
  // The screen that draws a record made offline comes first, so it is always kept.
  assert.deepEqual(paths, [ON_PHONE_PATH, `/machines/${id(1)}`, `/jobcards/${id(2)}`, `/faults/${id(3)}`, `/documents/${id(4)}`, `/work/${id(6)}`, `/contractor/clients/${id(5)}`]);
});

test("a malformed id never becomes an address, and a huge fleet is capped", () => {
  assert.deepEqual(offlineDetailPaths({ machines: [{ id: "../admin" }, { id: "x" }], jobs: [], faults: [], documents: [], clients: [] }), [ON_PHONE_PATH]);
  const many = Array.from({ length: OFFLINE_DETAIL_MAX + 50 }, (_, i) => ({ id: id(i + 1) }));
  assert.equal(offlineDetailPaths({ machines: many, jobs: [], faults: [], documents: [], clients: [] }).length, OFFLINE_DETAIL_MAX);
});
