import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import type { TyreMachine } from "@/lib/tyre-read";
import { doubledPlaces, millimetres, tyrePlace, tyreTitle, kilopascal } from "@/lib/tyre-words";
import { ratePhrase, treadLook, treadVerdict, tyreSize, type TyreLifeRow } from "@/lib/tyres";
import { CheckTyresDialog, SwapTyresDialog, TreadBar } from "./tyre-forms";
import { ActionMenu } from "@/components/ui/action-menu";
import { SwapIcon } from "@/components/ui/icons";

/** "Bridgestone Dueler A/T 001 · 265/65R17". */
const fullName = (r: TyreLifeRow, locale: Lang) => [tyreTitle(r, locale), tyreSize(r)].filter(Boolean).join(" · ");

/**
 * One tyre of a list: its place or its name, what is left of it, and a word only when there is something to do. That a
 * tyre is fine is what the bar says. `named` when its row must say which tyre it is.
 */
export function TyreRow({ row, title, named, badges, doubled = false, locale }: { row: TyreLifeRow; title: string; named?: string | null; badges?: ReactNode; doubled?: boolean; locale: Lang }) {
  const verdict = treadVerdict(row);
  const look = treadLook(verdict);
  const rate = ratePhrase(row);
  const flat = row.latest_pressure_kpa === 0;
  const facts = [
    row.latest_tread_mm != null && row.latest_checked_on ? t("tyres.measuredOn", locale).replace("{date}", shortDate(row.latest_checked_on, locale)) : null,
    row.latest_pressure_kpa ? kilopascal(row.latest_pressure_kpa) : null,
    rate ? t(rate.key, locale).replace("{amount}", () => rands(rate.cents)) : null,
  ].filter(Boolean).join(" · ");
  return (
    <LinkRow
      href={`/tyres/${row.tyre_id}`}
      title={title}
      figure={row.latest_tread_mm != null ? millimetres(row.latest_tread_mm) : undefined}
      figureNote={row.latest_tread_mm != null && row.new_tread_mm != null ? <TreadBar row={row} locale={locale} className="ml-auto mt-1.5 h-1.5 w-16" /> : undefined}
      sub={named || facts || undefined}
      badges={
        <>
          {badges}
          {flat && row.status !== "scrapped" ? <StatusBadge label={t("tyres.flat", locale)} tone="danger" shape="square" /> : null}
          {verdict !== "ok" && row.status !== "scrapped" ? <StatusBadge label={t(look.labelKey, locale)} tone={look.tone} shape={look.shape} /> : null}
          {doubled ? <Badge tone="warning">{t("tyres.doubled", locale)}</Badge> : null}
        </>
      }
      meta={named && facts ? facts : undefined}
    />
  );
}

/**
 * The tyres of one vehicle, in the order somebody walks round it, with what is done to all of them at once. When they are
 * all the same tyre its name is said once, not five times.
 */
export function VehicleTyres({ name, machine, tyres, shown = tyres, canManage, locale, from, title, badge, extra }: {
  name: string;
  /** Left out when the vehicle is not among those a tyre can go on: then nothing is moved from here. */
  machine: TyreMachine | undefined;
  /** Every tyre on it, for the forms and for two at one place; `shown` are those the list was cut down to. */
  tyres: TyreLifeRow[];
  shown?: TyreLifeRow[];
  canManage: boolean;
  locale: Lang;
  from: string;
  /** On the vehicle's own page the card is called "Tyres". */
  title?: ReactNode;
  badge?: ReactNode;
  /** More rows for the card's menu. */
  extra?: ReactNode;
}) {
  const same = new Set(tyres.map((r) => fullName(r, locale))).size === 1 && tyres.length > 1 ? fullName(tyres[0], locale) : null;
  const doubled = doubledPlaces(tyres);
  return (
    <Card flush>
      <div className="px-4 pt-4 sm:px-5 sm:pt-5">
        <CardHeader
          className={same ? "mb-3" : "mb-2"}
          action={canManage ? (
            <div className="flex items-center gap-1">
              <CheckTyresDialog tyres={tyres} machine={machine} locale={locale} from={from} triggerVariant="secondary" triggerSize="sm" />
              {(machine && tyres.length > 1) || extra ? (
                <ActionMenu title={name} label={`${t("common.actions", locale)}: ${name}`} closeLabel={t("ui.close", locale)}>
                  {machine && tyres.length > 1 ? <SwapTyresDialog tyres={tyres} machine={machine} locale={locale} from={from} triggerLook="menuItem" triggerIcon={<SwapIcon />} /> : null}
                  {extra}
                </ActionMenu>
              ) : null}
            </div>
          ) : undefined}
        >
          <CardTitle>{title ?? (machine ? <Link href={`/machines/${machine.id}`} className="focus-ring rounded hover:underline">{name}</Link> : name)}</CardTitle>
          {same || badge ? (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">{badge}{same}</p>
          ) : null}
        </CardHeader>
      </div>
      <RowList bare className="border-t border-edge-soft">
        {shown.map((r) => (
          <TyreRow key={r.tyre_id} row={r} title={tyrePlace(r, locale)} named={same ? null : fullName(r, locale)} doubled={doubled.has(r.tyre_id)} locale={locale} />
        ))}
      </RowList>
    </Card>
  );
}
