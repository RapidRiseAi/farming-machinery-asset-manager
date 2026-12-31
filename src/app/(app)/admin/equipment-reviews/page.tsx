import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { typeLabel } from "@/lib/machine-options";
import { readByIds } from "@/lib/supabase/read-all";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RowFacts, RowHead } from "@/components/ui/row-head";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { decideEquipmentReview } from "./actions";

/**
 * Unusual asset classifications to look at (20261114090100). Internal, English-only like the
 * rest of the Rapid Rise console. An answer is a record for the conversation with the
 * customer: it changes no profile and no bill. Moving an asset that should be a full fleet
 * space is the customer's conversion, previewed and accepted by them.
 */
export const dynamic = "force-dynamic";

type Review = {
  id: string;
  farm_id: string;
  machine_id: string;
  source: string;
  reason: string;
  status: string;
  requested_at: string;
  decision_note: string | null;
};
type Machine = { id: string; name: string; type: string; profile: string; make: string | null; model: string | null };

const ANSWER: Record<string, string> = { confirmed: "It is support equipment", declined: "It should be a full space" };

export default async function EquipmentReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();
  const reviews = (must(
    await supabase
      .from("asset_classification_reviews")
      .select("id, farm_id, machine_id, source, reason, status, requested_at, decision_note")
      .order("requested_at", { ascending: false })
      .limit(200),
    "admin-equipment-reviews:list",
  ) ?? []) as Review[];
  const [machineRes, farmRes] = await Promise.all([
    readByIds<Machine>(reviews.map((r) => r.machine_id), (ids) => supabase.from("machines").select("id, name, type, profile, make, model").in("id", ids)),
    readByIds<{ id: string; name: string }>(reviews.map((r) => r.farm_id), (ids) => supabase.from("farms").select("id, name").in("id", ids)),
  ]);
  const machines = new Map((must(machineRes, "admin-equipment-reviews:machines") ?? []).map((m) => [m.id, m]));
  const farms = new Map((must(farmRes, "admin-equipment-reviews:farms") ?? []).map((f) => [f.id, f.name]));
  const open = reviews.filter((r) => r.status === "open");
  const closed = reviews.filter((r) => r.status !== "open");
  const nameOf = (r: Review) => machines.get(r.machine_id)?.name ?? "A vehicle that was removed";

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("nav.adminEquipmentReviews", locale)}
        lead="Something kept as support equipment that may need a full space, and customers who ask about it. An answer here is a note for the conversation: it changes no bill."
        locale={locale}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      {open.length === 0 ? (
        <EmptyState title="Nothing to look at" hint="Something unusual on the support equipment list shows here by itself, and so does a customer's question." />
      ) : (
        <section className="flex flex-col gap-3">
          <ListHeading count={open.length}>To look at</ListHeading>
          {open.map((r) => {
            const m = machines.get(r.machine_id);
            return (
              <Card key={r.id}>
                <RowHead
                  badges={r.source === "automatic"
                    ? <StatusBadge tone="warning" shape="triangle" label="Found by the system" />
                    : <StatusBadge tone="info" shape="ring" label="Asked by the customer" />}
                >
                  <h3 className="break-words font-semibold text-ink">{nameOf(r)}</h3>
                  <p className="mt-0.5 text-sm text-ink-muted">{farms.get(r.farm_id) ?? r.farm_id.slice(0, 8)}</p>
                </RowHead>
                <p className="mt-2 break-words text-sm text-ink">{r.reason}</p>
                <RowFacts
                  items={[
                    { label: "Kept as", value: m ? (m.profile === "equipment" ? "Support equipment" : "Full space") : null },
                    { label: "Type", value: m ? typeLabel(m.type, "en") : null },
                    { label: "Make and model", value: m ? [m.make, m.model].filter(Boolean).join(" ") : null },
                    { label: "Since", value: shortDate(r.requested_at, locale) },
                  ]}
                />
                <div className="mt-4 flex flex-wrap gap-2">
                  <DialogForm trigger="Answer" title={nameOf(r)} description={r.reason} closeLabel={t("ui.close", locale)} triggerSize="sm">
                    <form action={decideEquipmentReview}>
                      <input type="hidden" name="id" value={r.id} />
                      <DialogFields columns={1}>
                        <Field label="What is it?" htmlFor={`status-${r.id}`}>
                          <Select id={`status-${r.id}`} name="status" defaultValue="confirmed">
                            <option value="confirmed">It is support equipment: leave it as it is</option>
                            <option value="declined">It should be a full space: talk to the customer</option>
                          </Select>
                        </Field>
                        <Field label="Note for the record" htmlFor={`note-${r.id}`}>
                          <Textarea id={`note-${r.id}`} name="note" rows={2} maxLength={500} />
                        </Field>
                      </DialogFields>
                      <DialogActions cancelLabel={t("common.cancel", locale)}><SubmitButton>Save the answer</SubmitButton></DialogActions>
                    </form>
                  </DialogForm>
                  <Link href={`/admin/farms/${r.farm_id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>Open the customer</Link>
                </div>
              </Card>
            );
          })}
        </section>
      )}

      {closed.length > 0 ? (
        <Disclosure variant="card" summary={`Answered (${closed.length})`}>
          <RowList bleed>
            {closed.map((r) => (
              <LinkRow
                key={r.id}
                href={`/admin/farms/${r.farm_id}`}
                title={nameOf(r)}
                sub={[farms.get(r.farm_id), r.decision_note].filter(Boolean).join(": ")}
                meta={`${ANSWER[r.status] ?? r.status}, asked ${shortDate(r.requested_at, locale)}`}
              />
            ))}
          </RowList>
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
