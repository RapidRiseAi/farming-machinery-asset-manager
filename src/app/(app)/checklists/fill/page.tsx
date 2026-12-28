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
import { ChevronRightIcon } from "@/components/ui/icons";
import { SearchField } from "@/components/ui/search-field";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

/** A list this long gets a search box; a shorter one is quicker to read. */
const SEARCH_FROM = 8;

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
  searchParams: Promise<{ template?: string; q?: string }>;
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
  const fitting = template?.machine_type ? all.filter((m) => m.type === template.machine_type) : all;
  const query = (sp.q ?? "").trim().toLocaleLowerCase();
  const machines = query
    ? fitting.filter((m) => [m.name, m.location, m.type ? typeLabel(m.type, locale) : null].some((v) => v?.toLocaleLowerCase().includes(query)))
    : fitting;
  const suffix = template ? `?template=${template.id}` : "";

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={template ? t("checklists.fillTitleFor", locale).replace("{name}", template.name) : t("checklists.fillTitle", locale)}
        lead={t("checklists.fillLead", locale)}
        back={{ href: "/checklists", label: t("checklists.title", locale) }}
      />
      {fitting.length > SEARCH_FROM ? (
        <SearchField
          label={t("checklists.fillSearch", locale)}
          clearLabel={t("common.clearSearch", locale)}
          defaultValue={sp.q}
          keep={{ template: template?.id }}
        />
      ) : null}
      {fitting.length > 0 && machines.length === 0 ? (
        <Card>
          <EmptyState title={t("checklists.fillNoMatch", locale)} />
        </Card>
      ) : machines.length === 0 ? (
        <Card>
          <EmptyState
            title={t("checklists.fillNone", locale)}
            hint={template?.machine_type ? t("checklists.fillNoneType", locale).replace("{type}", typeLabel(template.machine_type, locale)) : undefined}
          />
        </Card>
      ) : (
        <Card flush>
          <ul className="divide-y divide-sand-200">
            {machines.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/machines/${m.id}/checklists/new${suffix}`}
                  className="focus-ring flex min-h-[60px] items-center gap-3 px-4 py-3 hover:bg-surface-hover sm:px-5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">{m.name}</span>
                    <span className="block text-sm text-ink-muted">
                      {[m.type ? typeLabel(m.type, locale) : null, m.location].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ChevronRightIcon className="shrink-0 text-base text-ink-subtle" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </PageContainer>
  );
}
