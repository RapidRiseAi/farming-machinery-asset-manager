import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ChecklistTemplateBuilder } from "@/components/checklists/template-builder";

export default async function NewChecklistTemplatePage() {
  const profile = await requireRole(["owner", "manager", "mechanic", "rr_admin", "workshop"]);
  const locale = profile.lang;
  const isGlobal = profile.role === "rr_admin";
  const isPartner = profile.role === "workshop";
  // A partner writes a checklist for one of the businesses it works for (20261216110000): the
  // ones its own session can read, which are the businesses it still reaches.
  const partnerFarms = isPartner
    ? ((must(
        await createClient().then((db) => db.from("farms").select("id, name").is("deleted_at", null).order("name").limit(200)),
        "checklist-new:partner-farms",
      ) ?? []) as { id: string; name: string }[])
    : undefined;

  return (
    <PageContainer>
      <PageHeader
        title={t("checklists.newTemplate", locale)}
        lead={isPartner ? t("checklists.partnerBuilderHint", locale) : t("checklists.builderHint", locale)}
        back={{ href: "/checklists", label: t("checklists.title", locale) }}
      />
      <Card>
        {partnerFarms && partnerFarms.length === 0 ? (
          <EmptyState title={t("checklists.partnerNoBusiness", locale)} />
        ) : (
          <ChecklistTemplateBuilder mode="create" locale={locale} isGlobal={isGlobal} partnerFarms={partnerFarms} />
        )}
      </Card>
    </PageContainer>
  );
}
