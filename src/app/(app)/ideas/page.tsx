import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { shortDate } from "@/lib/format";
import { IDEA_KINDS, IDEA_SCREENSHOT_MAX_BYTES, ideaStatusTone, type IdeaRow } from "@/lib/ideas";
import { signScreenshots } from "@/lib/ideas-server";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { PhotoFileInput } from "@/components/ui/photo-file-input";

import { sendIdea } from "./actions";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/**
 * Improve FLEETWISE (20261209200000): tell Rapid Rise what is not working, what could be
 * better, or what you wish it did, and see what became of each one.
 *
 * Only the sender's own appear (feedback_items_sel): not a colleague's, not another farm's.
 * Rapid Rise's answer shows under each; its own assessment never does.
 */
export default async function IdeasPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string; from?: string; kind?: string }>;
}) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const supabase = await createClient();

  const data = must(
    await supabase
      .from("feedback_items")
      .select("id, kind, title, body, status, reply, created_at, decided_at, screenshot_path")
      .eq("user_id", profile.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    "ideas:list",
  );
  const items = (data ?? []) as IdeaRow[];
  // Only their own rows are read above (feedback_items_sel), so every path here is theirs.
  const shotUrls = await signScreenshots(items.map((i) => i.screenshot_path));
  const defaultKind = (IDEA_KINDS as readonly string[]).includes(sp.kind ?? "") ? sp.kind : "problem";

  const sendDialog = (
    <DialogForm
      trigger={t("ideas.send", locale)}
      title={t("ideas.send", locale)}
      description={t("ideas.privacy", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={sendIdea}>
        <RequestIdInput action="ideas:send" />
        {/* The page they came from, so the first question is not "which screen". */}
        <input type="hidden" name="path" value={sp.from ?? "/ideas"} />
        <DialogFields columns={1}>
          <Field label={t("ideas.kindLabel", locale)} htmlFor="idea-kind">
            <Select id="idea-kind" name="kind" defaultValue={defaultKind}>
              {IDEA_KINDS.map((k) => (
                <option key={k} value={k}>{t(`ideas.kind.${k}`, locale)}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("ideas.titleLabel", locale)} htmlFor="idea-title" hint={t("ideas.titleHint", locale)} required>
            <Input id="idea-title" name="title" required maxLength={160} />
          </Field>
          <Field label={t("ideas.bodyLabel", locale)} htmlFor="idea-body" hint={t("ideas.bodyHint", locale)}>
            <Textarea id="idea-body" name="body" rows={5} maxLength={4000} />
          </Field>
          {/* A picture of the screen (20261210090000): the founder looked for this first. */}
          <Field label={t("ideas.screenshotLabel", locale)} htmlFor="idea-screenshot" hint={t("ideas.screenshotHint", locale)}>
            <PhotoFileInput
              id="idea-screenshot"
              name="screenshot"
              accept="image/jpeg,image/png,image/webp"
              maxBytes={IDEA_SCREENSHOT_MAX_BYTES}
              tooBigLabel={t("ideas.screenshotTooBig", locale)}
              preparingLabel={t("ideas.screenshotPreparing", locale)}
            />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("help.send", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="narrow">
      <PageHeader title={t("ideas.title", locale)} lead={t("ideas.lead", locale)} actions={sendDialog} />

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.sent ? t("ideas.sent", locale) : undefined} />

      <Card>
        <CardHeader>
          <CardTitle>{t("ideas.listTitle", locale)}</CardTitle>
        </CardHeader>
        {items.length === 0 ? (
          <p className="text-sm text-sand-600">{t("ideas.empty", locale)}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {items.map((i) => (
              <li key={i.id} className="rounded-xl border border-sand-200 bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{t(`ideas.kindShort.${i.kind}`, locale)}</Badge>
                  <Badge tone={ideaStatusTone(i.status)}>{t(`ideas.status.${i.status}`, locale)}</Badge>
                  <span className="ml-auto text-xs text-sand-500">
                    {t("ideas.sentOn", locale).replace("{date}", shortDate(i.created_at.slice(0, 10), locale))}
                  </span>
                </div>
                <p className="mt-2 font-medium text-sand-900">{i.title}</p>
                {i.body ? <p className="mt-1 whitespace-pre-line text-sm text-sand-700">{i.body}</p> : null}
                {i.screenshot_path && shotUrls.get(i.screenshot_path) ? (
                  <a
                    href={shotUrls.get(i.screenshot_path)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-2" })}
                  >
                    {t("ideas.screenshotView", locale)}
                  </a>
                ) : null}
                {i.reply ? (
                  <div className="mt-2 rounded-lg bg-brand-tint/50 px-3 py-2 text-sm text-sand-800">
                    <span className="font-semibold">{t("ideas.replyLabel", locale)}:</span> {i.reply}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-sand-500">{t("ideas.privacy", locale)}</p>
      </Card>
    </PageContainer>
  );
}
