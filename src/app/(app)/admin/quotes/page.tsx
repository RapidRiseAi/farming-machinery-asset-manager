import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { dateTime } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DocumentsIcon, PlusIcon } from "@/components/ui/icons";
import { LinkRow, RowList } from "@/components/ui/link-row";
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
  const make = (
    <Link className={buttonVariants({ variant: "primary" })} href="/admin/quotes/new">
      <PlusIcon aria-hidden /> {t("dfy.new", locale)}
    </Link>
  );
  return (
    <PageContainer>
      <PageHeader title={t("dfy.title", locale)} lead={t("dfy.lead", locale)} locale={locale} actions={rows.length > 0 ? make : undefined} />
      {rows.length === 0 ? (
        <EmptyState icon={<DocumentsIcon aria-hidden />} title={t("dfy.empty", locale)} hint={t("dfy.emptyHint", locale)} action={make} />
      ) : (
        <>
          <RowList>
            {rows.slice(0, PAGE_SIZE).map((row) => (
              <LinkRow
                key={row.id}
                href={`/admin/quotes/${row.id}`}
                title={row.customer_name}
                sub={row.setup_cents > 0 ? `${t("dfy.oneOff", locale)}: ${rands(row.setup_cents)}` : undefined}
                meta={dateTime(row.created_at, locale)}
                figure={rands(row.monthly_cents)}
                figureNote={t("dfy.aMonth", locale)}
              />
            ))}
          </RowList>
          <p className="text-xs leading-5 text-ink-muted">{t("dfy.newest", locale)}</p>
        </>
      )}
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
