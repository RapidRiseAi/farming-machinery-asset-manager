import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime, num } from "@/lib/format";
import { isUuid } from "@/lib/ids";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Flash } from "@/components/ui/flash";
import { SelectField, TextField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RequestIdInput } from "@/components/ui/request-id-input";

import { sendAnnouncement } from "./actions";

export const dynamic = "force-dynamic";

type Sent = { id: string; title: string; body: string; audience: string; link_path: string | null; sent_count: number; created_at: string };
const AUDIENCES = ["everyone", "farm_admins", "partners", "drivers"] as const;

/**
 * Announcements (20261209230000): write one, choose who gets it, send. Each person in the group
 * gets it in the app; every one stays on What's new. Listed here with how many it reached.
 */
export default async function AdminAnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const supabase = await createClient();
  const data = must(
    await supabase
      .from("announcements")
      .select("id, title, body, audience, link_path, sent_count, created_at")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
    "admin-announcements:list",
  );
  const items = (data ?? []) as Sent[];
  const justSent = sp.sent && isUuid(sp.sent) ? items.find((i) => i.id === sp.sent) : undefined;

  const writeDialog = (
    <DialogForm
      trigger={t("adminAnnounce.send", locale)}
      title={t("adminAnnounce.send", locale)}
      description={t("adminAnnounce.lead", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={sendAnnouncement}>
        <RequestIdInput action="announce:send" />
        <DialogFields columns={1}>
          <TextField name="title" label={t("adminAnnounce.titleLabel", locale)} hint={t("adminAnnounce.titleHint", locale)} maxLength={120} required />
          <TextareaField name="body" rows={4} maxLength={2000} label={t("adminAnnounce.bodyLabel", locale)} hint={t("adminAnnounce.bodyHint", locale)} />
          <SelectField name="audience" label={t("adminAnnounce.audienceLabel", locale)} defaultValue="everyone">
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>{t(`adminAnnounce.audience.${a}`, locale)}</option>
            ))}
          </SelectField>
          <TextField name="link" label={t("adminAnnounce.linkLabel", locale)} hint={t("adminAnnounce.linkHint", locale)} maxLength={200} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("adminAnnounce.sendNow", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <PageContainer size="narrow">
      <PageHeader title={t("adminAnnounce.title", locale)} lead={t("adminAnnounce.lead", locale)} actions={writeDialog} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={justSent ? t("adminAnnounce.sent", locale).replace("{n}", num(justSent.sent_count)) : undefined} />

      {items.length === 0 ? (
        <Card><p className="text-sm text-sand-600">{t("adminAnnounce.empty", locale)}</p></Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((a) => (
            <li key={a.id}>
              <Card>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="brand">{t(`adminAnnounce.audience.${a.audience}`, locale)}</Badge>
                  <Badge tone="neutral">{t("adminAnnounce.reached", locale).replace("{n}", num(a.sent_count))}</Badge>
                  <span className="ml-auto text-xs text-sand-500">{dateTime(a.created_at, locale)}</span>
                </div>
                <p className="mt-2 font-semibold text-sand-900">{a.title}</p>
                {a.body ? <p className="mt-1 whitespace-pre-line text-sm text-sand-700">{a.body}</p> : null}
                {a.link_path ? <p className="mt-1 text-xs text-sand-500">{a.link_path}</p> : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
