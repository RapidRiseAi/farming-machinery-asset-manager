import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { num, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { retentionDeletionArmed } from "@/lib/retention";
import { must, mustAll } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { StatusBadge, type StatusLook } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { EmptyState } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Input } from "@/components/ui/input";
import { ListHeading } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RowHead } from "@/components/ui/row-head";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { placeHold, releaseHold, runSchedule, setDeletion } from "./actions";

/**
 * Deletion after the owner's reading window (20261120120000). Internal and English, like the rest
 * of the console. What would be deleted, when, why not yet, and the holds; the switch is the
 * founder's, and the deployment needs RETENTION_DELETION=enabled as well.
 */
export const dynamic = "force-dynamic";

type Schedule = {
  id: string; farm_id: string; reason: string; retrieval_ends_on: string; delete_after: string; status: string;
  first_warned_at: string | null; warnings_sent: number[]; attempts: number; last_error: string | null;
  preview: { rows_removed?: number; files?: number; file_bytes?: number; logins_removed?: number; logins_moved?: number;
    checks?: { blocked_by?: string[] } } | null;
  previewed_at: string | null;
  farms: { name: string } | null;
};
type Hold = { id: string; farm_id: string; kind: string; reason: string; placed_at: string };

const STATUS: Record<string, { look: StatusLook; word: string }> = {
  scheduled: { look: { tone: "info", shape: "ring" }, word: "Planned" },
  held: { look: { tone: "warning", shape: "half" }, word: "On hold" },
  cancelled: { look: { tone: "neutral", shape: "dash" }, word: "Cancelled" },
  failed: { look: { tone: "danger", shape: "triangle" }, word: "Failed" },
};
const HOLD_KIND: Record<string, string> = { legal: "Legal hold", dispute: "Dispute", support: "Support case", other: "Other" };
/** Why a deletion may not happen today, from `retention_checks`. */
const WAITS_FOR: Record<string, string> = {
  "already-closed": "the business is already closed",
  "deletion-off": "deletion is switched off",
  "not-closed-for-payment": "it did not stop over a payment",
  "reading-window-open": "the owner can still download the records",
  "billing-exempt": "the business is not charged",
  hold: "there is a hold on it",
  "payment-in-flight": "a payment is on its way",
  "not-scheduled": "it is not planned",
  "schedule-held": "the plan is on hold",
  "schedule-cancelled": "the plan was cancelled",
  "schedule-failed": "the last try failed",
  "not-due": "its day has not come yet",
  "warning-too-recent": "the first warning was less than 30 days ago",
};
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const count = (n: number, one: string, many: string) => `${num(n, 0)} ${n === 1 ? one : many}`;

export default async function RetentionPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("retention_settings").select("deletion_enabled, delay_days, enabled_at").eq("singleton", true).maybeSingle(),
    supabase.from("farm_retention_schedules")
      .select("id, farm_id, reason, retrieval_ends_on, delete_after, status, first_warned_at, warnings_sent, attempts, last_error, preview, previewed_at, farms(name)")
      .order("delete_after").limit(200),
    supabase.from("farm_retention_holds").select("id, farm_id, kind, reason, placed_at").is("released_at", null).order("placed_at").limit(200),
  ]);
  mustAll(results, "admin-retention");
  const settings = results[0].data as { deletion_enabled: boolean; delay_days: number; enabled_at: string | null } | null;
  const schedules = (results[1].data ?? []) as unknown as Schedule[];
  const holds = (must(results[2], "admin-retention:holds") ?? []) as Hold[];
  const armed = retentionDeletionArmed();
  const on = !!settings?.deletion_enabled;

  return (
    <PageContainer>
      <PageHeader
        title={t("nav.adminRetention", locale)}
        lead="Businesses that stopped because they were not paid or cancelled. Their owner can download the records for 90 days; after that they may be deleted. Nothing is deleted until both switches are on."
        locale={locale}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      {schedules.length === 0 ? (
        <EmptyState title="No business is planned for deletion" hint="A business shows here by itself once its owner's 90 days have started." />
      ) : (
        <section className="flex flex-col gap-3">
          <ListHeading count={schedules.length}>Planned deletions</ListHeading>
          {schedules.map((s) => {
            const farmHolds = holds.filter((h) => h.farm_id === s.farm_id);
            const state = STATUS[s.status] ?? { look: { tone: "neutral", shape: "dot" } as StatusLook, word: sentence(s.status) };
            const waits = s.preview?.checks?.blocked_by ?? [];
            return (
              <Card key={s.id}>
                <RowHead badges={<StatusBadge {...state.look} label={state.word} />}>
                  <h3 className="break-words font-semibold text-ink">{s.farms?.name ?? s.farm_id.slice(0, 8)}</h3>
                  <p className="mt-0.5 text-sm text-ink-muted">{s.reason === "unpaid" ? "Stopped: not paid" : "Cancelled by the owner"}</p>
                </RowHead>
                <FactList className="mt-3">
                  <Fact label="Last day to download" value={shortDate(s.retrieval_ends_on, locale)} />
                  <Fact
                    label="Deleted from" value={shortDate(s.delete_after, locale)}
                    hint={s.first_warned_at ? `First warned on ${shortDate(s.first_warned_at, locale)}` : "The owner has not been warned yet"}
                  />
                  <Fact
                    wide label="What would go"
                    value={[
                      count(s.preview?.rows_removed ?? 0, "record", "records"),
                      count(s.preview?.files ?? 0, "file", "files"),
                      count(s.preview?.logins_removed ?? 0, "person's sign-in", "people's sign-ins"),
                    ].join(", ")}
                    hint={(s.preview?.logins_moved ?? 0) > 0 ? `${count(s.preview?.logins_moved ?? 0, "person", "people")} would keep their sign-in through another business` : undefined}
                  />
                  <Fact wide label="Why not today" value={waits.length > 0 ? sentence(waits.map((w) => WAITS_FOR[w] ?? w.replace(/-/g, " ")).join("; ")) : "Nothing holds it back"} />
                  {s.last_error ? <Fact wide label="Last try failed" value={s.last_error} hint={count(s.attempts, "try", "tries")} /> : null}
                </FactList>
                {farmHolds.length > 0 ? (
                  <ul className="mt-3 divide-y divide-edge-soft border-t border-edge-soft">
                    {farmHolds.map((h) => (
                      <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                        <div className="min-w-0 flex-1 basis-48">
                          <p className="font-semibold text-ink">{HOLD_KIND[h.kind] ?? sentence(h.kind)}</p>
                          <p className="mt-0.5 break-words text-sm text-ink">{h.reason}</p>
                          <p className="mt-0.5 text-xs text-ink-muted">Since {shortDate(h.placed_at, locale)}</p>
                        </div>
                        <form action={releaseHold}>
                          <input type="hidden" name="hold_id" value={h.id} />
                          <SubmitButton variant="secondary" size="sm">End the hold</SubmitButton>
                        </form>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  <DialogForm
                    trigger="Place a hold" title="Place a hold" description={s.farms?.name ?? undefined} closeLabel={t("ui.close", locale)}
                    triggerVariant="secondary" triggerSize="sm"
                  >
                    <form action={placeHold}>
                      <input type="hidden" name="farm_id" value={s.farm_id} />
                      <DialogFields columns={1}>
                        <Field label="Why it must wait" htmlFor={`hold-kind-${s.id}`}>
                          <Select id={`hold-kind-${s.id}`} name="kind" defaultValue="legal">
                            {Object.entries(HOLD_KIND).map(([kind, word]) => <option key={kind} value={kind}>{word}</option>)}
                          </Select>
                        </Field>
                        <Field label="In your own words" htmlFor={`hold-reason-${s.id}`} required>
                          <Textarea id={`hold-reason-${s.id}`} name="reason" rows={2} required maxLength={500} />
                        </Field>
                      </DialogFields>
                      <DialogActions cancelLabel={t("common.cancel", locale)}><SubmitButton>Place the hold</SubmitButton></DialogActions>
                    </form>
                  </DialogForm>
                  <Link href={`/admin/farms/${s.farm_id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>Open the customer</Link>
                </div>
              </Card>
            );
          })}
        </section>
      )}

      <Card>
        <CardHeader><CardTitle>The switches</CardTitle></CardHeader>
        <FactList>
          <Fact
            label="Deletion" value={on ? <StatusBadge tone="danger" shape="triangle" label="On" /> : <StatusBadge tone="ok" shape="dash" label="Off" />}
            hint={on && settings?.enabled_at ? `Since ${shortDate(settings.enabled_at, locale)}` : "Nobody is warned and nothing is deleted"}
          />
          <Fact
            label="The server's own switch" value={armed ? <StatusBadge tone="danger" shape="triangle" label="On" /> : <StatusBadge tone="ok" shape="dash" label="Off" />}
            hint="RETENTION_DELETION at Vercel; only a person with that account can change it"
          />
          <Fact label="Extra days after the 90" value={count(settings?.delay_days ?? 30, "day", "days")} hint="And never sooner than 30 days after the owner's first warning" />
        </FactList>
        <p className="mt-3 text-sm leading-6 text-ink-muted">
          Every night the list above is worked out again, also while deletion is off. A deletion is the same as an owner closing the business for good: the bills are kept for five years.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <form action={runSchedule}><SubmitButton variant="secondary" size="sm">Work it out again now</SubmitButton></form>
          {on ? (
            <ConfirmDialog action={setDeletion} triggerLabel="Switch deletion off" title="Switch deletion off?" triggerSize="sm"
              intro="No more warnings or deletions until it is switched on again." confirmLabel="Switch off"
              cancelLabel={t("common.cancel", locale)} closeLabel={t("ui.close", locale)} tone="brand">
              <input type="hidden" name="enabled" value="false" />
            </ConfirmDialog>
          ) : (
            <DialogForm trigger="Switch deletion on" title="Switch deletion on?" closeLabel={t("ui.close", locale)} triggerVariant="secondary" triggerSize="sm"
              description="This is the founder's decision. Owners start to get warnings, and a business is deleted no sooner than 30 days after its first warning.">
              <form action={setDeletion}>
                <input type="hidden" name="enabled" value="true" />
                <DialogFields columns={1}>
                  <Field label="Type this to confirm: DELETE AFTER THE READING WINDOW" htmlFor="ret-phrase" required>
                    <Input id="ret-phrase" name="phrase" required autoComplete="off" autoCapitalize="characters" />
                  </Field>
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}><SubmitButton variant="danger">Switch on</SubmitButton></DialogActions>
              </form>
            </DialogForm>
          )}
        </div>
      </Card>
    </PageContainer>
  );
}
