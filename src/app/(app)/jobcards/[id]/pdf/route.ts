import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { rands } from "@/lib/money";
import { Pdf, pdfResponse } from "@/lib/pdf/doc";
import { isUuid } from "@/lib/ids";
import { localDay } from "@/lib/format";
import { qtyText } from "@/lib/num";

export const dynamic = "force-dynamic";

type JC = {
  id: string; farm_id: string; machine_id: string; type: string; status: string;
  date_in: string | null; date_out: string | null; meter_reading: number | null;
  reported_problem: string | null; diagnosis: string | null; work_performed: string | null; recommendations: string | null;
  parts_total_cents: number; labour_total_cents: number; other_total_cents: number; total_cents: number;
  locked: boolean; approved_at: string | null;
};
type Line = { kind: string; description: string | null; part_no: string | null; qty: number | null; unit_cost_cents: number | null; hours: number | null; rate_cents: number | null; total_cents: number };

const dash = (v: unknown) => (v == null || v === "" ? "-" : String(v));

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getProfile();
  if (!profile || !profile.active) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const data = must(await supabase.from("job_cards_visible").select("*").eq("id", id).is("deleted_at", null).maybeSingle(), "jobcard-pdf:job-card");
  const jc = data as JC | null;
  if (!jc) return new Response("Not found", { status: 404 });
  const costsVisible = await canViewFarmCosts(supabase, jc.farm_id);

  // A failed lines read would print "No lines." on a job card someone files as the record.
  const results = await Promise.all([
    supabase.from("machines").select("name, make, model, reg_no, meter_type").eq("id", jc.machine_id).maybeSingle(),
    supabase.from("job_card_lines_visible").select("kind, description, part_no, qty, unit_cost_cents, hours, rate_cents, total_cents").eq("job_card_id", id).is("deleted_at", null),
    supabase.from("farms").select("name").eq("id", jc.farm_id).maybeSingle(),
  ]);
  mustAll(results, "jobcard-pdf");
  const [{ data: mData }, { data: lData }, { data: farmData }] = results;
  const machine = mData as { name: string; make: string | null; model: string | null; reg_no: string | null; meter_type: string } | null;
  const lines = (lData as Line[] | null) ?? [];
  const farmName = (farmData as { name: string } | null)?.name ?? "";

  const pdf = await Pdf.create(`Job card, ${machine?.name ?? "Machine"}`);
  pdf.header(`${farmName} · Job card ${jc.id.slice(0, 8)}${jc.locked ? " · APPROVED & LOCKED" : ""}`);

  pdf.kv("Machine", `${machine?.name ?? "-"}${machine?.make ? ` (${machine.make} ${machine.model ?? ""})` : ""}`);
  if (machine?.reg_no) pdf.kv("Registration", machine.reg_no);
  pdf.kv("Type / status", `${jc.type.replace(/_/g, " ")} · ${jc.status.replace(/_/g, " ")}`);
  pdf.kv("Date in / out", `${dash(jc.date_in)}  →  ${dash(jc.date_out)}`);
  pdf.kv("Meter reading", jc.meter_reading != null ? `${jc.meter_reading} ${machine?.meter_type ?? ""}` : "-");
  if (jc.approved_at) pdf.kv("Approved", localDay(jc.approved_at));

  pdf.heading("Problem & work");
  pdf.text(`Reported: ${dash(jc.reported_problem)}`, { gap: 2 });
  pdf.text(`Diagnosis: ${dash(jc.diagnosis)}`, { gap: 2 });
  pdf.text(`Work performed: ${dash(jc.work_performed)}`, { gap: 4 });

  pdf.heading("Lines");
  if (lines.length === 0) {
    pdf.text("No lines.", { color: undefined });
  } else if (costsVisible) {
    pdf.table(
      ["Description", "Detail", "Line total"],
      lines.map((l) => [
        l.description ?? l.kind,
        l.kind === "part" ? `${qtyText(l.qty ?? 0)} × ${rands(l.unit_cost_cents)}` : l.kind === "labour" ? `${qtyText(l.hours ?? 0)} h × ${rands(l.rate_cents)}` : rands(l.unit_cost_cents),
        rands(l.total_cents),
      ]),
      [270, 130, 99],
      [false, false, true],
    );
  } else {
    pdf.table(
      ["Description", "Quantity / hours"],
      lines.map((l) => [
        l.description ?? l.kind,
        l.kind === "part" ? qtyText(l.qty ?? 0) : l.kind === "labour" ? `${qtyText(l.hours ?? 0)} h` : "",
      ]),
      [350, 149],
    );
  }

  if (costsVisible) {
  pdf.gap(6);
  pdf.hr();
  pdf.kv("Parts (ex-VAT)", rands(jc.parts_total_cents));
  pdf.kv("Labour (ex-VAT)", rands(jc.labour_total_cents));
  pdf.kv("Other (ex-VAT)", rands(jc.other_total_cents));
  pdf.kv("TOTAL (ex-VAT)", rands(jc.total_cents));
  }

  if (jc.recommendations) {
    pdf.heading("Recommendations");
    pdf.text(jc.recommendations);
  }

  const bytes = await pdf.save();
  return pdfResponse(bytes, `jobcard-${jc.id.slice(0, 8)}.pdf`);
}
