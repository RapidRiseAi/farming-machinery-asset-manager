import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { WORKSHOP_PLANS, isWorkshopPlan, workshopPlanNameKey } from "@/lib/contractor-plan";
import { num, shortDate } from "@/lib/format";
import { approveApplication, deleteApplication, reviewApplication } from "./actions";
import { PartnerMenu, productName, productPrice, productPriceLabel } from "./partner-menu";
import { ContactButtons } from "@/components/contact-buttons";
import { Field, SelectField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge, StatusBadge, type StatusLook } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DialogRow } from "@/components/ui/dialog-row";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { CheckIcon, LinkIcon, PartnersIcon, TrashIcon } from "@/components/ui/icons";

/**
 * Which product each partner is on (F14e). Internal, English-only like the rest of the
 * RR console.
 *
 * The price column is DISPLAY ONLY and VAT-inclusive, matching the founder decision that
 * governs the farm-plan display next door. Nothing here charges anyone, the billing
 * adapter is still the no-op, but a console that shows the product without the price
 * leaves "there is a price difference" as folklore rather than a number someone can quote
 * to a partner on the phone.
 */

type Row = {
  id: string;
  name: string;
  trading_name: string | null;
  kind: string;
  plan: string;
  area: string | null;
  created_at: string;
  partner_approved_at: string | null;
  is_test: boolean;
};

type Application = {
  id: string;
  business_name: string;
  kind: string;
  contact_name: string;
  email: string;
  phone: string;
  area: string;
  website: string | null;
  offer: string;
  vouch: string | null;
  plan_interest: string | null;
  status: string;
  review_notes: string | null;
  created_at: string;
};

const STATUS: Record<string, { word: string; look: StatusLook }> = {
  new: { word: "New", look: { tone: "info", shape: "ring" } },
  talking: { word: "Talking", look: { tone: "warning", shape: "half" } },
  approved: { word: "Approved", look: { tone: "ok", shape: "check" } },
  declined: { word: "Declined", look: { tone: "neutral", shape: "dash" } },
};

const kindName = (kind: string) => t(`partnerKind.${kind}`, "en");

/** One request: the row says who and where it stands, a tap opens all of it. Typed by a stranger, so shown as plain text. */
function RequestRow({ a }: { a: Application }) {
  const close = t("ui.close", "en");
  const cancel = t("common.cancel", "en");
  const interest = a.plan_interest && isWorkshopPlan(a.plan_interest) ? t(workshopPlanNameKey(a.plan_interest), "en") : "Not sure yet";
  const status = STATUS[a.status] ?? { word: a.status, look: { tone: "neutral", shape: "ring" } as StatusLook };
  const open = a.status === "new" || a.status === "talking";
  return (
    <DialogRow
      title={a.business_name}
      sub={`${kindName(a.kind)} · ${a.area}`}
      meta={[`${a.contact_name}, ${shortDate(a.created_at, "en")}`, a.review_notes ? `Your note: ${a.review_notes.split("\n")[0]!.slice(0, 90)}` : null].filter(Boolean).join(" · ")}
      badges={<StatusBadge {...status.look} label={status.word} />}
      dialogTitle={a.business_name}
      description={`${kindName(a.kind)} · asked ${shortDate(a.created_at, "en")}`}
      closeLabel={close}
      footer={open ? (
        <DialogForm
          trigger="Approve" triggerIcon={<CheckIcon />} triggerVariant="secondary" triggerSize="sm" title={`Approve ${a.business_name}`}
          description="This makes their account and emails them a sign-in link. Agree the terms with them first." closeLabel={close} size="md"
        >
          <form action={approveApplication}>
            <input type="hidden" name="id" value={a.id} />
            <DialogFields columns={1}>
              <SelectField
                name="plan" id={`ap-${a.id}`} label="Product" defaultValue={a.plan_interest ?? "portal"}
                hint="What you agreed with them. It charges nobody, and you can change it later."
              >
                {WORKSHOP_PLANS.map((plan) => <option key={plan} value={plan}>{t(workshopPlanNameKey(plan), "en")}</option>)}
              </SelectField>
            </DialogFields>
            <DialogActions cancelLabel={cancel}><SubmitButton>Approve and email them</SubmitButton></DialogActions>
          </form>
        </DialogForm>
      ) : (
        <ConfirmDialog
          action={deleteApplication} triggerLabel={t("common.delete", "en")} triggerIcon={<TrashIcon />} triggerVariant="secondary" triggerSize="sm"
          title={`Delete the request from ${a.business_name}`}
          intro="This removes what they sent, including anyone they named. An approved partner keeps their account."
          confirmLabel={t("common.delete", "en")} cancelLabel={cancel} closeLabel={close}
        >
          <input type="hidden" name="id" value={a.id} />
        </ConfirmDialog>
      )}
    >
      <div className="flex flex-col gap-4">
        <ContactButtons name={a.contact_name} phone={a.phone} email={a.email} locale="en" />
        <FactList>
          <Fact label="Contact" value={a.contact_name} />
          <Fact label="Phone" value={a.phone} />
          <Fact label="Email" value={a.email} />
          <Fact label="Interested in" value={interest} />
          {a.website ? <Fact label="Website" value={a.website} wide /> : null}
          <Fact label="Where they work" value={a.area} wide />
          <Fact label="What they offer" value={<span className="whitespace-pre-wrap">{a.offer}</span>} wide />
          {a.vouch ? <Fact label="Reviews, or who can vouch for them" value={<span className="whitespace-pre-wrap">{a.vouch}</span>} wide /> : null}
        </FactList>
        {a.status === "approved" ? null : (
          <form action={reviewApplication}>
            <input type="hidden" name="id" value={a.id} />
            <DialogFields columns={1}>
              <SelectField name="status" id={`st-${a.id}`} label="Where it stands" defaultValue={a.status}>
                <option value="new">New</option>
                <option value="talking">Talking</option>
                <option value="declined">Declined</option>
              </SelectField>
              <Field label="Your notes" htmlFor={`rn-${a.id}`} hint="Only Rapid Rise sees them.">
                <Textarea id={`rn-${a.id}`} name="review_notes" rows={3} defaultValue={a.review_notes ?? ""} />
              </Field>
            </DialogFields>
            <DialogActions cancelLabel={cancel}><SubmitButton>{t("common.save", "en")}</SubmitButton></DialogActions>
          </form>
        )}
      </div>
    </DialogRow>
  );
}

export default async function AdminPartnersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; approved?: string; removed?: string }>;
}) {
  // The profile was discarded here, so this page had no locale to translate with.
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();

  // Documents are counted by the database, one row per partner: counting rows here stopped at the
  // API's thousandth document on the platform (20261013090000). Connections are read, because one past
  // its last day still says "active": the network page left it out and this list counted it.
  type Activity = { workshop_id: string; documents: number };
  type Connection = { id: string; workshop_id: string; access_until: string | null };
  const results = await Promise.all([
    readAll(() => supabase
      .from("workshops")
      .select("id, name, trading_name, kind, plan, area, created_at, partner_approved_at, is_test")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })),
    readAll<Activity>(() => supabase.rpc("admin_partner_activity"), { key: "workshop_id" }),
    readAll(() => supabase
      .from("partner_applications")
      .select("id, business_name, kind, contact_name, email, phone, area, website, offer, vouch, plan_interest, status, review_notes, created_at")
      .order("created_at", { ascending: false })),
    readAll<Connection>(() => supabase.from("workshop_links").select("id, workshop_id, access_until").eq("status", "active").is("deleted_at", null).order("id")),
  ]);
  // A failed read showed "No partners yet", or every partner with no clients or documents.
  mustAll(results, "admin-partners:list");
  const [{ data: wData }, { data: activityData }, { data: applicationData }, { data: connectionData }] = results;
  const applications = (applicationData as Application[] | null) ?? [];
  const openRequests = applications.filter((a) => a.status === "new" || a.status === "talking");
  const decidedRequests = applications.filter((a) => a.status === "approved" || a.status === "declined");

  const partners = (wData as Row[] | null) ?? [];
  const activity = (activityData as Activity[] | null) ?? [];
  const connectionsBy = new Map<string, number>();
  for (const c of (connectionData as Connection[] | null) ?? []) {
    if (c.access_until && Date.parse(c.access_until) <= Date.now()) continue;
    connectionsBy.set(c.workshop_id, (connectionsBy.get(c.workshop_id) ?? 0) + 1);
  }
  const docsBy = new Map(activity.map((a) => [a.workshop_id, a.documents]));

  // A test partner (the founder's Agri Trek, 9 Dec 2026) is listed with a Test badge and left out
  // of every total, as /admin/farms does for test businesses.
  const real = partners.filter((p) => !p.is_test);
  const test = partners.filter((p) => p.is_test);
  const onBooks = real.filter((p) => p.plan === "books").length;
  const priced = real.filter((p) => productPrice(p.plan) != null);
  const indicativeMonthly = priced.reduce((sum, p) => sum + (productPrice(p.plan) ?? 0), 0);
  const meta = [
    partners.length ? `${num(real.length)} partner${real.length === 1 ? "" : "s"}${onBooks ? `, ${num(onBooks)} on Books` : ""}` : null,
    test.length ? `plus ${num(test.length)} test` : null,
    priced.length ? `${rands(indicativeMonthly * 100)} a month at the listed prices` : null,
  ].filter(Boolean).join(" · ");

  const row = (p: Row) => {
    const name = p.trading_name || p.name;
    const links = connectionsBy.get(p.id) ?? 0;
    const docs = docsBy.get(p.id) ?? 0;
    return (
      <LinkRow
        key={p.id}
        href={`/admin/partners/${p.id}`}
        title={name}
        sub={[kindName(p.kind), p.area].filter(Boolean).join(" · ")}
        meta={[
          links ? `Works for ${num(links)} business${links === 1 ? "" : "es"} here` : "Works for no business here yet",
          docs ? (docs === 1 ? "1 quote or invoice" : `${num(docs)} quotes and invoices`) : null,
        ].filter(Boolean).join(" · ")}
        figure={productName(p.plan)}
        figureNote={productPrice(p.plan) == null ? undefined : productPriceLabel(p.plan)}
        badges={p.partner_approved_at ? <Badge tone="brand">FLEETWISE partner</Badge> : <Badge>Contractor, 7 days at a time</Badge>}
        aside={<PartnerMenu id={p.id} name={name} plan={p.plan} approved={p.partner_approved_at != null} />}
      />
    );
  };

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("nav.adminPartners", locale)}
        meta={meta || undefined}
        lead="The workshops and suppliers on FLEETWISE, which product each is on, and who asked to join. Changing a product records it; nothing here charges anyone."
        actions={
          <Link href="/admin/partners/network" className={buttonVariants({ variant: "secondary" })}>
            <LinkIcon /> {t("adminNetwork.title", locale)}
          </Link>
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.approved === "1" ? "Approved. They have been emailed a sign-in link." : sp.removed ? "Request deleted." : undefined} />
      <Flash
        tone="error"
        message={sp.approved === "nomail" ? "Approved, but the email did not go. They can ask for a sign-in link on the sign-in page, using the address they applied with." : undefined}
      />

      {openRequests.length > 0 ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={openRequests.length}>Asked to join</ListHeading>
          <RowList>{openRequests.map((a) => <RequestRow key={a.id} a={a} />)}</RowList>
        </section>
      ) : null}

      {partners.length === 0 ? (
        <EmptyState icon={<PartnersIcon />} title="No partners yet" hint="A workshop joins when a business gives it access, or asks at /become-a-partner. It then shows here." />
      ) : (
        <>
          {real.length ? (
            <section className="flex flex-col gap-3">
              {openRequests.length ? <ListHeading count={real.length}>On FLEETWISE</ListHeading> : null}
              <RowList>{real.map(row)}</RowList>
            </section>
          ) : null}
          {test.length ? (
            <section className="flex flex-col gap-3">
              <ListHeading count={test.length}>Test partners</ListHeading>
              <RowList>{test.map(row)}</RowList>
            </section>
          ) : null}
        </>
      )}

      {decidedRequests.length > 0 ? (
        <Disclosure summary={`Decided requests (${num(decidedRequests.length)})`} variant="card">
          <RowList bleed>{decidedRequests.map((a) => <RequestRow key={a.id} a={a} />)}</RowList>
        </Disclosure>
      ) : null}

      <Disclosure summary="What the three products are" variant="card">
        <dl className="flex flex-col gap-4 text-sm">
          <div>
            <dt className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium text-sand-900">
              <span>Portal</span>
              <span className="tnum text-xs font-normal text-sand-500">{productPriceLabel("portal")}</span>
            </dt>
            <dd className="mt-0.5 text-sand-600">
              Their customers see their fleet with the partner in it: work requests, vehicle history, their own
              letterhead, and attaching the quotes and invoices they already produce elsewhere. Their existing
              system stays their system.
            </dd>
          </div>
          <div>
            <dt className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium text-sand-900">
              <span>Managed</span>
              <span className="tnum text-xs font-normal text-sand-500">{productPriceLabel("managed")}</span>
            </dt>
            <dd className="mt-0.5 text-sand-600">
              Everything in Portal, plus billing their customers here: quotes and invoices built line by line,
              quote-to-invoice conversion, statements of account, payments and proofs, and cross-client analytics.
            </dd>
          </div>
          <div>
            <dt className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium text-sand-900">
              <span>Books</span>
              <span className="tnum text-xs font-normal text-sand-500">{productPriceLabel("books")}</span>
            </dt>
            <dd className="mt-0.5 text-sand-600">
              Everything in Managed, plus running the business here rather than only billing from it: profit and
              loss, cash-flow forecasting, the VAT return, expenses and receipts, suppliers, purchase orders,
              standing costs and bank reconciliation. The difference between writing the invoice and knowing
              whether the month made money.
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-ink-muted">Nothing here charges anyone.</p>
      </Disclosure>
    </PageContainer>
  );
}
