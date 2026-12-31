import { shownNumber } from "@/lib/partner-docs";
import { redirect } from "next/navigation";
import { requireProfileHere, currentFarmId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { dateTime } from "@/lib/format";
import { Stat, StatGrid } from "@/components/ui/stat";
import { AllClear } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { must, soft } from "@/lib/supabase/must";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  document_id: string;
  version: number;
  reason: string;
  total_cents_before: number;
  total_cents_after: number | null;
  edited_at: string;
  edited_by: string | null;
};

/**
 * Every correction ever made, across every document, its own section, as asked for.
 *
 * The per-document history answers "what happened to THIS invoice". This answers the
 * other question, the one an owner asks when they are not looking at anything in
 * particular: has anyone been quietly changing numbers? So it is ordered by when, not by
 * document, and it leads with the movement rather than the reason, a run of corrections
 * that all reduce a total is a pattern you want to see at a glance.
 *
 * It reads `partner_document_revisions`, which is append-only (0420): UPDATE and DELETE
 * are refused by trigger as well as by RLS, so what is on this page cannot be tidied up
 * afterwards by the person who did it.
 *
 * Visible to the partner for their own documents, and to a farm for documents raised
 * against them, the same rule the documents themselves follow, because a customer being
 * able to see how their invoice changed is the point.
 */
export default async function CorrectionsPage() {
  const profile = await requireProfileHere();
  if (profile.role === "operator") redirect("/driver?denied=1");
  const locale = profile.lang;

  const supabase = await createClient();
  const changes = supabase
    .from("partner_document_revisions")
    .select("id, document_id, version, reason, total_cents_before, total_cents_after, edited_at, edited_by")
    .order("edited_at", { ascending: false })
    .limit(200);
  // The farm in use, as the documents themselves; a contractor sees their own, whoever they billed.
  const farmId = profile.role === "workshop" ? null : await currentFarmId(profile);
  // A failed read is the error screen, never "no corrections": that is the reassuring answer
  // this page exists to check.
  const data = must(await (farmId ? changes.eq("farm_id", farmId) : changes), "corrections:list");

  const rows = (data ?? []) as Row[];

  // Name the documents and the people. Two lookups, only when there is anything to show.
  const docIds = [...new Set(rows.map((r) => r.document_id))];
  const editorIds = [...new Set(rows.map((r) => r.edited_by).filter((v): v is string => !!v))];
  const [docsResult, editorsResult] = await Promise.all([
    docIds.length
      ? supabase.from("partner_documents").select("id, number, kind, bill_to_name").in("id", docIds)
      : Promise.resolve({ data: [], error: null }),
    editorIds.length
      ? supabase.from("users").select("id, name").in("id", editorIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  // Without the documents every row would say "unknown document", which is a claim; the
  // editor's name is only a label beside the time.
  const docs = must(docsResult, "corrections:documents");
  const editors = soft(editorsResult, "corrections:editors");
  const docById = new Map(
    ((docs ?? []) as { id: string; number: string; kind: string; bill_to_name: string | null }[])
      .map((d) => [d.id, d]),
  );
  const nameById = new Map(((editors ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name]));

  const reduced = rows.filter((r) => r.total_cents_after != null && r.total_cents_after < r.total_cents_before);
  const raised = rows.filter((r) => r.total_cents_after != null && r.total_cents_after > r.total_cents_before);

  return (
    <PageContainer>
      <PageHeader
        title={t("corrections.title", locale)}
        lead={t("corrections.tagline", locale)}
        infoKey="corrections"
        locale={locale}
        back={{ href: "/documents", label: t("doc.title", locale) }}
      />

      {rows.length === 0 ? (
        <AllClear title={t("corrections.emptyTitle", locale)} hint={t("corrections.emptyBody", locale)} />
      ) : (
        <>
        <StatGrid columns={2}>
          <Stat size="md" label={t("corrections.reduced", locale)} value={reduced.length} tone={reduced.length > 0 ? "due" : "default"} />
          <Stat size="md" label={t("corrections.raised", locale)} value={raised.length} />
        </StatGrid>
        <section aria-labelledby="corrections-all" className="flex flex-col gap-3">
          <ListHeading id="corrections-all" count={rows.length}>{t("corrections.everyChange", locale)}</ListHeading>
          <RowList>
            {rows.map((r) => {
              const doc = docById.get(r.document_id);
              const before = r.total_cents_before;
              const after = r.total_cents_after ?? before;
              const who = r.edited_by ? nameById.get(r.edited_by) : null;
              return (
                <LinkRow
                  key={r.id}
                  href={doc ? `/documents/${r.document_id}?from=/documents/corrections` : undefined}
                  title={[doc ? shownNumber(doc.number, t("doc.unnumberedShort", locale)) : t("corrections.unknownDoc", locale), doc?.bill_to_name].filter(Boolean).join(" · ")}
                  figure={<span className={after < before ? "text-status-due" : undefined}>{rands(after)}</span>}
                  figureNote={after === before ? t("corrections.sameAmount", locale) : t("corrections.was", locale).replace("{amount}", rands(before))}
                  sub={r.reason}
                  meta={[dateTime(r.edited_at, locale), who, t("revise.versionN", locale).replace("{n}", String(r.version))].filter(Boolean).join(" · ")}
                />
              );
            })}
          </RowList>
        </section>
        </>
      )}
    </PageContainer>
  );
}
