import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { namedIds, type ConflictRow, type Names } from "@/lib/conflicts";

/** The people and partner vehicles a list of clashes names, read as the signed-in person. */
export async function conflictNames(supabase: SupabaseClient, rows: ConflictRow[]): Promise<Names> {
  const ids = namedIds(rows);
  const names: Names = { people: {}, vehicles: {} };
  if (ids.people.length) {
    const { data } = await supabase.from("users").select("id, name").in("id", ids.people);
    for (const u of (data ?? []) as { id: string; name: string | null }[]) if (u.name) names.people[u.id] = u.name;
  }
  if (ids.vehicles.length) {
    const { data } = await supabase.from("partner_client_vehicles").select("id, name, reg_no").in("id", ids.vehicles);
    for (const v of (data ?? []) as { id: string; name: string | null; reg_no: string | null }[]) {
      names.vehicles[v.id] = [v.name, v.reg_no].filter(Boolean).join(" ") || v.id;
    }
  }
  return names;
}

/** Where the record lives in the app, when it has a screen of its own (or its parent's). */
export async function conflictHref(supabase: SupabaseClient, c: Pick<ConflictRow, "entity" | "entity_id">): Promise<string | null> {
  const id = c.entity_id;
  const parent = async (table: string, column: string): Promise<string | null> => {
    const { data } = await supabase.from(table).select(column).eq("id", id).maybeSingle();
    const value = (data as Record<string, unknown> | null)?.[column];
    return typeof value === "string" ? value : null;
  };
  switch (c.entity) {
    case "machines":
      return `/machines/${id}`;
    case "job_cards":
      return `/jobcards/${id}`;
    case "partner_documents":
      return `/documents/${id}`;
    case "partner_clients":
      return `/contractor/clients/${id}`;
    case "recurring_invoices":
      return `/recurring/${id}`;
    case "recurring_expenses":
      return `/recurring-expenses/${id}`;
    case "suppliers":
      return `/suppliers/${id}`;
    case "purchase_orders":
      return `/orders/${id}`;
    case "job_card_lines": {
      const job = await parent("job_card_lines", "job_card_id");
      return job ? `/jobcards/${job}` : null;
    }
    case "partner_document_lines": {
      const doc = await parent("partner_document_lines", "document_id");
      return doc ? `/documents/${doc}` : null;
    }
    case "partner_client_vehicles": {
      const client = await parent("partner_client_vehicles", "client_id");
      return client ? `/contractor/clients/${client}` : null;
    }
    case "purchase_order_lines": {
      const order = await parent("purchase_order_lines", "purchase_order_id");
      return order ? `/orders/${order}` : null;
    }
    case "licences":
    case "service_plan_lines": {
      const machine = await parent(c.entity, "machine_id");
      return machine ? `/machines/${machine}` : null;
    }
    case "parts_catalogue":
    case "stock_items":
      return "/parts";
    case "fines":
      return "/fines";
    case "budgets":
      return "/finance";
    case "service_templates":
      return "/machines";
    case "driver_credentials":
      return "/team";
    default:
      return null;
  }
}
