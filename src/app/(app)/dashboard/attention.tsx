import Link from "next/link";
import { t, type Lang } from "@/lib/i18n";
import { buttonVariants } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { AllClear } from "@/components/ui/empty-state";
import { ChevronRightIcon, MachinesIcon, FaultsIcon, PartsIcon, Icon, ReceiptIcon, DocumentsIcon } from "@/components/ui/icons";
import { ShowMore } from "@/components/ui/show-more";
import { ExpiryStatus, FineStatus, ServiceStatus, UrgencyStatus } from "@/components/ui/status";
import { type Attend, type AttendGroup } from "@/lib/dashboard/attention";
import { StatusBadge } from "@/components/ui/badge";
import { fill } from "@/lib/fill";

/** What the row is about, for its picture in the menu. */
const attendIcon = (s: Attend["status"]) =>
  s.kind === "urgency" ? <FaultsIcon /> : s.kind === "service" ? <PartsIcon /> : s.kind === "tyre" ? <Icon name="tyre" /> : s.kind === "fine" ? <ReceiptIcon /> : <DocumentsIcon />;

/** How many rows a phone shows before "Show more" (components/ui/show-more.tsx keeps the same number). */
const ATTENTION_FIRST = 5;
export function AttentionList({ groups, locale }: { groups: AttendGroup[]; locale: Lang }) {
  if (groups.length === 0) {
    return <AllClear title={t("dashboard.allClearTitle", locale)} hint={t("dashboard.allClearHint", locale)} />;
  }
  const badge = (s: Attend["status"]) =>
    s.kind === "urgency" ? <UrgencyStatus value={s.value} locale={locale} />
    : s.kind === "service" ? <ServiceStatus value={s.value} locale={locale} />
    : s.kind === "tyre" ? <StatusBadge label={t(s.value === "flat" ? "tyres.flat" : "tyres.treadReplace", locale)} tone="danger" shape="square" />
    : s.kind === "expiry" ? <ExpiryStatus value={s.value} locale={locale} />
    : <FineStatus value={s.value} locale={locale} />;
  return (
    <ShowMore
      label={fill(t("dashboard.attentionAll", locale), { n: String(groups.length) })}
      more={groups.length > ATTENTION_FIRST}
      boxed
      className="-mx-4 flex min-h-0 flex-1 flex-col divide-y divide-sand-200"
      region={t("dash.w.attention.title", locale)}
    >
      {groups.map((g) => {
        const [top, ...rest] = g.items;
        return (
          <li key={g.machineId} className="flex w-full items-stretch">
            <Link href={top.ctaHref} className="focus-ring flex min-h-[56px] min-w-0 flex-1 items-center gap-3 px-4 py-2.5 hover:bg-surface-hover">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 break-words font-semibold text-sand-900">{top.machineName}</span>
                  {badge(top.status)}
                </span>
                <span className="mt-0.5 line-clamp-2 text-sm text-sand-700">
                  {top.detail}
                  {top.meta ? <span className="text-sand-600"> · {top.meta}</span> : null}
                </span>
                {/* The next thing and how many more: all of them in a row were cut off in the middle. The menu lists them. */}
                {rest.length > 0 ? (
                  <span className="mt-0.5 line-clamp-2 text-sm text-sand-600">
                    + {rest.length === 1 ? rest[0].detail : fill(t("dashboard.attentionAnd", locale), { first: rest[0].detail, n: String(rest.length - 1) })}
                  </span>
                ) : null}
              </span>
              <span className={buttonVariants({ variant: "secondary", size: "sm", className: "hidden shrink-0 xl:inline-flex" })}>{top.ctaLabel}</span>
              {/* One mark at the row's end: the arrow, or the menu when there is more than one thing to do. */}
              {rest.length === 0 ? <ChevronRightIcon className="shrink-0 text-lg text-sand-400 xl:hidden" /> : null}
            </Link>
            {rest.length > 0 ? (
              <div className="flex shrink-0 items-center pr-2">
                <ActionMenu title={top.machineName} label={`${t("common.actions", locale)}: ${top.machineName}`} closeLabel={t("ui.close", locale)}>
                  {g.items.map((i) => (
                    <Link key={i.key} href={i.ctaHref} className={menuItemClass()}>{attendIcon(i.status)}
                      <span className="min-w-0">
                        <span className="block">{i.ctaLabel}</span>
                        <span className="block truncate text-xs font-normal text-sand-600">{i.detail}</span>
                      </span>
                    </Link>
                  ))}
                  <Link href={`/machines/${g.machineId}`} className={menuItemClass()}><MachinesIcon />{t("dashboard.ctaSeeMachine", locale)}</Link>
                </ActionMenu>
              </div>
            ) : null}
          </li>
        );
      })}
    </ShowMore>
  );
}
