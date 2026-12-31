import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { t, type Lang } from "@/lib/i18n";
import { dateTime, num, shortDate } from "@/lib/format";
import { formatNotification } from "@/lib/notifications/format";
import { NUDGE_KINDS, nudgeTemplate, type NudgeKind } from "@/lib/nudges";

import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { LinkRow } from "@/components/ui/link-row";
import { ShowMore } from "@/components/ui/show-more";
import { keepWords } from "@/components/ui/keep-words";
import { SettingsIcon } from "@/components/ui/icons";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

type Flag = { key: string; released: boolean };
type Access = { key: string };
type Preview = {
  farm_id: string; farm_name: string; is_test: boolean; kind: NudgeKind; subject: string;
  payload: Record<string, unknown>; switched_on: boolean;
};
type Sent = { id: string; farm_id: string; kind: NudgeKind; subject: string; sent_at: string; owners: number };

const ROWS = "-mx-4 divide-y divide-edge-soft border-t border-edge-soft sm:-mx-5";

/**
 * What a tip that went out said. Only what it was about is kept (`farm_nudges.subject`): a set-up step, the day a trial
 * ends, the last day something was recorded, a feature. The list read "step3" (31 Dec 2026).
 */
function sentTip(s: Pick<Sent, "kind" | "subject">, locale: Lang): string {
  if (s.kind === "quiet" && s.subject !== "never") return t("adminNudges.quietSince", locale).replace("{date}", shortDate(s.subject, locale));
  const about = { trial_ending: { ends_on: s.subject }, setup: { step: s.subject }, quiet: {}, unused_feature: { feature: s.subject } }[s.kind];
  return formatNotification(nudgeTemplate(s.kind), about, locale);
}

const NUDGE_KEYS = NUDGE_KINDS.map(nudgeTemplate);

/** One made-up tip of each kind, so the wording can be judged here before it reaches anyone. */
const EXAMPLE: Record<NudgeKind, Record<string, unknown>> = {
  trial_ending: { ends_on: "2027-01-15" },
  setup: { step: "step2" },
  quiet: { days: 16 },
  unused_feature: { feature: "fuel" },
};

/**
 * Customer nudges (20261210120000), for Rapid Rise: the four kinds with whether each is on, a
 * worked example of each, who would get one tonight, and what went out. The switches themselves
 * are feature flags (nudge_<kind>) on /admin/features, where a kind is tried on chosen businesses
 * and then released. Reading the preview changes nothing.
 */
export default async function AdminNudgesPage() {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const supabase = await createClient();

  const results = await Promise.all([
    supabase.from("feature_flags").select("key, released").in("key", NUDGE_KEYS),
    supabase.from("farm_feature_access").select("key").in("key", NUDGE_KEYS),
    supabase.rpc("admin_nudge_preview"),
    supabase.from("farm_nudges").select("id, farm_id, kind, subject, sent_at, owners").order("sent_at", { ascending: false }).limit(200),
  ]);
  mustAll(results, "admin-nudges:reads");
  const flags = new Map(((results[0].data ?? []) as Flag[]).map((f) => [f.key, f.released]));
  const testers = ((results[1].data ?? []) as Access[]).reduce<Record<string, number>>(
    (acc, a) => ({ ...acc, [a.key]: (acc[a.key] ?? 0) + 1 }),
    {},
  );
  const preview = (results[2].data ?? []) as Preview[];
  const sent = (results[3].data ?? []) as Sent[];

  const farmIds = [...new Set(sent.map((s) => s.farm_id))];
  const names = farmIds.length
    ? await supabase.from("farms").select("id, name, is_test").in("id", farmIds)
    : { data: [], error: null };
  mustAll([names], "admin-nudges:names");
  const farm = new Map(((names.data ?? []) as { id: string; name: string; is_test: boolean }[]).map((f) => [f.id, f]));

  const kindLabel = (k: NudgeKind) => t(`adminNudges.kind_${k}`, locale);
  const testBadge = <Badge>{t("adminNudges.test", locale)}</Badge>;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminNudges.title", locale)}
        lead={t("adminNudges.lead", locale)}
        actions={
          <Link href="/admin/features" className={buttonVariants({ variant: "secondary" })}>
            <SettingsIcon /> {t("adminNudges.switchLink", locale)}
          </Link>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("adminNudges.kindsTitle", locale)}</CardTitle>
        </CardHeader>
        <ul className="-mb-1 flex flex-col divide-y divide-edge-soft">
          {NUDGE_KINDS.map((k) => {
            const key = nudgeTemplate(k);
            const released = flags.get(key) === true;
            const on = testers[key] ?? 0;
            return (
              <li key={k} className="flex flex-col gap-1.5 py-3.5 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-ink">{kindLabel(k)}</h3>
                  <StatusBadge
                    tone={released ? "ok" : "warning"} shape={released ? "check" : "half"}
                    label={released
                      ? t("adminNudges.released", locale)
                      : on > 0
                        ? t("adminNudges.testingOn", locale).replace("{n}", num(on, 0))
                        : t("adminNudges.testing", locale)}
                  />
                </div>
                <p className="text-sm text-ink-muted">{keepWords(t(`adminNudges.when_${k}`, locale))}</p>
                <p className="mt-0.5 rounded-xl bg-surface-sunken p-3 text-sm text-ink">
                  <span className="font-medium">{t("adminNudges.example", locale)}: </span>
                  {formatNotification(key, EXAMPLE[k], locale)}
                </p>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminNudges.previewTitle", locale)}</CardTitle></CardHeader>
        {preview.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminNudges.previewNone", locale)}</p>
        ) : (
          <>
            <p className="mb-3 text-sm text-ink-muted">{t("adminNudges.previewLead", locale)}</p>
            <ShowMore
              more={preview.length > 5} label={t("adminNudges.showAll", locale).replace("{n}", num(preview.length))}
              region={t("adminNudges.previewTitle", locale)} className={ROWS}
            >
              {preview.map((p) => (
                <LinkRow
                  key={p.farm_id}
                  href={`/admin/farms/${p.farm_id}`}
                  title={p.farm_name}
                  sub={formatNotification(nudgeTemplate(p.kind), p.payload ?? {}, locale)}
                  meta={kindLabel(p.kind)}
                  badges={
                    <>
                      <StatusBadge tone={p.switched_on ? "ok" : "neutral"} shape={p.switched_on ? "check" : "dash"} label={t(p.switched_on ? "adminNudges.goesTonight" : "adminNudges.stays", locale)} />
                      {p.is_test ? testBadge : null}
                    </>
                  }
                />
              ))}
            </ShowMore>
          </>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("adminNudges.sentTitle", locale)}</CardTitle></CardHeader>
        {sent.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("adminNudges.sentNone", locale)}</p>
        ) : (
          <ShowMore
            more={sent.length > 5} label={t("adminNudges.showAll", locale).replace("{n}", num(sent.length))}
            region={t("adminNudges.sentTitle", locale)} className={ROWS}
          >
            {sent.map((s) => {
              const f = farm.get(s.farm_id);
              return (
                <LinkRow
                  key={s.id}
                  href={`/admin/farms/${s.farm_id}`}
                  title={f?.name ?? s.farm_id.slice(0, 8)}
                  sub={sentTip(s, locale)}
                  meta={[kindLabel(s.kind), s.owners === 1 ? t("adminNudges.ownerOne", locale) : t("adminNudges.owners", locale).replace("{n}", num(s.owners, 0)), dateTime(s.sent_at, locale)].join(" · ")}
                  badges={f?.is_test ? testBadge : null}
                />
              );
            })}
          </ShowMore>
        )}
      </Card>
    </PageContainer>
  );
}
