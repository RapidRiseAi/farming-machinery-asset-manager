import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import { IDEA_STATUSES, isOpenIdea, type IdeaRow, type IdeaStatus } from "@/lib/ideas";
import { signScreenshots } from "@/lib/ideas-server";

import { Card } from "@/components/ui/card";
import { Badge, StatusBadge, type StatusLook } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ChatIcon } from "@/components/ui/icons";
import { segmentClass, segmentCountClass, segmentedBarClass } from "@/components/ui/segmented";
import { Photo } from "@/components/ui/photo";
import { Flash } from "@/components/ui/flash";
import { Fact, FactList } from "@/components/ui/facts";
import { SelectField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Disclosure } from "@/components/ui/disclosure";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";

import { decideIdea, saveAssessment } from "./actions";

export const dynamic = "force-dynamic";

type AdminIdea = IdeaRow & {
  user_id: string;
  farm_id: string | null;
  workshop_id: string | null;
  page_path: string | null;
  app_version: string | null;
  is_test: boolean;
};

/** Where an idea stands: shape, word and colour. */
const IDEA_LOOK: Record<IdeaStatus, StatusLook> = {
  received: { tone: "neutral", shape: "ring" },
  looking: { tone: "info", shape: "clock" },
  planned: { tone: "brand", shape: "half" },
  built: { tone: "ok", shape: "check" },
  not_now: { tone: "neutral", shape: "dash" },
};

const SHOWS = ["new", "open", "all"] as const;
type Show = (typeof SHOWS)[number];

/**
 * Rapid Rise's inbox of ideas and app problems (20261209200000). Every one, newest first,
 * with who sent it and from where; answer each with a status and a note the sender reads.
 * The assessment beside each is Rapid Rise's alone (the on-demand ideas report, or typed).
 * Test accounts are left out unless asked for, as on the admin home.
 */
export default async function AdminIdeasPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; test?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const show: Show = (SHOWS as readonly string[]).includes(sp.show ?? "") ? (sp.show as Show) : "open";
  const withTest = sp.test === "1";
  const supabase = await createClient();

  const data = must(
    await supabase
      .from("feedback_items")
      .select("id, user_id, farm_id, workshop_id, kind, title, body, page_path, app_version, status, reply, created_at, decided_at, is_test, screenshot_path")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500),
    "admin-ideas:list",
  );
  const all = ((data ?? []) as AdminIdea[]).filter((i) => withTest || !i.is_test);
  const items = all.filter((i) => (show === "all" ? true : show === "new" ? i.status === "received" : isOpenIdea(i.status)));

  // Who sent each, and from which business: read by id, never all users.
  const userIds = [...new Set(items.map((i) => i.user_id))];
  const farmIds = [...new Set(items.map((i) => i.farm_id).filter((x): x is string => !!x))];
  const shopIds = [...new Set(items.map((i) => i.workshop_id).filter((x): x is string => !!x))];
  const ideaIds = items.map((i) => i.id);
  // The sender's screenshot, signed for an hour (20261210090000).
  const shotUrls = await signScreenshots(items.map((i) => i.screenshot_path));
  const results = await Promise.all([
    userIds.length ? supabase.from("users").select("id, name, role").in("id", userIds) : Promise.resolve({ data: [], error: null }),
    farmIds.length ? supabase.from("farms").select("id, name").in("id", farmIds) : Promise.resolve({ data: [], error: null }),
    shopIds.length ? supabase.from("workshops").select("id, name, trading_name").in("id", shopIds) : Promise.resolve({ data: [], error: null }),
    ideaIds.length ? supabase.from("feedback_assessments").select("feedback_id, assessment, assessed_at").in("feedback_id", ideaIds) : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll(results, "admin-ideas:context");
  const [{ data: uData }, { data: fData }, { data: wData }, { data: aData }] = results;
  const userName = new Map(((uData ?? []) as { id: string; name: string; role: string }[]).map((u) => [u.id, u]));
  const farmName = new Map(((fData ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]));
  const shopName = new Map(((wData ?? []) as { id: string; name: string; trading_name: string | null }[]).map((w) => [w.id, w.trading_name || w.name]));
  const assessmentOf = new Map(((aData ?? []) as { feedback_id: string; assessment: string; assessed_at: string }[]).map((a) => [a.feedback_id, a]));

  const qs = (next: Partial<{ show: Show; test: boolean }>) => {
    const p = new URLSearchParams();
    const s = next.show ?? show;
    if (s !== "open") p.set("show", s);
    if (next.test ?? withTest) p.set("test", "1");
    const q = p.toString();
    return q ? `/admin/ideas?${q}` : "/admin/ideas";
  };
  const back = qs({});
  const counts = {
    new: all.filter((i) => i.status === "received").length,
    open: all.filter((i) => isOpenIdea(i.status)).length,
    all: all.length,
  };

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminIdeas.title", locale)}
        lead={t("adminIdeas.lead", locale)}
        actions={
          <Link href={qs({ test: !withTest })} className={buttonVariants({ variant: "secondary" })}>
            {t(withTest ? "adminIdeas.hideTest" : "adminIdeas.showTest", locale)}
          </Link>
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />

      <nav className={segmentedBarClass("sm:max-w-md")} aria-label={t("adminIdeas.title", locale)}>
        {SHOWS.map((s) => (
          <Link
            key={s}
            href={qs({ show: s })}
            aria-current={s === show ? "page" : undefined}
            className={segmentClass(s === show)}
          >
            {t(s === "new" ? "adminIdeas.filterNew" : s === "open" ? "adminIdeas.filterOpen" : "adminIdeas.filterAll", locale)}
            <span className={segmentCountClass(s === show)}>{counts[s]}</span>
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <EmptyState icon={<ChatIcon />} title={t("adminIdeas.empty", locale)} hint={t("adminIdeas.emptyHint", locale)} />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((i) => {
            const who = userName.get(i.user_id);
            const business = i.farm_id ? farmName.get(i.farm_id) : i.workshop_id ? shopName.get(i.workshop_id) : null;
            const assessed = assessmentOf.get(i.id);
            return (
              <li key={i.id} id={`idea-${i.id}`}>
                <Card>
                  <h2 className="break-words text-base font-semibold leading-snug text-ink">{i.title}</h2>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-ink-muted">
                    <Badge tone={i.kind === "problem" ? "danger" : "neutral"}>{t(`ideas.kindShort.${i.kind}`, locale)}</Badge>
                    <StatusBadge {...IDEA_LOOK[i.status]} label={t(`ideas.status.${i.status}`, locale)} />
                    {i.is_test ? <Badge>{t("adminHome.testBadge", locale)}</Badge> : null}
                    <span>{dateTime(i.created_at, locale)}</span>
                  </div>
                  {i.body ? <p className="mt-3 whitespace-pre-line break-words text-sm text-ink">{i.body}</p> : null}
                  {i.screenshot_path && shotUrls.get(i.screenshot_path) ? (
                    <a
                      href={shotUrls.get(i.screenshot_path)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="focus-ring mt-3 block w-full max-w-md overflow-hidden rounded-xl border border-sand-200"
                    >
                      <Photo
                        src={shotUrls.get(i.screenshot_path)}
                        alt={t("ideas.screenshotView", locale)}
                        size="detail"
                        className="aspect-[16/10] w-full"
                        fit="contain"
                      />
                    </a>
                  ) : null}
                  <FactList className="mt-3">
                    <Fact
                      label={t("adminIdeas.from", locale)}
                      value={[who?.name, business].filter(Boolean).join(" · ") || t("adminIdeas.fromGone", locale)}
                    />
                    {i.page_path ? <Fact label={t("adminIdeas.page", locale)} value={i.page_path} /> : null}
                    {i.reply ? <Fact label={t("ideas.replyLabel", locale)} value={i.reply} /> : null}
                  </FactList>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <DialogForm
                      trigger={t("adminIdeas.decide", locale)}
                      triggerVariant={isOpenIdea(i.status) ? "primary" : "secondary"}
                      triggerSize="sm"
                      title={t("adminIdeas.decide", locale)}
                      description={i.title}
                      closeLabel={t("ui.close", locale)}
                      size="md"
                    >
                      <form action={decideIdea}>
                        <input type="hidden" name="id" value={i.id} />
                        <input type="hidden" name="back" value={back} />
                        <DialogFields columns={1}>
                          <SelectField name="status" label={t("adminIdeas.statusLabel", locale)} defaultValue={i.status}>
                            {IDEA_STATUSES.map((s) => (
                              <option key={s} value={s}>{t(`ideas.status.${s}`, locale)}</option>
                            ))}
                          </SelectField>
                          <TextareaField
                            name="reply"
                            rows={3}
                            maxLength={2000}
                            label={t("adminIdeas.replyLabel", locale)}
                            hint={t("adminIdeas.replyHint", locale)}
                            defaultValue={i.reply ?? ""}
                          />
                        </DialogFields>
                        <DialogActions cancelLabel={t("common.cancel", locale)}>
                          <SubmitButton variant="primary">{t("adminIdeas.save", locale)}</SubmitButton>
                        </DialogActions>
                      </form>
                    </DialogForm>
                    <DialogForm
                      trigger={t(assessed ? "adminIdeas.assessmentEdit" : "adminIdeas.assessmentAdd", locale)}
                      triggerVariant="secondary"
                      triggerSize="sm"
                      title={t("adminIdeas.assessmentTitle", locale)}
                      description={i.title}
                      closeLabel={t("ui.close", locale)}
                      size="lg"
                    >
                      <form action={saveAssessment}>
                        <input type="hidden" name="id" value={i.id} />
                        <input type="hidden" name="back" value={back} />
                        <DialogFields columns={1}>
                          <TextareaField
                            name="assessment"
                            rows={8}
                            maxLength={12000}
                            label={t("adminIdeas.assessmentTitle", locale)}
                            defaultValue={assessed?.assessment ?? ""}
                            required
                          />
                        </DialogFields>
                        <DialogActions cancelLabel={t("common.cancel", locale)}>
                          <SubmitButton variant="primary">{t("adminIdeas.assessmentSave", locale)}</SubmitButton>
                        </DialogActions>
                      </form>
                    </DialogForm>
                  </div>

                  {/* Read here; changed in its own dialog (a screen shows what is, a button asks). */}
                  {assessed ? (
                    <Disclosure variant="inline" summary={t("adminIdeas.assessmentTitle", locale)} className="mt-3">
                      <p className="whitespace-pre-line break-words text-sm text-ink-muted">{assessed.assessment}</p>
                    </Disclosure>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}
