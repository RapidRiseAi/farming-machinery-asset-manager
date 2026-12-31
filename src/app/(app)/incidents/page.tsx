import Link from "next/link";
import { redirect } from "next/navigation";

import { currentFarmId, requireProfileHere } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { Pager, PAGE_SIZE, pageNumber, pageRange } from "@/components/ui/pager";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { enumLabel, shortDate } from "@/lib/format";
import {
  INCIDENT_COLUMNS,
  INCIDENT_KINDS,
  INCIDENT_STATUSES,
  claimOpen,
  daysWaiting,
  incidentLook,
  incidentOpen,
  CLOSED_INCIDENT_STATUSES,
  incidentOrder,
  outstandingClaimCents,
  type IncidentRow,
} from "@/lib/incidents";

import { Card, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Field } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { GetStarted } from "@/components/ui/empty-state";
import { RowFacts, RowHead } from "@/components/ui/row-head";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import {
  DialogActions,
  DialogFields,
  DialogForm,
  DialogSection,
} from "@/components/ui/dialog-form";
import { PlusIcon, TrashIcon, JobCardsIcon } from "@/components/ui/icons";

import { recordIncident, removeIncident, updateIncident } from "./actions";
import { Textarea } from "@/components/ui/textarea";
import { SelectReveals } from "@/components/ui/select-reveals";
import { addPeopleOnRecord } from "@/lib/people";
import { amountBox } from "@/lib/typed-number";
import { timeBox } from "@/lib/days";
import { teamOf } from "@/lib/team";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";

type MachineRow = { id: string; name: string; reg_no: string | null };
type JobCardRow = { id: string; machine_id: string; type: string; date_in: string | null };

/**
 * Accidents, and the insurance claim that follows one.
 *
 * == WHY IT IS NOT A FAULT ====================================================
 * A fault is "something stopped working and somebody must fix it". An accident has a SAPS
 * case number, another driver with their own insurer, an excess, and a settlement that
 * arrives months later. Kept in the notes field of a fault, none of that is ever chased.
 *
 * == THE NUMBER AT THE TOP ====================================================
 * What the insurer still owes. Only claims that are LODGED count towards it, not
 * rejected, not settled, not the ones a farm decided were below the excess, so that the
 * figure is one a person can hold up against a single letter from their broker.
 *
 * == THE MONEY IS VAT-INCLUSIVE ===============================================
 * Unlike everything else in this product. These are figures copied off an insurer's
 * letter, and a screen that re-based them would disagree with the document on every line.
 * Said in words inside the form rather than assumed.
 *
 * == WHY THE FORM IS SECTIONED, NOT JUST HIDDEN ===============================
 * Recording an accident takes twenty-two fields, and on the day of the accident six of
 * them are knowable: which vehicle, what kind, when, where, who drove, what happened. The SAPS
 * reference arrives later, the other driver's insurer later still, and the claim does
 * not exist yet. Those six are open; the rest are named sections you open when you have
 * the letter in front of you. Nothing was dropped, and an UPDATE opens the claim section
 * by default, because that is the thing somebody came to change.
 */
export default async function IncidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; page?: string }>;
}) {
  const profile = await requireProfileHere();
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = await currentFarmId(profile);
  const canManage = profile.role === "owner" || profile.role === "manager";

  const supabase = await createClient();

  // Open incidents are listed whole, however old: every figure above the list is about
  // them. Closed ones are history and page, newest first.
  const page = pageNumber(sp.page);
  const incidentsQuery = () => {
    const q = supabase.from("incidents").select(INCIDENT_COLUMNS).is("deleted_at", null);
    return farmId ? q.eq("farm_id", farmId) : q;
  };
  const closedList = `(${CLOSED_INCIDENT_STATUSES.join(",")})`;
  let machinesQ = supabase
    .from("machines")
    .select("id, name, reg_no")
    .is("deleted_at", null)
    .order("name");
  let jobCardsQ = supabase
    .from("job_cards")
    .select("id, machine_id, type, date_in")
    .is("deleted_at", null)
    .order("date_in", { ascending: false })
    .limit(200);
  if (farmId) {
    machinesQ = machinesQ.eq("farm_id", farmId);
    jobCardsQ = jobCardsQ.eq("farm_id", farmId);
  }

  const [openRes, closedRes, machinesRes, peopleRes, jobCardsRes] = await Promise.all([
    readAll(() => incidentsQuery().not("status", "in", closedList).order("occurred_at", { ascending: false })),
    incidentsQuery().in("status", [...CLOSED_INCIDENT_STATUSES]).order("occurred_at", { ascending: false }).order("id").range(...pageRange(page)),
    machinesQ,
    teamOf(supabase, farmId),
    jobCardsQ,
  ]);

  const closedRows = (closedRes.data as IncidentRow[] | null) ?? [];
  const hasOlder = closedRows.length > PAGE_SIZE;
  // A page number past the end (a bookmark, or history since deleted) goes back to the
  // first page rather than showing an empty list as if there were none.
  if (page > 1 && closedRows.length === 0) redirect("/incidents");
  const incidents = [...((openRes.data as IncidentRow[] | null) ?? []), ...closedRows.slice(0, PAGE_SIZE)]
    .sort((a, b) => incidentOrder(a, b));
  const machines = (machinesRes.data as MachineRow[] | null) ?? [];
  const people = peopleRes.data;
  const jobCards = (jobCardsRes.data as JobCardRow[] | null) ?? [];

  const machineById = new Map(machines.map((m) => [m.id, m]));
  const personName = await addPeopleOnRecord(supabase, new Map(people.map((p) => [p.id, p.name ?? ""])), incidents.map((r) => r.driver_user_id));
  const machineLabel = (id: string) => {
    const m = machineById.get(id);
    if (!m) return t("fines.unknownVehicle", locale);
    return m.reg_no ? `${m.name} · ${m.reg_no}` : m.name;
  };
  const driverText = (r: IncidentRow) =>
    (r.driver_user_id ? personName.get(r.driver_user_id) : null) || r.driver_name || "";

  const stillOpen = incidents.filter((r) => incidentOpen(r.status)).length;
  const owed = outstandingClaimCents(incidents);
  const longest = incidents.reduce<number | null>((worst, r) => {
    const d = daysWaiting(r);
    return d != null && (worst == null || d > worst) ? d : worst;
  }, null);

  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);

  /** The claim fields, shared by the capture form and the update form. */
  const claimFields = (row: IncidentRow | null, prefix: string) => (
    <>
      <Field label={t("incidents.fieldInsurer", locale)} htmlFor={`${prefix}-insurer`}>
        <Input id={`${prefix}-insurer`} name="insurer" defaultValue={row?.insurer ?? ""} maxLength={60} />
      </Field>
      <Field label={t("incidents.fieldClaimNumber", locale)} htmlFor={`${prefix}-claim`}>
        <Input id={`${prefix}-claim`} name="claim_number" defaultValue={row?.claim_number ?? ""} maxLength={40} />
      </Field>
      <Field label={t("incidents.fieldLodgedOn", locale)} htmlFor={`${prefix}-lodged`}>
        <Input id={`${prefix}-lodged`} name="claim_lodged_on" type="date" defaultValue={row?.claim_lodged_on ?? ""} />
      </Field>
    </>
  );
  const claimMoney = (row: IncidentRow | null, prefix: string) => (
    <>
      {/* Said where the amounts are, not in the footer of a form whose amounts are folded away. */}
      <p className="text-sm text-ink-muted sm:col-span-2">{t("incidents.moneyNote", locale)}</p>
      <Field label={t("incidents.fieldExcess", locale)} htmlFor={`${prefix}-excess`}>
        <Input
          id={`${prefix}-excess`}
          name="excess_incl_cents"
          inputMode="decimal"
          defaultValue={amountBox(row?.excess_incl_cents)}
        />
      </Field>
      <Field label={t("incidents.fieldClaimed", locale)} htmlFor={`${prefix}-claimed`}>
        <Input
          id={`${prefix}-claimed`}
          name="claimed_incl_cents"
          inputMode="decimal"
          defaultValue={amountBox(row?.claimed_incl_cents)}
        />
      </Field>
      <Field label={t("incidents.fieldSettled", locale)} htmlFor={`${prefix}-settled`}>
        <Input
          id={`${prefix}-settled`}
          name="settled_incl_cents"
          inputMode="decimal"
          defaultValue={amountBox(row?.settled_incl_cents)}
        />
      </Field>
      <Field label={t("incidents.fieldSettledOn", locale)} htmlFor={`${prefix}-settledon`}>
        <Input id={`${prefix}-settledon`} name="settled_on" type="date" defaultValue={row?.settled_on ?? ""} />
      </Field>
    </>
  );
  const claimNotes = (row: IncidentRow | null, prefix: string) => (
    <div className="sm:col-span-2">
      <Field label={t("incidents.fieldClaimNotes", locale)} htmlFor={`${prefix}-notes`}>
        <Input id={`${prefix}-notes`} name="claim_notes" defaultValue={row?.claim_notes ?? ""} maxLength={300} />
      </Field>
    </div>
  );
  const repairField = (row: IncidentRow | null, prefix: string) => (
      <Field label={t("incidents.fieldJobCard", locale)} htmlFor={`${prefix}-jc`}>
        <Select id={`${prefix}-jc`} name="job_card_id" defaultValue={row?.job_card_id ?? ""}>
          <option value="">{t("incidents.fieldJobCardNone", locale)}</option>
          {jobCards.map((j) => (
            <option key={j.id} value={j.id}>
              {machineLabel(j.machine_id)} · {j.date_in ? shortDate(j.date_in, locale) : t("incidents.jobCardNoDate", locale)}
            </option>
          ))}
        </Select>
      </Field>
  );

  /** Where the claim stands and what the letter said: a button on a record still open, in the menu once it is closed. */
  const updateDialog = (r: IncidentRow) => {
    const rowName = machineLabel(r.machine_id);
    const prefix = `u${r.id.slice(0, 8)}`;
    return (
                            <DialogForm
                              {...(incidentOpen(r.status) ? { triggerVariant: "secondary" as const, triggerSize: "sm" as const } : { triggerLook: "menuItem" as const })}
                              trigger={t("incidents.update", locale)}
                              title={t("incidents.updateTitle", locale)}
                              description={rowName}
                              closeLabel={closeLabel}
                            >
                              {/* The vehicle and the date are NOT in here: re-pointing an
                                  accident at a different bakkie changes what the record
                                  says happened, on a row that may end up in front of an
                                  insurer. */}
                              <form action={updateIncident}>
                                <input type="hidden" name="id" value={r.id} />
                                <input type="hidden" name="kind" value={r.kind} />
                                <DialogFields>
                                  <Field label={t("incidents.fieldStatus", locale)} htmlFor={`st-${r.id}`}>
                                    <Select id={`st-${r.id}`} name="status" defaultValue={r.status}>
                                      {INCIDENT_STATUSES.map((s) => (
                                        <option key={s} value={s}>
                                          {t(incidentLook(s).labelKey, locale)}
                                        </option>
                                      ))}
                                    </Select>
                                  </Field>

                                  {/* One fold for each kind of news, each saying what is known so far: the letter
                                      with a claim number, the pay-out, the case number (29 Dec 2026). */}
                                  <DialogSection title={t("incidents.sectionClaim", locale)}>
                                    {claimFields(r, prefix)}
                                    {claimNotes(r, prefix)}
                                  </DialogSection>
                                  <DialogSection title={t("incidents.sectionMoney", locale)}>{claimMoney(r, prefix)}</DialogSection>
                                  <DialogSection title={t("incidents.sectionPoliceRepair", locale)}>
                                    <Field label={t("incidents.fieldSaps", locale)} htmlFor={`saps-${r.id}`}>
                                      <Input id={`saps-${r.id}`} name="saps_case_number" defaultValue={r.saps_case_number ?? ""} />
                                    </Field>
                                    {repairField(r, prefix)}
                                  </DialogSection>
                                </DialogFields>

                                {/* Carried through so an update does not silently blank them. */}
                                <input type="hidden" name="location" value={r.location ?? ""} />
                                <input type="hidden" name="description" value={r.description ?? ""} />
                                <input type="hidden" name="driver_user_id" value={r.driver_user_id ?? ""} />
                                <input type="hidden" name="driver_name" value={r.driver_name ?? ""} />
                                <input type="hidden" name="saps_station" value={r.saps_station ?? ""} />
                                <input type="hidden" name="third_party_name" value={r.third_party_name ?? ""} />
                                <input type="hidden" name="third_party_contact" value={r.third_party_contact ?? ""} />
                                <input type="hidden" name="third_party_reg_no" value={r.third_party_reg_no ?? ""} />
                                <input type="hidden" name="third_party_insurer" value={r.third_party_insurer ?? ""} />
                                {r.injuries ? <input type="hidden" name="injuries" value="on" /> : null}
                                <input type="hidden" name="injury_notes" value={r.injury_notes ?? ""} />

                                <DialogActions cancelLabel={cancelLabel}>
                                  <SubmitButton variant="primary">{t("incidents.update", locale)}</SubmitButton>
                                </DialogActions>
                              </form>
                            </DialogForm>
    );
  };

  // Rendered once: in the header when there are records, as the empty state's one
  // button when there are none (two copies would also duplicate every field id).
  const recordDialog = canManage ? (
              <DialogForm
                trigger={t("incidents.add", locale)}
                triggerIcon={<PlusIcon />}
                title={t("incidents.addTitle", locale)}
                closeLabel={closeLabel}
              >
                <form action={recordIncident}>
                  <DialogFields>
                    {/* The six that are knowable on the day. */}
                    <Field label={t("incidents.fieldMachine", locale)} htmlFor="in-machine" required>
                      <Select id="in-machine" name="machine_id" required defaultValue="">
                        <option value="" disabled>
                          {t("fines.selectVehicle", locale)}
                        </option>
                        {machines.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.reg_no ? `${m.name} · ${m.reg_no}` : m.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("incidents.fieldKind", locale)} htmlFor="in-kind">
                      <Select id="in-kind" name="kind" defaultValue="collision">
                        {INCIDENT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {enumLabel("incidentKind", k, locale)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("incidents.fieldWhen", locale)} htmlFor="in-when" required>
                      <Input id="in-when" name="occurred_at" type="datetime-local" required defaultValue={timeBox(new Date())} max={timeBox(new Date(Date.now() + 86_400_000)).slice(0, 10) + "T23:59"} />
                    </Field>
                    <Field label={t("incidents.fieldWhere", locale)} htmlFor="in-where">
                      <Input id="in-where" name="location" maxLength={120} />
                    </Field>
                    {/* In sight: folded away it stood on "nobody", and an accident was saved without its driver. */}
                    <SelectReveals id="in-driver" name="driver_user_id" fieldClassName="sm:col-span-2" label={t("incidents.fieldDriver", locale)} defaultValue="none" panels={{
                      other: (
                        <Field label={t("fines.driverName", locale)} htmlFor="in-drivername">
                          <Input id="in-drivername" name="driver_name" maxLength={80} placeholder={t("fines.driverNamePlaceholder", locale)} />
                        </Field>
                      ),
                    }}>
                      <option value="none">{t("incidents.fieldDriverNone", locale)}</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name ?? p.id.slice(0, 8)}
                        </option>
                      ))}
                      <option value="other">{t("incidents.fieldDriverOther", locale)}</option>
                    </SelectReveals>
                    <div className="sm:col-span-2">
                      <Field label={t("incidents.fieldDescription", locale)} htmlFor="in-desc">
                        <Textarea id="in-desc" name="description" rows={3} maxLength={400} />
                      </Field>
                    </div>

                    <DialogSection title={t("incidents.sectionSaps", locale)}>
                      <Field label={t("incidents.fieldSaps", locale)} htmlFor="in-saps">
                        <Input id="in-saps" name="saps_case_number" maxLength={40} />
                      </Field>
                      <Field label={t("incidents.fieldSapsStation", locale)} htmlFor="in-station">
                        <Input id="in-station" name="saps_station" maxLength={60} />
                      </Field>
                    </DialogSection>

                    <DialogSection title={t("incidents.sectionThirdParty", locale)}>
                      <Field label={t("incidents.fieldThirdParty", locale)} htmlFor="in-tp">
                        <Input id="in-tp" name="third_party_name" maxLength={80} />
                      </Field>
                      <Field label={t("incidents.fieldThirdPartyContact", locale)} htmlFor="in-tpc">
                        <Input id="in-tpc" name="third_party_contact" maxLength={40} />
                      </Field>
                      <Field label={t("incidents.fieldThirdPartyReg", locale)} htmlFor="in-tpr">
                        <Input id="in-tpr" name="third_party_reg_no" maxLength={20} />
                      </Field>
                      <Field label={t("incidents.fieldThirdPartyInsurer", locale)} htmlFor="in-tpi">
                        <Input id="in-tpi" name="third_party_insurer" maxLength={60} />
                      </Field>
                    </DialogSection>

                    <DialogSection title={t("incidents.sectionInjuries", locale)}>
                      <Checkbox name="injuries" label={t("incidents.fieldInjuries", locale)} className="sm:col-span-2" />
                      <div className="sm:col-span-2">
                        <Field label={t("incidents.fieldInjuryNotes", locale)} htmlFor="in-injnotes">
                          <Input id="in-injnotes" name="injury_notes" maxLength={300} />
                        </Field>
                      </div>
                    </DialogSection>

                    <DialogSection title={t("incidents.sectionClaim", locale)}>
                      <Field label={t("incidents.fieldStatus", locale)} htmlFor="in-status">
                        <Select id="in-status" name="status" defaultValue="reported">
                          {INCIDENT_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {t(incidentLook(s).labelKey, locale)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      {claimFields(null, "in")}
                      {repairField(null, "in")}
                      {claimMoney(null, "in")}
                      {claimNotes(null, "in")}
                    </DialogSection>
                  </DialogFields>
                  <DialogActions cancelLabel={cancelLabel}>
                    <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        title={t("incidents.title", locale)}
        lead={t("incidents.lead", locale)}
        infoKey="incidents"
        locale={locale}
        actions={incidents.length > 0 ? recordDialog : undefined}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash
        tone="success"
        message={
          sp.saved === "incident-added"
            ? t("incidents.savedAdded", locale)
            : sp.saved === "incident-updated"
              ? t("incidents.savedUpdated", locale)
              : sp.saved === "incident-removed"
                ? t("incidents.savedRemoved", locale)
                : undefined
        }
      />

      {/* The three answers, above the list. "Owed by insurer" is the one this page exists
          for, and "longest wait" is the one that makes somebody ring the broker. Hidden
          until there is a record: three zeroes above "No accidents recorded" said the
          same thing four times. Two tiles a row on a phone (StatGrid), where a hard
          three-column row pushed the page to 383px. */}
      {/* With one record its own card already says all three. */}
      {incidents.length > 1 ? (
        <StatGrid columns={3}>
          <Stat
            label={t("incidents.statOpen", locale)}
            value={String(stillOpen)}
            tone={stillOpen > 0 ? "due" : "default"}
            valueClassName="text-xl sm:text-3xl"
          />
          <Stat
            label={t("incidents.statOutstanding", locale)}
            value={rands(owed)}
            tone={owed > 0 ? "brand" : "default"}
            valueClassName="text-xl sm:text-3xl"
          />
          {longest == null ? (
            <Stat
              label={t("incidents.statWaiting", locale)}
              value={t("incidents.waitingNone", locale)}
              valueKind="text"
            />
          ) : (
            <Stat
              label={t("incidents.statWaiting", locale)}
              value={t("incidents.waitingDays", locale).replace("{n}", String(longest))}
              tone={longest >= 30 ? "overdue" : "default"}
              valueClassName="text-xl sm:text-3xl"
            />
          )}
        </StatGrid>
      ) : null}

      {incidents.length === 0 ? (
        <GetStarted
          title={t("incidents.emptyTitle", locale)}
          hint={t("incidents.emptyBody", locale)}
          action={recordDialog}
        />
      ) : (
        <Card flush>
          <div className="p-4 pb-0 sm:p-5 sm:pb-0">
            <CardTitle>{t("incidents.listTitle", locale)}</CardTitle>
          </div>
          <ul className="divide-y divide-sand-200">
            {incidents.map((r) => {
              const look = incidentLook(r.status);
              const waiting = daysWaiting(r);
              const claimSaid = claimOpen(r.status) || r.status === "claim_settled";
              const rowName = machineLabel(r.machine_id);
              return (
                <li key={r.id} className="p-4 sm:p-5">
                  <RowHead
                    badges={<Badge tone={look.tone}>{t(look.labelKey, locale)}</Badge>}
                    menu={
                      // Open the repair, update the claim, remove the record: one button. The menu is titled with the
                      // vehicle, so a claim is never updated against the wrong bakkie by scrolling past its heading.
                      r.job_card_id || canManage ? (
                        <ActionMenu
                          title={rowName}
                          label={t("common.actions", locale)}
                          closeLabel={closeLabel}
                        >
                          {r.job_card_id ? (
                            <Link href={`/jobcards/${r.job_card_id}`} className={menuItemClass()}><JobCardsIcon />
                              {t("incidents.viewJobCard", locale)}
                            </Link>
                          ) : null}

                          {canManage && !incidentOpen(r.status) ? updateDialog(r) : null}

                          {canManage ? (
                            <ConfirmDialog
                              triggerLook="menuItem"
                              triggerLabel={t("incidents.remove", locale)}
                              triggerIcon={<TrashIcon />}
                              title={t("incidents.removeTitle", locale)}
                              intro={t("incidents.removeBody", locale)}
                              confirmLabel={t("incidents.remove", locale)}
                              cancelLabel={t("incidents.removeNo", locale)}
                              closeLabel={closeLabel}
                              action={removeIncident}
                            >
                              <input type="hidden" name="id" value={r.id} />
                            </ConfirmDialog>
                          ) : null}
                        </ActionMenu>
                      ) : undefined
                    }
                  >
                    <Link
                      href={`/machines/${r.machine_id}`}
                      className="focus-ring rounded font-semibold text-brand-ink hover:underline"
                    >
                      {rowName}
                    </Link>
                    <p className="mt-0.5 text-sm text-ink-muted">
                      {keepWords([enumLabel("incidentKind", r.kind, locale), shortDate(r.occurred_at, locale), r.location].filter(Boolean).join(" · "))}
                    </p>
                  </RowHead>

                  {r.description ? (
                    <p className="mt-2 text-sm leading-relaxed text-sand-700">{r.description}</p>
                  ) : null}

                  {r.injuries ? (
                    <p className="mt-1.5 rounded-lg border border-callout-danger-edge bg-callout-danger-bg px-3 py-1.5 text-sm font-medium text-callout-danger-ink">
                      {t("incidents.injuriesYes", locale)}
                      {r.injury_notes ? <span className="font-normal">, {r.injury_notes}</span> : null}
                    </p>
                  ) : null}

                  {/* Who drove, the police case, the insurer and the claim, each under its own name. The claim number is
                      what the broker asks for, and the days waiting are the same figure the nightly reminder sends. */}
                  <RowFacts
                    items={[
                      { label: t("incidents.driver", locale), value: driverText(r) },
                      { label: t("incidents.fieldSaps", locale), value: r.saps_case_number },
                      { label: t("incidents.sectionThirdParty", locale), value: r.third_party_name },
                      { label: t("incidents.fieldInsurer", locale), value: r.insurer },
                      { label: t("incidents.fieldClaimNumber", locale), value: r.claim_number },
                      { label: t("incidents.factClaimed", locale), value: claimSaid && r.claimed_incl_cents != null ? rands(r.claimed_incl_cents) : null },
                      { label: t("incidents.factExcess", locale), value: claimSaid && r.excess_incl_cents != null ? rands(r.excess_incl_cents) : null },
                      {
                        label: t("incidents.sectionClaim", locale),
                        value: !claimSaid
                          ? null
                          : r.status === "claim_settled" && r.settled_incl_cents != null && r.settled_on
                            ? t("incidents.settledFor", locale)
                                .replace("{amount}", rands(r.settled_incl_cents))
                                .replace("{date}", shortDate(r.settled_on, locale))
                            : waiting != null
                              ? t("incidents.lodgedAgo", locale).replace("{n}", String(waiting))
                              : r.claim_lodged_on
                                ? t("incidents.lodgedOn", locale).replace("{date}", shortDate(r.claim_lodged_on, locale))
                                : null,
                      },
                    ]}
                  />
                  {canManage && incidentOpen(r.status) ? <div className="mt-3">{updateDialog(r)}</div> : null}
                </li>
              );
            })}
          </ul>
          {page > 1 || hasOlder ? <div className="px-4 pb-4 sm:px-5 sm:pb-5">
            <Pager
              page={page}
              hasOlder={hasOlder}
              href={(n) => `/incidents?page=${n}`}
              label={t("ui.pages", locale)}
              newerLabel={t("ui.pageNewer", locale)}
              olderLabel={t("ui.pageOlder", locale)}
            />
          </div> : null}
        </Card>
      )}
    </PageContainer>
  );
}
