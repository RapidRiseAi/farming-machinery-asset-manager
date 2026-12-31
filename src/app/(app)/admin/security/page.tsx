import { requireRole } from "@/lib/auth";
import { changeWords, inRuns } from "@/lib/admin/change-words";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { readByIds } from "@/lib/supabase/read-all";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";

import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmailText } from "@/components/ui/email-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

type Account = { user_id: string; name: string; email: string | null; is_test: boolean; active: boolean; two_step: boolean | null; last_sign_in: string | null };
type Change = { id: number; at: string; entity: string; action: string; farm_id: string | null; about_farm_id: string | null; user_id: string };

/**
 * Security (9 December 2026): who holds Rapid Rise's keys and whether each has two-step
 * (public.admin_security_people, 20261209240000), the newest changes those accounts made (the
 * audit log, which Rapid Rise reads in full), and the test accounts kept out of every total.
 */
export default async function AdminSecurityPage() {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const supabase = await createClient();

  const accounts = ((must(await supabase.rpc("admin_security_people"), "admin-security:accounts") ?? []) as Account[]);
  const adminIds = accounts.map((a) => a.user_id);
  const results = await Promise.all([
    adminIds.length
      ? supabase.from("audit_log").select("id, at, entity, action, farm_id, about_farm_id, user_id").in("user_id", adminIds).order("at", { ascending: false }).limit(40)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("farms").select("id, name").eq("is_test", true).is("deleted_at", null).order("name"),
    supabase.from("workshops").select("id, name, trading_name").eq("is_test", true).is("deleted_at", null).order("name"),
    supabase.from("users").select("id", { count: "exact", head: true }).eq("is_test", true).is("deleted_at", null),
  ]);
  mustAll(results, "admin-security:reads");
  const changes = (results[0].data as Change[] | null) ?? [];
  const testFarms = (results[1].data as { id: string; name: string }[] | null) ?? [];
  const testShops = (results[2].data as { id: string; name: string; trading_name: string | null }[] | null) ?? [];
  const testPeople = results[3].count ?? 0;

  // Names for the farms the changes were about, read by id.
  const farmOf = (c: Change) => c.farm_id ?? c.about_farm_id;
  const farmIds = changes.map(farmOf).filter((x): x is string => !!x);
  const farms = must(
    await readByIds<{ id: string; name: string }>(farmIds, (ids) => supabase.from("farms").select("id, name").in("id", ids)),
    "admin-security:names",
  ) ?? [];
  const farmNames = new Map(farms.map((f) => [f.id, f.name]));
  const nameOf = new Map(accounts.map((a) => [a.user_id, a.name]));
  const none = t("adminSecurity.none", locale);

  return (
    <PageContainer size="wide">
      <PageHeader title={t("adminSecurity.title", locale)} lead={t("adminSecurity.lead", locale)} locale={locale} />

      <section className="flex flex-col gap-3">
        <ListHeading count={accounts.length}>{t("adminSecurity.accountsTitle", locale)}</ListHeading>
        <RowList>
          {accounts.map((a) => (
            <LinkRow
              key={a.user_id}
              title={a.name}
              sub={a.email ? <EmailText value={a.email} /> : undefined}
              badges={
                <>
                  {a.two_step === null
                    ? <StatusBadge tone="neutral" shape="ring" label={t("adminSecurity.twoStepUnknown", locale)} />
                    : a.two_step
                      ? <StatusBadge tone="ok" shape="check" label={t("adminSecurity.twoStepOn", locale)} />
                      : <StatusBadge tone="danger" shape="triangle" label={t("adminSecurity.twoStepOff", locale)} />}
                  {a.is_test ? <Badge>{t("adminSecurity.test", locale)}</Badge> : null}
                  {!a.active ? <Badge tone="warning">{t("adminSecurity.off", locale)}</Badge> : null}
                </>
              }
              meta={a.last_sign_in ? t("adminSecurity.lastSignInAt", locale).replace("{when}", dateTime(a.last_sign_in, locale)) : t("adminSecurity.never", locale)}
            />
          ))}
        </RowList>
        <p className="text-xs leading-5 text-ink-muted">{t("adminSecurity.accountsNote", locale)}</p>
      </section>

      <section className="flex flex-col gap-3">
        <ListHeading>{t("adminSecurity.changesTitle", locale)}</ListHeading>
        {changes.length === 0 ? (
          <EmptyState title={t("adminSecurity.changesEmpty", locale)} />
        ) : (
          <>
            <RowList>
              {inRuns(changes, (c) => `${c.entity} ${c.action} ${c.user_id} ${farmOf(c)}`).map(({ first, times }) => {
                const farm = farmOf(first);
                const { what, did } = changeWords(first.entity, first.action, locale);
                return (
                  <LinkRow
                    key={first.id}
                    href={farm ? `/admin/farms/${farm}` : undefined}
                    title={what}
                    sub={t(farm ? "adminSecurity.changedFor" : "adminSecurity.changedBy", locale)
                      .replace("{did}", () => did)
                      .replace("{who}", () => nameOf.get(first.user_id) ?? "-")
                      .replace("{farm}", () => (farm ? farmNames.get(farm) ?? farm.slice(0, 8) : ""))}
                    meta={dateTime(first.at, locale)}
                    figure={times > 1 ? t("adminSecurity.times", locale).replace("{n}", num(times, 0)) : undefined}
                  />
                );
              })}
            </RowList>
            <p className="text-xs leading-5 text-ink-muted">{t("adminSecurity.changesNote", locale)}</p>
          </>
        )}
      </section>

      <Card>
        <CardHeader><CardTitle>{t("adminSecurity.testTitle", locale)}</CardTitle></CardHeader>
        <FactList>
          <Fact label={t("adminSecurity.testFarms", locale)} value={testFarms.map((f) => f.name).join(", ") || none} muted={testFarms.length === 0} />
          <Fact label={t("adminSecurity.testPartners", locale)} value={testShops.map((w) => w.trading_name || w.name).join(", ") || none} muted={testShops.length === 0} />
          <Fact label={t("adminSecurity.testPeople", locale)} value={num(testPeople, 0)} />
        </FactList>
        <p className="mt-3 text-xs leading-5 text-ink-muted">{t("adminSecurity.testNote", locale)}</p>
      </Card>
    </PageContainer>
  );
}
