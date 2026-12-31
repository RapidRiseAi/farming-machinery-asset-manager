import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";
import { formatNotification } from "@/lib/notifications/format";
import { NUDGE_KINDS, nudgeTemplate, type NudgeKind } from "@/lib/nudges";

import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

type Flag = { key: string; released: boolean };
type Access = { key: string };
type Preview = {
  farm_id: string; farm_name: string; is_test: boolean; kind: NudgeKind; subject: string;
  payload: Record<string, unknown>; switched_on: boolean;
};
type Sent = { id: string; farm_id: string; kind: NudgeKind; subject: string; sent_at: string; owners: number };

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
  const testBadge = <Badge tone="warning">{t("adminNudges.test", locale)}</Badge>;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminNudges.title", locale)}
        lead={t("adminNudges.lead", locale)}
        actions={
          <Link href="/admin/features" className={buttonVariants({ variant: "secondary" })}>
            {t("adminNudges.switchLink", locale)}
          </Link>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("adminNudges.kindsTitle", locale)}</CardTitle>
        </CardHeader>
        <ul className="flex flex-col divide-y divide-sand-100">
          {NUDGE_KINDS.map((k) => {
            const key = nudgeTemplate(k);
            const released = flags.get(key) === true;
            const on = testers[key] ?? 0;
            return (
              <li key={k} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-sand-900">{kindLabel(k)}</h3>
                  <Badge tone={released ? "ok" : "warning"}>
                    {released
                      ? t("adminNudges.released", locale)
                      : on > 0
                        ? t("adminNudges.testingOn", locale).replace("{n}", num(on, 0))
                        : t("adminNudges.testing", locale)}
                  </Badge>
                </div>
                <p className="text-sm text-sand-600">{t(`adminNudges.when_${k}`, locale)}</p>
                <p className="rounded-lg bg-sand-50 p-3 text-sm text-sand-800">
                  <span className="font-medium">{t("adminNudges.example", locale)}: </span>
                  {formatNotification(key, EXAMPLE[k], locale)}
                </p>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card flush>
        <div className="p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("adminNudges.previewTitle", locale)}</h2>
          <p className="mt-1 text-sm text-sand-600">{t("adminNudges.previewLead", locale)}</p>
        </div>
        {preview.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-sand-600 sm:px-5 sm:pb-5">{t("adminNudges.previewNone", locale)}</p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminNudges.colBusiness", locale)}</Th>
                <Th>{t("adminNudges.colTip", locale)}</Th>
                <Th>{t("adminNudges.colGoes", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {preview.map((p) => (
                <Tr key={p.farm_id}>
                  <Td label={t("adminNudges.colBusiness", locale)}>
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/farms/${p.farm_id}`} className="text-brand-ink underline">{p.farm_name}</Link>
                      {p.is_test ? testBadge : null}
                    </span>
                  </Td>
                  <Td label={t("adminNudges.colTip", locale)}>
                    <span className="block font-medium text-sand-900">{kindLabel(p.kind)}</span>
                    <span className="block text-sm text-sand-600">{formatNotification(nudgeTemplate(p.kind), p.payload ?? {}, locale)}</span>
                  </Td>
                  <Td label={t("adminNudges.colGoes", locale)}>
                    <Badge tone={p.switched_on ? "ok" : "neutral"}>
                      {p.switched_on ? t("adminNudges.yes", locale) : t("adminNudges.noSwitchedOff", locale)}
                    </Badge>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </Card>

      <Card flush>
        <div className="p-4 sm:p-5">
          <h2 className="text-lg font-semibold text-sand-900">{t("adminNudges.sentTitle", locale)}</h2>
        </div>
        {sent.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-sand-600 sm:px-5 sm:pb-5">{t("adminNudges.sentNone", locale)}</p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminNudges.colBusiness", locale)}</Th>
                <Th>{t("adminNudges.colTip", locale)}</Th>
                <Th className="text-right">{t("adminNudges.colOwners", locale)}</Th>
                <Th className="text-right">{t("adminNudges.colWhen", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {sent.map((s) => {
                const f = farm.get(s.farm_id);
                return (
                  <Tr key={s.id}>
                    <Td label={t("adminNudges.colBusiness", locale)}>
                      <span className="flex flex-wrap items-center gap-2">
                        <Link href={`/admin/farms/${s.farm_id}`} className="text-brand-ink underline">{f?.name ?? s.farm_id}</Link>
                        {f?.is_test ? testBadge : null}
                      </span>
                    </Td>
                    <Td label={t("adminNudges.colTip", locale)}>
                      <span className="block font-medium text-sand-900">{kindLabel(s.kind)}</span>
                      <span className="block text-sm text-sand-600">{s.subject}</span>
                    </Td>
                    <Td label={t("adminNudges.colOwners", locale)} className="text-right">{num(s.owners, 0)}</Td>
                    <Td label={t("adminNudges.colWhen", locale)} className="text-right">{dateTime(s.sent_at, locale)}</Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        )}
      </Card>
    </PageContainer>
  );
}
