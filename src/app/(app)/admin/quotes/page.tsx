import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { dateTime } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Pager, PAGE_SIZE, pageNumber } from "@/components/ui/pager";

export const dynamic = "force-dynamic";
type Saved = {
  id: string;
  customer_name: string;
  monthly_cents: number;
  setup_cents: number;
  created_at: string;
};
export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const admin = await requireRole(["rr_admin"]),
    locale = admin.lang;
  const page = pageNumber((await searchParams).page),
    start = (page - 1) * PAGE_SIZE;
  const supabase = await createClient();
  const data = must(
    await supabase
      .from("admin_dfy_quotes")
      .select("id,customer_name,monthly_cents,setup_cents,created_at")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .order("id")
      .range(start, start + PAGE_SIZE),
    "admin:dfy-list",
  ) as Saved[] | null;
  const rows = data ?? [],
    more = rows.length > PAGE_SIZE;
  return (
    <PageContainer>
      <PageHeader
        title={t("dfy.title", locale)}
        lead={t("dfy.lead", locale)}
        locale={locale}
        actions={
          <Link
            className={buttonVariants({ variant: "primary" })}
            href="/admin/quotes/new"
          >
            {t("dfy.new", locale)}
          </Link>
        }
      />
      <Card>
        <p className="mb-4 text-sm text-sand-600">{t("dfy.newest", locale)}</p>
        {rows.length === 0 ? (
          <p>{t("dfy.empty", locale)}</p>
        ) : (
          <ul className="divide-y divide-sand-200">
            {rows.slice(0, PAGE_SIZE).map((row) => (
              <li key={row.id}>
                <Link
                  href={`/admin/quotes/${row.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-4 hover:text-brand-700"
                >
                  <div>
                    <p className="font-semibold">{row.customer_name}</p>
                    <p className="text-sm text-sand-600">
                      {dateTime(row.created_at, locale)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">
                      {rands(row.monthly_cents)} / {t("dfy.monthly", locale)}
                    </p>
                    <p className="text-sm text-sand-600">
                      {t("dfy.oneOff", locale)}: {rands(row.setup_cents)}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Pager
        page={page}
        hasOlder={more}
        href={(n) => `/admin/quotes?page=${n}`}
        label={t("ui.pages", locale)}
        newerLabel={t("ui.pageNewer", locale)}
        olderLabel={t("ui.pageOlder", locale)}
      />
    </PageContainer>
  );
}
