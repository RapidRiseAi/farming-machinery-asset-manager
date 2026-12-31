import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { nudgeKindOf } from "@/lib/nudges";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { Badge } from "@/components/ui/badge";
import { DialogActions } from "@/components/ui/dialog-form";
import { DialogRow } from "@/components/ui/dialog-row";
import { SelectField } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { SubmitButton } from "@/components/ui/submit-button";
import { grantFeature, revokeFeature, setFeatureReleased } from "./actions";

/**
 * Features in testing. Internal, English-only like the rest of the RR console. Turn one on for
 * a business to try it, and release it to everyone once it has been tested.
 *
 * One row a feature, and its switches in a pop-up (31 Dec 2026, open request 48): it was a card each, every one with a
 * green "Release to everyone" that switched it on for all customers at one tap.
 */
export const dynamic = "force-dynamic";

type Flag = { key: string; released: boolean; note: string | null };
type Access = { key: string; farm_id: string };
type Business = { id: string; name: string };

const NAMES: Record<string, string> = {
  map: "Map and routes",
  general_chat: "Staff chat",
  document_extraction: "Reading papers and photos",
  manual_questions: "Questions about manuals",
  whatsapp_text: "WhatsApp questions",
  whatsapp_alerts: "WhatsApp alerts",
  whatsapp_photos: "WhatsApp photos",
  whatsapp_voice: "WhatsApp voice notes",
};

/** A feature by the name people use for it; a tip by its name on the Customer nudges page. */
function featureName(key: string): string {
  const known = Object.keys(NAMES).find((k) => k === key);
  if (known) return NAMES[known];
  const tip = nudgeKindOf(key);
  if (tip) return `Tip: ${t(`adminNudges.kind_${tip}`, "en").toLowerCase()}`;
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function AdminFeaturesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("feature_flags").select("key, released, note").order("key"),
    supabase.from("farm_feature_access").select("key, farm_id"),
    supabase.from("farms").select("id, name").is("deleted_at", null).order("name").limit(1000),
  ]);
  mustAll(results, "admin-features:page");
  const [{ data: flagData }, { data: accessData }, { data: farmData }] = results;
  const flags = ((flagData ?? []) as Flag[]).map((f) => ({ ...f, name: featureName(f.key) })).sort((a, b) => a.name.localeCompare(b.name));
  const access = (accessData ?? []) as Access[];
  const farms = (farmData ?? []) as Business[];
  const nameOf = new Map(farms.map((f) => [f.id, f.name]));
  const testing = flags.filter((f) => !f.released);
  const released = flags.filter((f) => f.released);

  const row = (flag: (typeof flags)[number]) => {
    const testers = access.filter((a) => a.key === flag.key);
    const others = farms.filter((f) => !testers.some((a) => a.farm_id === f.id));
    const names = testers.map((a) => nameOf.get(a.farm_id) ?? "A closed business");
    return (
      <DialogRow
        key={flag.key}
        title={flag.name}
        badges={
          flag.released ? <Badge tone="ok">On for everyone</Badge>
            : testers.length ? <Badge tone="info">{testers.length === 1 ? `On for ${names[0]}` : `On for ${testers.length} businesses`}</Badge>
              : <Badge tone="neutral">On for nobody</Badge>
        }
        dialogTitle={flag.name}
        description={flag.note ?? undefined}
        closeLabel={t("ui.close", "en")}
      >
        <div className="flex flex-col gap-6">
          {flag.released ? null : (
            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-ink">Being tested by</h3>
              {testers.length === 0 ? <p className="text-sm text-ink-muted">No business yet.</p> : (
                <ul className="flex flex-col divide-y divide-edge-soft">
                  {testers.map((a, i) => (
                    <li key={a.farm_id} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="min-w-0 break-words text-sm text-ink">{names[i]}</span>
                      <form action={revokeFeature}>
                        <input type="hidden" name="key" value={flag.key} />
                        <input type="hidden" name="farm_id" value={a.farm_id} />
                        <SubmitButton variant="secondary" size="sm">Turn off</SubmitButton>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
              {others.length > 0 ? (
                <form action={grantFeature} className="flex flex-col gap-3">
                  <input type="hidden" name="key" value={flag.key} />
                  <SelectField name="farm_id" id={`feature-farm-${flag.key}`} label="Turn on for a business" defaultValue="" required>
                    <option value="" disabled>Choose a business</option>
                    {others.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </SelectField>
                  <div><SubmitButton variant="secondary">Turn on</SubmitButton></div>
                </form>
              ) : null}
            </section>
          )}

          <form action={setFeatureReleased} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{flag.released ? "Take back to testing" : "Release to everyone"}</h3>
            <p className="text-sm text-ink-muted">
              {!flag.released
                ? "Every business gets it at once, the next time somebody opens the app."
                : testers.length
                  ? `Every other business loses it at once. ${names.join(", ")} keep${names.length === 1 ? "s" : ""} it.`
                  : "Every business loses it at once: no business is testing it."}
            </p>
            <input type="hidden" name="key" value={flag.key} />
            <input type="hidden" name="released" value={flag.released ? "false" : "true"} />
            <DialogActions cancelLabel={t("ui.close", "en")}>
              <SubmitButton variant={flag.released ? "danger" : "primary"}>
                {flag.released ? "Take back to testing" : "Release to everyone"}
              </SubmitButton>
            </DialogActions>
          </form>
        </div>
      </DialogRow>
    );
  };

  return (
    <PageContainer size="wide">
      <PageHeader title={t("nav.adminFeatures", "en")} lead="Try a feature on chosen businesses, then release it to everyone." />
      <Flash tone="error" message={errorMessage(sp.error, profile.lang)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", profile.lang) : undefined} />

      {testing.length ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={testing.length}>In testing</ListHeading>
          <RowList>{testing.map(row)}</RowList>
        </section>
      ) : null}
      {released.length ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={released.length}>Released to everyone</ListHeading>
          <RowList>{released.map(row)}</RowList>
        </section>
      ) : null}
    </PageContainer>
  );
}
