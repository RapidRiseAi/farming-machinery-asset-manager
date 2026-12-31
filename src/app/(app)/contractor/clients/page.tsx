import { errorMessage } from "@/lib/errors";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { redirect } from "next/navigation";
import { requireProfile, homePathFor } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { num } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { GetStarted, NoMatches } from "@/components/ui/empty-state";
import { TextField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { PlusIcon } from "@/components/ui/icons";
import { SearchField } from "@/components/ui/search-field";
import { clientMatches } from "@/lib/partner-match";
import { createClientRecord } from "./actions";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { callButton } from "@/components/contact-buttons";
import { rands } from "@/lib/money";
import { readAll } from "@/lib/supabase/read-all";

/**
 * The partner's own client book (F15).
 *
 * A mechanic's customer list exists before FLEETWISE does, and most of it is not on
 * FLEETWISE at all. Until now a partner could only see farms that had already found them
 * and connected, which is fine as a growth loop and useless as a management system. This
 * is the whole book: the farms they are connected to, and everybody else, in one list.
 *
 * A client here is the partner's own record and grants them nothing. Access to a farm
 * still comes only from an active link, which only that farm can approve.
 */

type ClientRow = {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  trading_name: string | null;
  farm_id: string | null;
  link_status: string;
};

export default async function PartnerClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; removed?: string; q?: string }>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;
  const sp = await searchParams;

  const supabase = await createClient();
  const results = await Promise.all([
    // Every page of both: the API answers at most a thousand rows a request, and a client past that was not in the book.
    readAll<ClientRow>(() => supabase
      .from("partner_clients")
      .select("id, name, contact_name, phone, whatsapp, email, trading_name, farm_id, link_status")
      .is("deleted_at", null)
      .order("name")),
    readAll<{ client_id: string }>(() => supabase.from("partner_client_vehicles").select("client_id").is("deleted_at", null)),
    // Farms already connected, so the book can show which of them are not yet in it.
    supabase.from("workshop_links").select("farm_id, status, farms(id, name)").is("deleted_at", null),
    // What each of them owes: by their record here, or by their business once they are connected.
    supabase.rpc("partner_debtors", { p_workshop: profile.workshop_id }),
  ]);
  // A failed read showed an empty book, or every client with "No vehicles".
  mustAll(results, "contractor-clients:list");
  const [{ data: cData }, { data: vData }, { data: linkData }, { data: debtData }] = results;
  const owedBy = new Map<string, number>();
  for (const d of (debtData ?? []) as { farm_id: string | null; client_id: string | null; total_cents: number }[]) {
    const who = d.client_id ?? d.farm_id;
    if (who) owedBy.set(who, (owedBy.get(who) ?? 0) + Number(d.total_cents));
  }

  const allClients = cData ?? [];
  // Searched here, not in SQL: a book is hundreds of rows at most, and a phone number has
  // to match however it was typed (clientMatches).
  const q = (sp.q ?? "").trim();
  const clients = q ? allClients.filter((c) => clientMatches(c, q)) : allClients;
  const vehicleCount = new Map<string, number>();
  for (const v of vData ?? []) vehicleCount.set(v.client_id, (vehicleCount.get(v.client_id) ?? 0) + 1);

  const links = ((linkData ?? []) as unknown as {
    farm_id: string;
    status: string;
    farms: { id: string; name: string } | { id: string; name: string }[] | null;
  }[]).map((l) => ({
    farm_id: l.farm_id,
    status: l.status,
    farm: Array.isArray(l.farms) ? (l.farms[0] ?? null) : l.farms,
  }));

  // A farm that connected through the directory, before this partner ever wrote it down.
  const booked = new Set(allClients.map((c) => c.farm_id).filter(Boolean));
  const unbookedFarms = links.filter((l) => l.status === "active" && l.farm && !booked.has(l.farm_id));

  const linked = clients.filter((c) => c.farm_id);
  const waiting = clients.filter((c) => !c.farm_id && c.link_status === "requested");
  const offline = clients.filter((c) => !c.farm_id && c.link_status !== "requested");

  const row = (c: ClientRow) => {
    const n = vehicleCount.get(c.id) ?? 0;
    const owed = (owedBy.get(c.id) ?? 0) + (c.farm_id ? (owedBy.get(c.farm_id) ?? 0) : 0);
    // The registered name the invoices carry, when it is not the name the partner uses (F9, 9 Dec 2026: "Swartland
    // Vervoer" is billed as "Swartland Vervoer (Edms) Bpk").
    const registered = c.trading_name && c.trading_name.trim() !== c.name.trim() ? c.trading_name : null;
    return (
      <LinkRow
        key={c.id} href={`/contractor/clients/${c.id}`} title={c.name}
        figure={owed > 0 ? rands(owed) : undefined} figureNote={t("clients.owes", locale)}
        sub={[registered, c.contact_name].filter(Boolean).join(" · ") || undefined}
        badges={c.link_status === "declined" && !c.farm_id ? <Badge tone="warning">{t("clients.declined", locale)}</Badge> : undefined}
        meta={[
          n === 1 ? t("clients.oneVehicle", locale) : n > 0 ? t("clients.nVehicles", locale).replace("{n}", String(n)) : t("clients.noVehicles", locale),
          c.phone || c.whatsapp || c.email ? null : t("clients.noContact", locale),
        ].filter(Boolean).join(" · ")}
        aside={callButton({ name: c.name, phone: c.phone, whatsapp: c.whatsapp, locale })}
      />
    );
  };
  const groups = [
    { key: "linked", title: t("clients.onFleetWise", locale), hint: null, rows: linked },
    { key: "waiting", title: t("clients.waitingTitle", locale), hint: t("clients.waitingHint", locale), rows: waiting },
    { key: "offline", title: t("clients.everyoneElse", locale), hint: null, rows: offline },
  ].filter((g) => g.rows.length > 0);
  // Every client is in the book, so with only that one kind there is nothing to head.
  const headed = groups.some((g) => g.key !== "offline");

  return (
    <PageContainer>
      <PageHeader
        title={t("clients.title", locale)}
        lead={t("clients.lead", locale)}
        meta={allClients.length > 0 ? t("clients.countMeta", locale).replace("{n}", num(allClients.length, 0)) : undefined}
        infoKey="clients"
        locale={locale}
        actions={
          /* An eight-field "add a client" card sat under the three lists this page exists
             to show, so the client book ended in a blank form. Same treatment as the
             client's own detail screen, which was converted earlier. */
          <DialogForm
            trigger={t("clients.add", locale)}
            triggerIcon={<PlusIcon />}
            title={t("clients.addTitle", locale)}
            description={t("clients.addHint", locale)}
            closeLabel={t("ui.close", locale)}
          >
            <form action={createClientRecord} data-offline-create="client">
              <RequestIdInput action="clients:create" />
              <DialogFields>
                <div className="sm:col-span-2">
                  <TextField name="name" label={t("clients.name", locale)} required />
                </div>
                <TextField name="contact_name" label={t("clients.contactName", locale)} />
                <TextField name="phone" type="tel" label={t("clients.phone", locale)} />
                <TextField name="whatsapp" type="tel" label={t("clients.whatsapp", locale)} />
                <TextField
                  name="email"
                  type="email"
                  label={t("clients.email", locale)}
                  hint={t("clients.emailHint", locale)}
                />
                <div className="sm:col-span-2">
                  <TextareaField name="address" rows={2} label={t("clients.address", locale)} />
                </div>
                <div className="sm:col-span-2">
                  <TextareaField name="notes" rows={2} label={t("clients.notes", locale)} />
                </div>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton variant="primary" leftIcon={<PlusIcon />}>
                  {t("clients.add", locale)}
                </SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        }
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.removed ? t("clients.removed", locale) : undefined} />

      {/* Farms that connected through the directory but were never written down. Offering
          to add them keeps one list rather than two half-lists. */}
      {unbookedFarms.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("clients.alreadyConnected", locale)}</CardTitle></CardHeader>
          <p className="mb-3 text-sm text-sand-600">{t("clients.alreadyConnectedHint", locale)}</p>
          <ul className="flex flex-col divide-y divide-edge-soft">
            {unbookedFarms.map((l) => (
              <li key={l.farm_id} className="flex flex-wrap items-center gap-2 py-2.5 last:pb-0">
                <span className="min-w-0 flex-1 break-words font-medium text-ink">{l.farm?.name}</span>
                <form action={createClientRecord} data-offline-create="client">
                  <RequestIdInput action="clients:create" />
                  <input type="hidden" name="name" value={l.farm?.name ?? ""} />
                  {/* The farm id, so the new record is created CONNECTED rather than
                      filed under "everyone else". The action re-checks it against a live
                      active link before trusting it. */}
                  <input type="hidden" name="farm_id" value={l.farm_id} />
                  <SubmitButton variant="secondary" size="sm">{t("clients.addToBook", locale)}</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* Search sits on the page: it is how a book of a few hundred customers is used. */}
      {allClients.length > 0 ? (
        <SearchField
          label={t("clients.searchLabel", locale)}
          placeholder={t("clients.searchPlaceholder", locale)}
          clearLabel={t("common.clearSearch", locale)}
          defaultValue={q}
        />
      ) : null}

      {allClients.length === 0 ? (
        <GetStarted title={t("clients.emptyTitle", locale)} hint={t("clients.emptyBody", locale)} />
      ) : clients.length === 0 ? (
        <NoMatches title={t("clients.noMatch", locale).replace("{q}", () => q)} clearHref="/contractor/clients" clearLabel={t("common.clearSearch", locale)} />
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={headed ? `clients-${g.key}` : undefined} className="flex flex-col gap-3">
            {headed ? <ListHeading id={`clients-${g.key}`} count={g.rows.length}>{g.title}</ListHeading> : null}
            {g.hint ? <p className="text-sm text-ink-muted">{g.hint}</p> : null}
            <RowList>{g.rows.map(row)}</RowList>
          </section>
        ))
      )}
    </PageContainer>
  );
}
