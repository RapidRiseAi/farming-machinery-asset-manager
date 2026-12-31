import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { FuelIcon } from "@/components/ui/icons";
import { shortDate } from "@/lib/format";
import { fuelLitres } from "@/lib/fuel";
import type { TankStanding } from "@/lib/fuel-tanks";
import { t, type Lang } from "@/lib/i18n";

/** What the last measurement found, in one sentence. */
export function measuredLine(m: NonNullable<TankStanding["measured"]>, locale: Lang): string {
  const key = m.off == null ? "fuel.dipOnly" : Math.abs(m.off) < 0.5 ? "fuel.dipAgrees" : "fuel.dipLine";
  return t(key, locale)
    .replace("{date}", () => shortDate(m.on, locale))
    .replace("{dip}", () => fuelLitres(m.litres, locale))
    .replace("{count}", () => fuelLitres(m.expected, locale));
}

/**
 * One tank: what is in it, whether the last measurement agreed, and what moved since (30 Dec 2026, open request 48).
 *
 * The figure is the last measurement and everything written down after it. It was all deliveries less all draws, ever:
 * whatever was in the tank before its records began stayed missing for good, and measuring it changed nothing.
 */
export function TankCard({ name, capacity, standing: s, moves, menu, lookHref, locale }: {
  name: string;
  capacity: number | null;
  standing: TankStanding;
  /** Diesel is moved between tanks here, so what moved is one of the figures. */
  moves: boolean;
  menu?: ReactNode;
  /** Where a tank that does not add up is looked into; left out for somebody who cannot put it right. */
  lookHref?: string;
  locale: Lang;
}) {
  const holds = capacity && capacity > 0 ? capacity : null;
  const m = s.measured;
  const off = m && m.off != null && !m.close ? m.off : null;
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fuelLitres(Math.abs(n), locale)}`;
  const figures: { label: string; value: string }[] = [
    { label: t("fuel.delivered", locale), value: fuelLitres(s.bought, locale) },
    { label: t("fuel.issued", locale), value: fuelLitres(s.drawn, locale) },
    ...(moves ? [{ label: t("fuel.moved", locale), value: signed(s.moved) }] : []),
  ];

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start gap-2.5">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-tint text-lg text-brand-ink"><FuelIcon /></span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold leading-snug text-ink">{name}</h3>
          {holds ? <p className="text-xs tabular-nums text-ink-muted">{t("fuel.ofCapacity", locale).replace("{cap}", fuelLitres(holds, locale))}</p> : null}
        </div>
        {menu}
      </div>

      {s.known ? (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
            <p className={cn("text-4xl font-bold leading-none tracking-tight tabular-nums", s.belowZero ? "text-status-overdue" : "text-ink")}>{fuelLitres(s.litres, locale)}</p>
            {s.belowZero ? <StatusBadge tone="danger" shape="triangle" label={t("fuel.belowZero", locale)} /> : (
              <span className="flex items-center gap-2">
                {s.low ? <StatusBadge tone="warning" shape="triangle" label={t("fuel.runningLow", locale)} /> : null}
                {s.percent != null ? <span className="text-base font-semibold tabular-nums text-ink-muted">{s.percent}%</span> : null}
              </span>
            )}
          </div>
          {s.percent != null ? (
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
              <div className={cn("h-3 rounded-full", s.low ? "bg-status-due" : "bg-brand-500")} style={{ width: `${Math.min(100, s.percent)}%` }} />
            </div>
          ) : null}
          {s.belowZero ? <p className="mt-3 text-sm text-ink-muted">{t("fuel.belowZeroLine", locale)}</p> : null}
        </div>
      ) : (
        <div>
          <p className="text-xl font-semibold text-ink">{t("fuel.notKnown", locale)}</p>
          <p className="mt-1 text-sm text-ink-muted">{t("fuel.notKnownHint", locale)}</p>
        </div>
      )}

      {m ? (
        <div className="flex flex-col items-start gap-1.5">
          {off != null ? (
            <StatusBadge
              tone={m.large ? "danger" : off < 0 ? "warning" : "neutral"}
              shape="triangle"
              label={t(off < 0 ? "fuel.dipMissing" : "fuel.dipMore", locale).replace("{litres}", fuelLitres(Math.abs(off), locale))}
            />
          ) : null}
          <p className="text-sm text-ink-muted">{measuredLine(m, locale)}</p>
        </div>
      ) : s.known ? <p className="text-sm text-ink-muted">{t("fuel.neverMeasured", locale)}</p> : null}

      {lookHref && (s.belowZero || m?.large) ? (
        <Link href={lookHref} aria-label={`${t("fuel.lookInto", locale)}: ${name}`} className={buttonVariants({ variant: "secondary", size: "sm", className: "w-fit" })}>{t("fuel.lookInto", locale)}</Link>
      ) : null}

      {s.known || s.drawn > 0 ? (
        <div className="mt-auto border-t border-edge-soft pt-3">
          <p className="text-xs font-medium text-ink-muted">{t(s.since ? "fuel.sinceThen" : "fuel.sinceStart", locale)}</p>
          <dl className={cn("mt-1.5 grid gap-x-3", moves ? "grid-cols-3" : "grid-cols-2")}>
            {figures.map((f) => (
              <div key={f.label} className="min-w-0">
                <dt className="text-xs text-ink-muted">{f.label}</dt>
                <dd className="text-sm font-semibold tabular-nums text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </Card>
  );
}
