import assert from "node:assert/strict";
import test from "node:test";

import { partnerNetwork } from "./partner-network";

const now = new Date("2026-12-10T10:00:00Z");

test("who works for whom: active, pending, ended and revoked links; test accounts out", () => {
  const n = partnerNetwork({
    now,
    workshops: [
      { id: "w1", name: "Agri Diesel", trading_name: "AD Mechanics", is_test: false },
      { id: "w2", name: "Spark Electrical", trading_name: null, is_test: false },
      { id: "wt", name: "Test partner", trading_name: null, is_test: true },
    ],
    farms: [
      { id: "f1", name: "Bergsig", is_test: false, status: "active" },
      { id: "f2", name: "Rooiland", is_test: false, status: "active" },
      { id: "f3", name: "Klipdrift", is_test: false, status: "trial" },
      { id: "f4", name: "Gone", is_test: false, status: "cancelled" },
      { id: "ft", name: "Test farm", is_test: true, status: "active" },
    ],
    links: [
      { workshop_id: "w1", farm_id: "f1", status: "active", access_until: null, created_at: "2026-11-01T00:00:00Z" },
      { workshop_id: "w1", farm_id: "f2", status: "active", access_until: "2026-12-20T00:00:00Z", created_at: "2026-12-01T00:00:00Z" },
      // Ended yesterday: no longer counts.
      { workshop_id: "w2", farm_id: "f2", status: "active", access_until: "2026-12-09T00:00:00Z", created_at: "2026-12-01T00:00:00Z" },
      { workshop_id: "w2", farm_id: "f3", status: "pending", access_until: null, created_at: "2026-12-09T00:00:00Z" },
      { workshop_id: "w2", farm_id: "f1", status: "revoked", access_until: null, created_at: "2026-10-01T00:00:00Z" },
      { workshop_id: "wt", farm_id: "ft", status: "active", access_until: null, created_at: "2026-10-01T00:00:00Z" },
    ],
    docs: [
      { workshop_id: "w1", created_at: "2026-12-01T00:00:00Z" },
      { workshop_id: "w1", created_at: "2026-08-01T00:00:00Z" },
      { workshop_id: "w2", created_at: "2026-11-30T00:00:00Z" },
    ],
  });
  assert.equal(n.activeLinks, 2);
  assert.equal(n.pendingLinks, 1);
  assert.equal(n.partnersConnected, 1);
  assert.equal(n.farmsConnected, 2);
  assert.deepEqual(n.farmsWithout.map((f) => f.name), ["Klipdrift"]);
  assert.deepEqual(n.partners.map((p) => [p.name, p.farms.map((f) => `${f.name}${f.pending ? " (pending)" : ""}`), p.docs90d]), [
    ["AD Mechanics", ["Bergsig", "Rooiland"], 1],
    ["Spark Electrical", ["Klipdrift (pending)"], 1],
  ]);
});
