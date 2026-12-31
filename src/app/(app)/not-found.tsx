import Link from "next/link";
import { getProfile } from "@/lib/auth";
import { deviceLocale } from "@/lib/locale";
import { t } from "@/lib/i18n";
import { buttonVariants } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import { PageContainer } from "@/components/ui/page-header";

/**
 * A record that is gone, or a link that is old, for somebody who is signed in (28 Dec 2026, open request 48). The root
 * 404 has no menu and speaks the phone's language, so an Afrikaans person on an English phone read English and lost
 * their way around. Inside the app the menu stays, and the words are the person's own.
 */
export default async function NotFoundInApp() {
  const profile = await getProfile().catch(() => null);
  const locale = profile?.lang ?? (await deviceLocale());
  return (
    <PageContainer size="narrow">
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-sand-200 bg-surface px-6 py-12 text-center shadow-card">
        <span aria-hidden className="grid size-12 place-items-center rounded-full bg-brand-tint text-2xl text-brand-ink"><SearchIcon /></span>
        <div className="flex flex-col gap-1.5">
          <h1 className="text-xl font-bold tracking-tight text-heading">{t("notFound.title", locale)}</h1>
          <p className="mx-auto max-w-sm text-sm text-ink-muted">{t("notFound.body", locale)}</p>
        </div>
        <Link href="/home" className={buttonVariants({ variant: "primary" })}>{t("notFound.home", locale)}</Link>
      </div>
    </PageContainer>
  );
}
