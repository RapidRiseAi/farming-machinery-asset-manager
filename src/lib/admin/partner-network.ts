/**
 * The partner network, for Rapid Rise's admin (10 December 2026): which partners work for which
 * businesses on FLEETWISE, through their links (workshop_links), and how much each partner
 * actually does through the app (documents sent in the last 90 days). Pure and tested; the page
 * reads the rows with Rapid Rise's own access.
 *
 * A link counts while it is active and not past its access_until; a pending one is shown as
 * pending; a revoked or deleted one is left out. Test businesses and test partners are left out
 * unless asked for, on either side of a link.
 */

export type NetLink = { workshop_id: string; farm_id: string; status: string; access_until: string | null; created_at: string };
export type NetWorkshop = { id: string; name: string; trading_name: string | null; is_test: boolean };
export type NetFarm = { id: string; name: string; is_test: boolean; status: string };
export type NetDoc = { workshop_id: string; created_at: string };

export type NetPartnerFarm = { farmId: string; name: string; pending: boolean; accessUntil: string | null };
export type NetPartner = { id: string; name: string; isTest: boolean; farms: NetPartnerFarm[]; docs90d: number };
export type Network = {
  partners: NetPartner[];
  activeLinks: number;
  pendingLinks: number;
  partnersConnected: number;
  farmsConnected: number;
  farmsWithout: { id: string; name: string }[];
};

export function partnerNetwork(input: {
  links: readonly NetLink[];
  workshops: readonly NetWorkshop[];
  farms: readonly NetFarm[];
  docs: readonly NetDoc[];
  now: Date;
  includeTest?: boolean;
}): Network {
  const shops = new Map(input.workshops.filter((w) => input.includeTest || !w.is_test).map((w) => [w.id, w]));
  const farms = new Map(input.farms.filter((f) => input.includeTest || !f.is_test).map((f) => [f.id, f]));
  const nowMs = input.now.getTime();
  const since = nowMs - 90 * 86_400_000;

  const partners = new Map<string, NetPartner>();
  for (const w of shops.values()) {
    partners.set(w.id, { id: w.id, name: w.trading_name || w.name, isTest: w.is_test, farms: [], docs90d: 0 });
  }
  let activeLinks = 0;
  let pendingLinks = 0;
  const connectedFarms = new Set<string>();
  for (const l of input.links) {
    const p = partners.get(l.workshop_id);
    const f = farms.get(l.farm_id);
    if (!p || !f) continue;
    const ended = l.access_until != null && Date.parse(l.access_until) <= nowMs;
    if (l.status === "active" && !ended) {
      activeLinks += 1;
      connectedFarms.add(f.id);
      p.farms.push({ farmId: f.id, name: f.name, pending: false, accessUntil: l.access_until });
    } else if (l.status === "pending") {
      pendingLinks += 1;
      p.farms.push({ farmId: f.id, name: f.name, pending: true, accessUntil: null });
    }
  }
  for (const d of input.docs) {
    const p = partners.get(d.workshop_id);
    if (p && Date.parse(d.created_at) >= since) p.docs90d += 1;
  }

  const list = [...partners.values()]
    .map((p) => ({ ...p, farms: p.farms.sort((a, b) => Number(a.pending) - Number(b.pending) || a.name.localeCompare(b.name)) }))
    .sort((a, b) => b.farms.filter((f) => !f.pending).length - a.farms.filter((f) => !f.pending).length || b.docs90d - a.docs90d || a.name.localeCompare(b.name));
  const open = [...farms.values()].filter((f) => f.status !== "cancelled" && f.status !== "closed");
  return {
    partners: list,
    activeLinks,
    pendingLinks,
    partnersConnected: list.filter((p) => p.farms.some((f) => !f.pending)).length,
    farmsConnected: connectedFarms.size,
    farmsWithout: open.filter((f) => !connectedFarms.has(f.id)).map((f) => ({ id: f.id, name: f.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
