import Link from "next/link";

import { currentFarmId, requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { usableBy } from "@/lib/checklists";
import { typeLabel } from "@/lib/machine-options";

import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

type Machine = { id: string; name: string; type: string | null; location: string | null };

/**
 * Fill in a checklist (10 December 2026). Filling one in lived only inside a machine's page
 * (/machines/[id]/checklists/new) and on its QR sticker, and the founder could not find it from
 * Checklists, which only listed templates. This is the way in from there and from a driver's
 * home: pick the vehicle or machine, then the checklist (preset when you came from a template).
 * A template for one type of machine lists only machines of that type.
 */
export default async function FillChecklistPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const profile = await requireRole(["owner", "manager", "mechanic", "workshop", "operator"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const templateId = sp.template && isUuid(sp.template) ? sp.template : null;
  const supabase = await createClient();

  const found = templateId
    ? (must(
        await supabase.from("checklist_templates").select("id, name, machine_type, farm_id, workshop_id, accepted_at").eq("id", templateId).is("deleted_at", null).maybeSingle(),
        "checklist-fill:template",
      ) as { id: string; name: string; machine_type: string | null; farm_id: string | null; workshop_id: string | null; accepted_at: string | null } | null)
    : null;
  // A partner's checklist the business has not accepted is the partner's (20261216110000).
  const template = found && usableBy([found], profile.role === "workshop" ? profile.workshop_id : null).length > 0 ? found : null;

  const farmId = profile.role === "workshop" ? null : await currentFarmId(profile);
  let q = supabase
    .from("machines")
    .select("id, name, type, location")
    .is("deleted_at", null)
    .not("status", "in", "(retired,sold)")
    .order("name")
    .limit(500);
  if (farmId) q = q.eq("farm_id", farmId);
  // A business's checklist is filled in on that business's machines (a partner reaches several).
  else if (template?.farm_id) q = q.eq("farm_id", template.farm_id);
  const all = (must(await q, "checklist-fill:machines") ?? []) as Machine[];
  const machines = template?.machine_type ? all.filter((m) => m.type === template.machine_type) : all;
  const suffix = template ? `?template=${template.id}` : "";

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={template ? t("checklists.fillTitleFor", locale).replace("{name}", template.name) : t("checklists.fillTitle", locale)}
        lead={t("checklists.fillLead", locale)}
        back={{ href: "/checklists", label: t("checklists.title", locale) }}
      />
      {machines.length === 0 ? (
        <Card>
          <EmptyState
            title={t("checklists.fillNone", locale)}
            hint={template?.machine_type ? t("checklists.fillNoneType", locale).replace("{type}", typeLabel(template.machine_type, locale)) : undefined}
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {machines.map((m) => (
            <li key={m.id}>
              <Link
                href={`/machines/${m.id}/checklists/new${suffix}`}
                className="focus-ring flex min-h-[56px] flex-col justify-center rounded-xl border border-sand-200 bg-surface px-4 py-3 hover:border-brand-300 hover:bg-brand-tint/40"
              >
                <span className="font-medium text-sand-900">{m.name}</span>
                <span className="text-xs text-sand-500">
                  {[m.type ? typeLabel(m.type, locale) : null, m.location].filter(Boolean).join(" · ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
