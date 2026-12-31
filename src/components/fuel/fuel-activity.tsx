import Link from "next/link";
import type { ReactNode } from "react";
import { removeFuelRecord } from "@/app/(app)/fuel/actions";
import { FuelCost } from "@/components/fuel/fuel-cost";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogRow } from "@/components/ui/dialog-row";
import { Fact, FactList } from "@/components/ui/facts";
import { CardIcon, InTrayIcon, OutTrayIcon, RulerIcon, SwapIcon, TrashIcon } from "@/components/ui/icons";
import { RowList } from "@/components/ui/link-row";
import { dateTime, meterReading, shortDate } from "@/lib/format";
import { activityLabel, fuelLitres } from "@/lib/fuel";
import type { FuelRecord, FuelRecordKind } from "@/lib/fuel-activity";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";

/** One record about diesel, with everything its pop-up says. What a kind has not got stays null. */
export type FuelEntry = FuelRecord & {
  litres: number;
  /** What was paid for it, or what the draw cost; null when nobody knows or the reader may not see it. */
  cents: number | null;
  estimated: boolean;
  machineId: string | null;
  reading: number | null;
  activity: string | null;
  flagged: boolean;
  /** Who it was bought from: the supplier of a delivery, the garage of a card fill. */
  from: string | null;
  invoice: string | null;
  note: string | null;
  /** The driver of a draw or a fill; whoever wrote down anything else. */
  who: string;
  mine: boolean;
};

const LOOK: Record<FuelRecordKind, { icon: ReactNode; ground: string; sign: string }> = {
  in: { icon: <InTrayIcon />, ground: "bg-brand-tint text-brand-ink", sign: "+" },
  out: { icon: <OutTrayIcon />, ground: "bg-accent-tint text-accent-ink", sign: "−" },
  card: { icon: <CardIcon />, ground: "bg-accent-tint text-accent-ink", sign: "" },
  move: { icon: <SwapIcon />, ground: "bg-surface-sunken text-ink-muted", sign: "" },
  dip: { icon: <RulerIcon />, ground: "bg-surface-sunken text-ink-muted", sign: "" },
};

/** Fills a key's {words} with typed text: a function each, because a name may hold a "$". */
const say = (key: string, locale: Lang, words: Record<string, string>) =>
  Object.entries(words).reduce((text, [k, v]) => text.replace(`{${k}}`, () => v), t(key, locale));

/**
 * Every litre that moved, as a bank statement shows money: one line each, newest first, the litres signed. A line opens on
 * all there is to know about it, and there an owner or manager takes back what was written down wrong or twice. Until
 * 30 Dec 2026 a wrong draw, delivery or measurement could not be taken back anywhere.
 */
export function FuelActivityRows({ entries, tanks, machines, openable, manyTanks, canManage, locale }: {
  entries: readonly FuelEntry[];
  tanks: ReadonlyMap<string, string>;
  machines: ReadonlyMap<string, { name: string; meter: string }>;
  /** The vehicles this person has a page for: a driver's list holds only their own. */
  openable: ReadonlySet<string>;
  manyTanks: boolean;
  canManage: boolean;
  locale: Lang;
}) {
  const closeLabel = t("ui.close", locale);
  const tankOf = (id: string | undefined) => (id && tanks.get(id)) || t("fuel.tank", locale);

  return (
    <RowList>
      {entries.map((e) => {
        const look = LOOK[e.kind];
        const tank = tankOf(e.tanks[0]);
        const machine = e.machineId ? (machines.get(e.machineId)?.name ?? t("fines.unknownVehicle", locale)) : t("fuel.farmLevel", locale);
        const title = e.kind === "in" ? say("fuel.activityInto", locale, { tank })
          : e.kind === "move" ? say("fuel.activityMove", locale, { from: tank, to: tankOf(e.tanks[1]) })
          : e.kind === "dip" ? say("fuel.activityDip", locale, { tank })
          : machine;
        const litres = fuelLitres(e.litres, locale);
        const activity = e.activity ? activityLabel(e.activity, locale) : null;
        const day = shortDate(e.date, locale);
        const words = (e.kind === "in" ? [e.from, e.invoice]
          : e.kind === "out" ? [e.who, activity]
          : e.kind === "card" ? [t("fuel.onCard", locale), e.from, e.who]
          : [e.note]).filter(Boolean).join(" · ");
        const made = e.kind !== "out" && e.kind !== "card" && e.who
          ? say("fuel.writtenBy", locale, { when: dateTime(e.made, locale), who: e.who }) : dateTime(e.made, locale);
        // The tank a draw came out of only where there is room for it: it is one tap away, and the list can be narrowed to one.
        const fromTank = e.kind === "out" && manyTanks ? ` · ${tank}` : "";
        const cost = e.cents != null ? <FuelCost cents={e.cents} estimated={e.estimated} locale={locale} /> : null;
        const effects = e.kind === "in" ? [say("fuel.takeBackIn", locale, { tank })]
          : e.kind === "move" ? [t("fuel.moveUndoEffect", locale)]
          : e.kind === "dip" ? [say("fuel.takeBackDip", locale, { tank })]
          : [say("fuel.takeBackOut", locale, { tank }), ...(e.machineId ? [say("fuel.takeBackOutCost", locale, { machine })] : [])];

        return (
          <DialogRow
            key={`${e.kind}-${e.id}`}
            title={title}
            lead={<span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-base", look.ground)}>{look.icon}</span>}
            figure={<span className={e.kind === "in" ? "text-brand-ink" : undefined}>{look.sign}{litres}</span>}
            figureNote={cost ?? undefined}
            // On a phone the day stands beside what it cost, instead of a line lower with nothing next to the cost.
            sub={cost ? <span className="text-xs sm:hidden">{day}</span> : undefined}
            badges={e.flagged ? <StatusBadge tone="danger" shape="triangle" label={t("fuel.flagged", locale)} /> : undefined}
            meta={(
              <>
                <span className={cost ? "hidden sm:inline" : undefined}>{day}{words ? " · " : ""}</span>
                {words}
                {fromTank ? <span className="hidden sm:inline">{fromTank}</span> : null}
              </>
            )}
            dialogTitle={title}
            description={day}
            closeLabel={closeLabel}
          >
            {e.flagged ? <p className="mb-2 text-sm text-ink-muted">{t("fuel.anomalyHint", locale)}</p> : null}
            <FactList>
              <Fact label={t(e.kind === "dip" ? "fuel.dipLitres" : "fuel.litres", locale)} value={litres} />
              {e.kind === "out" ? <Fact label={t("fuel.tank", locale)} value={tank} /> : null}
              {e.kind === "out" || e.kind === "card" ? (
                <>
                  {e.reading != null ? <Fact label={t("fuel.meter", locale)} value={meterReading(e.reading, machines.get(e.machineId ?? "")?.meter, locale)} /> : null}
                  {e.who ? <Fact label={t("fuel.driverDrew", locale)} value={e.who} /> : null}
                  {activity ? <Fact label={t("fuel.activityLabel", locale)} value={activity} /> : null}
                </>
              ) : null}
              {e.kind === "card" && e.from ? <Fact label={t("fuelCards.garage", locale)} value={e.from} /> : null}
              {e.kind === "in" && e.from ? <Fact label={t("fuel.supplier", locale)} value={e.from} /> : null}
              {e.invoice ? <Fact label={t("fuel.invoiceNo", locale)} value={e.invoice} /> : null}
              {cost ? <Fact label={t(e.kind === "in" ? "fuel.paid" : "fuel.cost", locale)} value={cost} /> : null}
              {e.cents != null && e.litres > 0 ? <Fact label={t("fuel.pricePerLitre", locale)} value={rands(Math.round(e.cents / e.litres))} /> : null}
              {e.note ? <Fact label={t("fuel.note", locale)} value={e.note} wide /> : null}
              {e.kind !== "card" ? <Fact label={t("fuel.writtenDown", locale)} value={made} wide /> : null}
            </FactList>
            {e.machineId && openable.has(e.machineId) || (e.kind === "card" && canManage) ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {e.machineId && openable.has(e.machineId) ? (
                  <Link href={`/machines/${e.machineId}?tab=history`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("jobcards.openMachine", locale)}</Link>
                ) : null}
                {e.kind === "card" && canManage ? (
                  <Link href={`/fuel/cards?month=${e.date.slice(0, 7)}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("fuel.openCards", locale)}</Link>
                ) : null}
              </div>
            ) : null}
            {e.kind === "card" ? null : canManage ? (
              <div className="-mx-5 mt-4 flex justify-start border-t border-edge-soft px-5 pt-3">
                <ConfirmDialog
                  action={removeFuelRecord}
                  triggerVariant="ghost"
                  triggerSize="sm"
                  triggerIcon={<TrashIcon />}
                  triggerLabel={t("fuel.takeBack", locale)}
                  title={t("fuel.takeBackTitle", locale)}
                  intro={`${title}, ${litres}, ${day}`}
                  consequences={effects}
                  confirmLabel={t("fuel.takeBack", locale)}
                  cancelLabel={t("confirm.keepIt", locale)}
                  closeLabel={closeLabel}
                >
                  <input type="hidden" name="kind" value={e.kind} />
                  <input type="hidden" name="record_id" value={e.id} />
                </ConfirmDialog>
              </div>
            ) : e.mine ? (
              <p className="mt-4 border-t border-edge-soft pt-3 text-sm text-ink-muted">{t("fuel.takeBackAsk", locale)}</p>
            ) : null}
          </DialogRow>
        );
      })}
    </RowList>
  );
}
