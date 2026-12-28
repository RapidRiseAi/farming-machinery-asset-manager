import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { EmailText } from "@/components/ui/email-text";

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
  const farmIds = [...new Set(changes.map((c) => c.farm_id ?? c.about_farm_id).filter((x): x is string => !!x))];
  const farmNames = farmIds.length
    ? new Map((((await supabase.from("farms").select("id, name").in("id", farmIds)).data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]))
    : new Map<string, string>();
  const nameOf = new Map(accounts.map((a) => [a.user_id, a.name]));

  return (
    <PageContainer size="wide">
      <PageHeader title={t("adminSecurity.title", locale)} lead={t("adminSecurity.lead", locale)} />

      <Card flush>
        <div className="p-4 pb-0 sm:p-5 sm:pb-0">
          <CardTitle>{t("adminSecurity.accountsTitle", locale)}</CardTitle>
          <p className="mt-1 text-sm text-sand-600">{t("adminSecurity.accountsNote", locale)}</p>
        </div>
        <Table stacked>
          <Thead>
            <Tr>
              <Th>{t("adminSecurity.name", locale)}</Th>
              <Th>{t("adminSecurity.email", locale)}</Th>
              <Th>{t("adminSecurity.twoStep", locale)}</Th>
              <Th className="text-right">{t("adminSecurity.lastSignIn", locale)}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {accounts.map((a) => (
              <Tr key={a.user_id}>
                <Td label={t("adminSecurity.name", locale)} className="font-medium">
                  {a.name}
                  {a.is_test ? <Badge className="ml-2">Test</Badge> : null}
                  {!a.active ? <Badge className="ml-2" tone="warning">Off</Badge> : null}
                </Td>
                <Td label={t("adminSecurity.email", locale)} wide className="text-ink-muted">{a.email ? <EmailText value={a.email} /> : "-"}</Td>
                <Td label={t("adminSecurity.twoStep", locale)}>
                  {a.two_step === null ? (
                    <Badge tone="neutral">{t("adminSecurity.unknown", locale)}</Badge>
                  ) : a.two_step ? (
                    <Badge tone="ok">{t("adminSecurity.yes", locale)}</Badge>
                  ) : (
                    <Badge tone="danger">{t("adminSecurity.no", locale)}</Badge>
                  )}
                </Td>
                <Td label={t("adminSecurity.lastSignIn", locale)} className="text-right text-sand-600">{a.last_sign_in ? dateTime(a.last_sign_in, locale) : t("adminSecurity.never", locale)}</Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("adminSecurity.changesTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="mb-3 text-xs text-sand-500">{t("adminSecurity.changesNote", locale)}</p>
        {changes.length === 0 ? (
          <p className="text-sm text-sand-600">{t("adminSecurity.changesEmpty", locale)}</p>
        ) : (
          <ul className="divide-y divide-sand-200 text-sm">
            {changes.map((c) => {
              const farm = c.farm_id ?? c.about_farm_id;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="text-sand-500">{dateTime(c.at, locale)}</span>
                  <span className="font-medium text-sand-900">{nameOf.get(c.user_id) ?? "-"}</span>
                  <span className="text-sand-700">{c.action} · {c.entity}</span>
                  {farm ? <span className="text-sand-500">{farmNames.get(farm) ?? farm.slice(0, 8)}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("adminSecurity.testTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="mb-3 text-xs text-sand-500">{t("adminSecurity.testNote", locale)}</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="font-medium text-sand-900">{t("adminSecurity.testFarms", locale)}</dt>
            <dd className="text-sand-700">{testFarms.length ? testFarms.map((f) => f.name).join(", ") : t("adminSecurity.none", locale)}</dd>
          </div>
          <div>
            <dt className="font-medium text-sand-900">{t("adminSecurity.testPartners", locale)}</dt>
            <dd className="text-sand-700">{testShops.length ? testShops.map((w) => w.trading_name || w.name).join(", ") : t("adminSecurity.none", locale)}</dd>
          </div>
          <div>
            <dt className="font-medium text-sand-900">{t("adminSecurity.testPeople", locale)}</dt>
            <dd className="text-sand-700">{num(testPeople)}</dd>
          </div>
        </dl>
      </Card>
    </PageContainer>
  );
}
