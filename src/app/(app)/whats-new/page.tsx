import Link from "next/link";

import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { shortDate } from "@/lib/format";

import { Card } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

type Announcement = { id: string; title: string; body: string; link_path: string | null; created_at: string };

/**
 * What's new (20261209230000): every announcement Rapid Rise sent, newest first, so someone
 * who missed the notice can still read it. Every signed-in person reads the same list.
 */
export default async function WhatsNewPage() {
  const profile = await requireProfile();
  const locale = profile.lang;
  const supabase = await createClient();
  const data = must(
    await supabase
      .from("announcements")
      .select("id, title, body, link_path, created_at")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
    "whats-new:list",
  );
  const items = (data ?? []) as Announcement[];

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={t("whatsNew.title", locale)}
        lead={t("whatsNew.lead", locale)}
        actions={
          <Link href="/ideas" className={buttonVariants({ variant: "secondary" })}>
            {t("whatsNew.ideasLink", locale)}
          </Link>
        }
      />
      {items.length === 0 ? (
        <Card><p className="text-sm text-sand-600">{t("whatsNew.empty", locale)}</p></Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((a) => (
            <li key={a.id}>
              <Card>
                <p className="text-xs text-sand-500">{shortDate(a.created_at.slice(0, 10), locale)}</p>
                <h2 className="mt-1 text-base font-semibold text-sand-900">{a.title}</h2>
                {a.body ? <p className="mt-1 whitespace-pre-line text-sm text-sand-700">{a.body}</p> : null}
                {a.link_path ? (
                  <Link href={a.link_path} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-2" })}>
                    {t("whatsNew.open", locale)}
                  </Link>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
