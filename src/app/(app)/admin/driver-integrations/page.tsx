import { requireRole } from "@/lib/auth";
import { mustAll } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { PlusIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RowFacts, RowHead } from "@/components/ui/row-head";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConnectionForm, type Connection } from "./connection-form";
import { linkDevice } from "./actions";

const HERE = "/admin/driver-integrations";
type Linked = { id: string; connection_id: string; external_id: string; machine_id: string | null; driver_id: string | null };
type Named = { id: string; name: string };

export default async function DriverIntegrations({
  searchParams,
}: {
  searchParams: Promise<{ farm?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const db = await createClient();
  const first = await Promise.all([
    readAll<Named>(() => db.from("farms").select("id,name").is("deleted_at", null).order("name")),
    readAll<Connection & { farm_id: string }>(() => db.from("driver_connections").select("id,name,kind,active,quote_reference,farm_id").order("name")),
  ]);
  mustAll(first, "admin-integrations:list");
  const farms = first[0].data ?? [];
  const everywhere = first[1].data ?? [];
  const farm = farms.find((f) => f.id === sp.farm);

  const state = (active: boolean) => active
    ? <StatusBadge tone="ok" shape="check" label={t("driving.connectionOn", locale)} />
    : <StatusBadge tone="warning" shape="half" label={t("driving.connectionOff", locale)} />;

  if (!farm) {
    const withOne = farms.filter((f) => everywhere.some((c) => c.farm_id === f.id));
    return (
      <PageContainer>
        <PageHeader title={t("driving.integrations", locale)} lead={t("driving.staffHint", locale)} locale={locale} />
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-56 sm:max-w-sm">
            <Field label={t("driving.farm", locale)} htmlFor="integration-farm" required>
              <Select id="integration-farm" name="farm" defaultValue="" required>
                <option value="">{t("driving.chooseFarm", locale)}</option>
                {farms.map((f) => <option value={f.id} key={f.id}>{f.name}</option>)}
              </Select>
            </Field>
          </div>
          <SubmitButton>{t("driving.openFarm", locale)}</SubmitButton>
        </form>
        {withOne.length === 0 ? (
          <EmptyState title={t("driving.noConnections", locale)} hint={t("driving.noConnectionsHint", locale)} />
        ) : (
          <section className="flex flex-col gap-3">
            <ListHeading count={withOne.length}>{t("driving.withConnections", locale)}</ListHeading>
            <RowList>
              {withOne.map((f) => {
                const own = everywhere.filter((c) => c.farm_id === f.id);
                return (
                  <LinkRow
                    key={f.id}
                    href={`${HERE}?farm=${f.id}`}
                    title={f.name}
                    sub={own.map((c) => c.name).join(", ")}
                    badges={state(own.every((c) => c.active))}
                  />
                );
              })}
            </RowList>
          </section>
        )}
      </PageContainer>
    );
  }

  const results = await Promise.all([
    readAll<Linked>(() => db.from("driver_device_links").select("id,connection_id,external_id,machine_id,driver_id").eq("farm_id", farm.id).order("external_id")),
    readAll<Named>(() => db.from("machines").select("id,name").eq("farm_id", farm.id).is("deleted_at", null).order("name")),
    db.rpc("driving_people", { p_farm: farm.id }),
  ]);
  mustAll(results, "admin-integrations:farm");
  const links = results[0].data ?? [];
  const machines = results[1].data ?? [];
  const drivers = (results[2].data ?? []) as Named[];
  const connections = everywhere.filter((c) => c.farm_id === farm.id);
  const add = (
    <DialogForm trigger={t("driving.addConnection", locale)} triggerIcon={<PlusIcon />} title={t("driving.addConnection", locale)} description={farm.name} closeLabel={t("ui.close", locale)}>
      <ConnectionForm farm={farm.id} locale={locale} />
    </DialogForm>
  );

  return (
    <PageContainer>
      <PageHeader title={farm.name} lead={t("driving.staffHint", locale)} locale={locale} back={{ href: HERE, label: t("driving.integrations", locale) }} actions={add} />
      <Flash tone="error" message={sp.error ? t("driving.connectionError", locale) : undefined} />
      <Flash tone="success" message={sp.saved ? t("driving.saved", locale) : undefined} />
      {connections.length === 0 ? <EmptyState title={t("driving.noConnectionsHere", locale)} hint={t("driving.noConnectionsHint", locale)} /> : null}
      {connections.map((c) => {
        const own = links.filter((l) => l.connection_id === c.id);
        return (
          <Card key={c.id}>
            <RowHead badges={state(c.active)}>
              <h2 className="break-words font-semibold text-ink">{c.name}</h2>
              <p className="mt-0.5 text-sm text-ink-muted">{t(`driving.kinds.${c.kind}`, locale)}</p>
            </RowHead>
            <RowFacts items={[{ label: t("driving.quote", locale), value: c.quote_reference ?? t("customFields.noValue", locale) }]} />
            <h3 className="mt-4 text-sm font-semibold text-ink">{t("driving.devices", locale)}</h3>
            {own.length === 0 ? (
              <p className="mt-1 text-sm text-ink-muted">{t("driving.noDevices", locale)}</p>
            ) : (
              <ul className="mt-1 divide-y divide-edge-soft">
                {own.map((l) => (
                  <li key={l.id} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
                    <span className="min-w-0 break-all text-ink-muted">{l.external_id}</span>
                    <span className="min-w-0 break-words font-medium text-ink">
                      {(l.machine_id ? machines.find((m) => m.id === l.machine_id)?.name : drivers.find((d) => d.id === l.driver_id)?.name) ?? t("driving.removedSince", locale)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <DialogForm trigger={t("driving.link", locale)} triggerSize="sm" title={t("driving.link", locale)} description={c.name} closeLabel={t("ui.close", locale)}>
                <form action={linkDevice}>
                  <input type="hidden" name="farm" value={farm.id} />
                  <input type="hidden" name="connection" value={c.id} />
                  <DialogFields>
                    <Field label={t("driving.externalId", locale)} htmlFor={`${c.id}-external`} hint={t("driving.linkHint", locale)} required className="sm:col-span-2">
                      <Input id={`${c.id}-external`} name="external" required maxLength={200} autoComplete="off" />
                    </Field>
                    <Field label={t("driving.vehicle", locale)} htmlFor={`${c.id}-machine`}>
                      <Select id={`${c.id}-machine`} name="machine">
                        <option value="">{t("driving.choose", locale)}</option>
                        {machines.map((m) => <option value={m.id} key={m.id}>{m.name}</option>)}
                      </Select>
                    </Field>
                    <Field label={t("driving.driver", locale)} htmlFor={`${c.id}-driver`}>
                      <Select id={`${c.id}-driver`} name="driver">
                        <option value="">{t("driving.choose", locale)}</option>
                        {drivers.map((d) => <option value={d.id} key={d.id}>{d.name}</option>)}
                      </Select>
                    </Field>
                  </DialogFields>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton>{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
              <DialogForm trigger={t("driving.configure", locale)} triggerVariant="secondary" triggerSize="sm" title={c.name} closeLabel={t("ui.close", locale)}>
                <ConnectionForm farm={farm.id} connection={c} locale={locale} />
              </DialogForm>
            </div>
          </Card>
        );
      })}
    </PageContainer>
  );
}
