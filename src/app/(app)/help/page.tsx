import Link from "next/link";

import { accessibleFarms, currentFarmId, effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, soft } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { featureOn, mapsAvailable } from "@/lib/features";
import { fill } from "@/lib/fill";
import { t } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { ANSWER_PAGES, answerLines, answerPages, askedPlan, guideTopics, helpReader, type HelpHas } from "@/lib/help-answers";
import { COMPANY } from "@/lib/legal";
import { moduleOn } from "@/lib/modules";

import { AnswerLines } from "@/components/ui/answer-lines";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { NewestRows } from "@/components/ui/newest-rows";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { Disclosure, DisclosureList } from "@/components/ui/disclosure";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { backHref } from "@/components/ui/back-href";
import { ChatIcon } from "@/components/ui/icons";
import { ContactCard, CustomerStatusBadge, type SupportContact } from "@/components/support/support-parts";

import { askForHelp } from "./actions";

export const dynamic = "force-dynamic";

type HelpRequest = {
  id: string;
  subject: string;
  kind: string;
  status: "open" | "waiting" | "resolved" | "closed";
  created_at: string;
  resolved_at: string | null;
  mine: boolean;
  asked_by_name: string | null;
  farm_id: string | null;
  farm_name: string | null;
  answered: boolean;
};

type FarmChoice = { id: string; name: string };

/** The questions of a business that are shown before the fold. */
const FIRST = 5;

/**
 * Asking Rapid Rise for help without leaving the product, and reading the answer here.
 *
 * == What you asked first, then the answers ===================================
 * Somebody who asked something comes back for the answer, so their questions stand first (they were under fourteen
 * folds until 31 Dec 2026). The answers below are the ones for the person's own work, and for what the business has
 * (lib/help-answers.ts). Asking us is the header's one button, and its form opens in a pop-up; each question opens its
 * own page with the conversation and a reply box.
 *
 * == Anybody signed in may ask ================================================
 * Any farm member, a driver included, and contractors too (about their own business or a
 * farm they work for). Somebody with more than one farm chooses which one it is about.
 *
 * == Whose questions =========================================================
 * Your OWN requests. The owner and managers of the selected farm also see the farm's
 * other requests (not an employee's privacy request), marked with who asked; nobody sees
 * another farm's (`my_help_requests`, 20261028100900).
 *
 * == How to reach a person ====================================================
 * The hours and the same-day promise come from the support settings row, as do the phone
 * and WhatsApp numbers, which stay hidden until Rapid Rise has confirmed and entered them.
 *
 * == What is attached =========================================================
 * The farm, its plan, who asked and the screen they came from. Never card or billing
 * details: the billing dossier built for disputes is not attached to a question.
 *
 * == Asking for a plan ========================================================
 * /billing sends a business that has no plan yet here with `?ask=plan&plan=&billing_period=`: the form is then open
 * with that written in it (`askedPlan`).
 */
export default async function HelpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; from?: string; ask?: string; plan?: string; billing_period?: string }>;
}) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const sp = await searchParams;
  const isWorkshop = profile.role === "workshop";
  const isAdmin = profile.role === "rr_admin";

  const supabase = await createClient();
  const selectedFarm = isWorkshop ? null : await currentFarmId(profile);
  const role = selectedFarm ? await effectiveFarmRole(selectedFarm, profile) : null;
  const canSeeFarm = role === "owner" || role === "manager";

  const [asked, contactRead, linkRead, farmRead, dashboard, fuel, routes, chat] = await Promise.all([
    supabase.rpc("my_help_requests", { p_farm: canSeeFarm ? selectedFarm : null }),
    supabase.rpc("support_contact"),
    isWorkshop ? supabase.from("workshop_links").select("farm_id, farms(id, name)").eq("status", "active").is("deleted_at", null) : null,
    selectedFarm ? supabase.from("farms").select("settings").eq("id", selectedFarm).maybeSingle() : null,
    farmAllows(selectedFarm, "dashboard", profile),
    farmAllows(selectedFarm, "fuel", profile),
    isAdmin || mapsAvailable(selectedFarm, profile),
    isAdmin || (selectedFarm ? featureOn("general_chat", selectedFarm) : false),
  ]);
  // must: a failed read showed "no requests" to somebody waiting on an answer.
  const requests = (must(asked, "help:my-requests") as HelpRequest[] | null) ?? [];
  // soft: only the hours and the channels; the founder's defaults stand in for them.
  const contact = ((soft(contactRead, "help:contact") as SupportContact[] | null) ?? [])[0] ?? null;

  // Which farm it is about. A contractor may ask about a linked farm or their own
  // business (the empty choice); a member of several farms picks one, the selected one first.
  let farms: FarmChoice[] = [];
  if (linkRead) {
    const links = must(linkRead, "help:linked-farms") as { farm_id: string; farms: FarmChoice | FarmChoice[] | null }[] | null;
    farms = (links ?? [])
      .flatMap((l) => (Array.isArray(l.farms) ? l.farms : l.farms ? [l.farms] : []))
      .map((f) => ({ id: f.id, name: f.name }));
  } else {
    farms = await accessibleFarms(profile);
  }
  const farmChoices = isWorkshop ? farms : farms.length > 1 ? farms : [];
  const multiFarm = new Set(requests.map((r) => r.farm_id ?? "")).size > 1;

  const openCount = requests.filter((r) => r.mine && (r.status === "open" || r.status === "waiting")).length;
  const atLimit = openCount >= 5;

  // Back to wherever they came from, when that is a real same-origin path.
  const from = backHref(sp.from, "");
  const back = from && !from.startsWith("/help") ? { href: from, label: t("help.backWhereYouWere", locale) } : undefined;

  const settings = farmRead ? (soft(farmRead, "help:settings") as { settings: Record<string, unknown> | null } | null)?.settings : null;
  const has: HelpHas = { dashboard, fuel: fuel && moduleOn(settings, "fuel"), routes, chat };
  const reader = helpReader(isAdmin ? "rr_admin" : role, isWorkshop);

  const plan = isAdmin || isWorkshop ? null : askedPlan(sp);
  const planWords = plan && {
    plan: t(`plan.${plan.plan}`, locale),
    farm: farms.find((f) => f.id === selectedFarm)?.name ?? t("help.ourBusiness", locale),
  };
  const planSays = !plan ? "" : t(plan.plan === "done_for_you" ? "help.planOurs" : plan.period === "annual" ? "help.planYearly" : "help.planMonthly", locale);

  const askDialog = (
    <DialogForm
      trigger={t("help.askTitle", locale)}
      triggerIcon={<ChatIcon />}
      title={t("help.askTitle", locale)}
      description={t(plan ? "help.planLead" : "help.lead", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
      defaultOpen={plan != null}
    >
      <form action={askForHelp}>
        <RequestIdInput action="help:ask" />
        {/* Where they came from, so the first reply is not "which screen were you on".
            Validated as a relative path in the action, and the database keeps only three
            named keys whatever this posts. */}
        <input type="hidden" name="path" value={sp.from ?? "/help"} />
        <DialogFields columns={1}>
          <Field label={t("support.askKind", locale)} htmlFor="help-kind">
            <Select id="help-kind" name="kind" defaultValue="help_request">
              <option value="help_request">{t("support.askKindQuestion", locale)}</option>
              <option value="privacy_request">{t("support.askKindPrivacy", locale)}</option>
              {!isWorkshop && canSeeFarm ? (
                <option value="export_request">{t("support.askKindExport", locale)}</option>
              ) : null}
            </Select>
          </Field>
          {farmChoices.length > 0 ? (
            <Field label={t("support.askFarm", locale)} htmlFor="help-farm">
              <Select id="help-farm" name="farm_id" defaultValue={isWorkshop ? "" : selectedFarm ?? ""}>
                {isWorkshop ? <option value="">{t("support.askFarmOwnBusiness", locale)}</option> : null}
                {farmChoices.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </Select>
            </Field>
          ) : selectedFarm ? (
            <input type="hidden" name="farm_id" value={selectedFarm} />
          ) : null}
          <Field
            label={t("help.subject", locale)}
            htmlFor="help-subject"
            hint={plan ? undefined : t("help.subjectHint", locale)}
            required
          >
            <Input id="help-subject" name="subject" required maxLength={200} defaultValue={planWords ? fill(t("help.planSubject", locale), planWords) : undefined} />
          </Field>
          <Field
            label={t(plan ? "help.yourMessage" : "help.message", locale)}
            htmlFor="help-message"
            hint={plan ? undefined : t("help.messageHint", locale)}
            required
          >
            <Textarea id="help-message" name="message" required rows={5} maxLength={4000} defaultValue={planWords ? fill(planSays, planWords) : undefined} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)} note={t("support.attachNote", locale)}>
          <SubmitButton variant="primary">{t("help.send", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={t("help.title", locale)}
        lead={t("help.leadAnswers", locale)}
        infoKey="help"
        locale={locale}
        back={back}
        // Rapid Rise opens cases for a customer from the client page, not from this form.
        actions={atLimit || isAdmin ? undefined : askDialog}
      />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("help.sent", locale) : undefined} />

      {requests.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t(requests.some((r) => !r.mine) ? "support.yoursAndFarmTitle" : "help.yoursTitle", locale)}</CardTitle>
          </CardHeader>
          {atLimit ? <p className="mb-4 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-callout-warn-ink">{t("help.atLimit", locale)}</p> : null}
          <NewestRows
            rows={requests}
            first={FIRST}
            locale={locale}
            list={(some, lie) => (
              <RowList {...lie}>
                {some.map((r) => {
                  const live = r.status === "open" || r.status === "waiting";
                  return (
                    <LinkRow
                      key={r.id}
                      href={`/help/${r.id}`}
                      title={r.subject}
                      badges={r.answered && live ? <Badge tone="ok">{t("support.newAnswer", locale)}</Badge> : <CustomerStatusBadge status={r.status} locale={locale} />}
                      meta={[
                        fill(t("help.askedOn", locale), { when: dateTime(r.created_at, locale) }),
                        !r.mine && r.asked_by_name ? fill(t("support.askedBy", locale), { name: r.asked_by_name }) : null,
                        r.kind !== "help_request" ? t(`support.kind.${r.kind}`, locale) : null,
                        multiFarm ? r.farm_name : null,
                      ].filter(Boolean).join(" · ")}
                    />
                  );
                })}
              </RowList>
            )}
          />
        </Card>
      ) : null}

      <section data-span="half" className="flex flex-col gap-2" aria-labelledby="help-quick">
        <ListHeading id="help-quick">{t("help.quickTitle", locale)}</ListHeading>
        <DisclosureList>
          {answerPages(reader, has).map((page) => (
            <Disclosure key={page} summary={t(`pageInfo.${page}Title`, locale)}>
              <AnswerLines what={t(`pageInfo.${page}What`, locale)} does={t(`pageInfo.${page}Does`, locale).split("\n").filter(Boolean)} />
              <Link href={ANSWER_PAGES[page]} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}>{t("help.goThere", locale)}</Link>
            </Disclosure>
          ))}
        </DisclosureList>
      </section>

      <section data-span="half" className="flex flex-col gap-2" aria-labelledby="help-guide">
        <ListHeading id="help-guide">{t("help.guideTitle", locale)}</ListHeading>
        <DisclosureList>
          {guideTopics(reader, has).map((topic) => (
            <Disclosure key={topic} summary={t(`help.guide.${topic}Title`, locale)}>
              <AnswerLines {...answerLines(t(`help.guide.${topic}Body`, locale))} />
            </Disclosure>
          ))}
        </DisclosureList>
      </section>

      {/* Email stays, for anybody who would rather, and for anybody who cannot sign in at
          all. Taking it away would make a locked-out customer worse off. */}
      <ContactCard contact={contact} fallbackEmail={COMPANY.email} locale={locale} />
    </PageContainer>
  );
}
