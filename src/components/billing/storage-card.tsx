import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/cn";
import { CountField } from "@/components/ui/count-stepper";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { StorageStatus } from "@/lib/billing/storage";
import { fill } from "@/lib/fill";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { num } from "@/lib/num";
import { gigabytes, minimumCeilingCents, percentUsed } from "@/lib/storage-allowance";
import { amountBox } from "@/lib/typed-number";

type Action = (formData: FormData) => Promise<void>;

const gb = (bytes: number, locale: Lang) => fill(t("billing.storageGb", locale), { n: num(gigabytes(bytes), 2) });

const WARNING = {
  80: { words: "billing.storageLevel80", ink: "text-status-due", bar: "bg-status-due" },
  95: { words: "billing.storageLevel95", ink: "text-status-due", bar: "bg-status-due" },
  full: { words: "billing.storageLevelFull", ink: "text-status-overdue", bar: "bg-status-overdue" },
} as const;

/**
 * The customer's pooled storage (20261118120000): how full it is, the paid 10 GB blocks and what they cost a month
 * (monthly even with yearly software), a booked reduction, and for the owner the two forms: how many blocks (a quote,
 * priced before anything is accepted) and the automatic setting (off by default, with a monthly limit that counts the
 * blocks held). Everyone with access sees how full it is; the money is the payer's (public.storage_pool_status leaves
 * it out for anybody else).
 *
 * One level bar and one button since 31 Dec 2026: seven facts and two buttons stood here for something most businesses
 * never touch. Where the allowance comes from, and the automatic setting, are in the fold.
 */
export function StorageCard({ status, locale, canChange, request, saveAuto }: {
  status: StorageStatus;
  locale: Lang;
  canChange: boolean;
  request: Action;
  saveAuto: Action;
}) {
  const percent = percentUsed(status.used_bytes, status.total_bytes);
  const warning = status.level === "ok" ? null : WARNING[status.level];
  const money = status.money;
  const lines = [
    status.blocks > 0
      ? money ? fill(t("billing.storageExtraLine", locale), { n: String(status.blocks), price: rands(money.monthly_cents) })
        : fill(t("billing.storageExtraPlain", locale), { n: String(status.blocks) })
      : null,
    status.next.blocks !== status.blocks && status.next.blocks_on
      ? status.next.blocks > 0
        ? fill(t("billing.storageFromLine", locale), { n: String(status.next.blocks), date: shortDate(status.next.blocks_on, locale) })
        : fill(t("billing.storageNoneFrom", locale), { date: shortDate(status.next.blocks_on, locale) })
      : null,
    status.next.included_bytes < status.included_bytes ? fill(t("billing.storageRenewalLine", locale), { gb: gb(status.next.total_bytes, locale) }) : null,
  ].filter((line) => line !== null);
  const price = money ? rands(money.block_monthly_cents) : "";

  return (
    <Card id="storage" className="scroll-mt-20">
      <CardHeader><CardTitle>{t("billing.storageTitle", locale)}</CardTitle></CardHeader>
      <div
        className="h-3 overflow-hidden rounded-full bg-surface-sunken" role="progressbar"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t("billing.storageTitle", locale)}
      >
        <div className={cn("h-3 rounded-full", warning?.bar ?? "bg-brand-500")} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1.5 text-sm font-semibold text-ink">
        {fill(t("billing.storageUsedLine", locale), { used: gb(status.used_bytes, locale), total: gb(status.total_bytes, locale) })}
      </p>
      {warning ? <p className={cn("mt-0.5 text-sm font-medium", warning.ink)}>{t(warning.words, locale)}</p> : null}
      {lines.map((line) => <p key={line} className="mt-0.5 text-sm text-ink-muted">{line}</p>)}

      {money && canChange ? (
        <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:grow">
          <DialogForm
            trigger={t(status.blocks > 0 ? "billing.storageChange" : "billing.storageAdd", locale)}
            triggerVariant={warning ? "primary" : "secondary"}
            title={t("billing.storageChangeTitle", locale)} description={t("billing.seePriceFirst", locale)}
            closeLabel={t("ui.close", locale)} size="md"
          >
            <form action={request}>
              <input type="hidden" name="change" value="storage" />
              <CountField
                id="storage-blocks" name="blocks" label={t("billing.storageBlocksField", locale)} hint={fill(t("billing.storageBlocksHint", locale), { price })}
                value={status.blocks + 1} min={0} max={1000} fewer={t("billing.storageFewer", locale)} more={t("billing.storageMore", locale)}
              />
              <p className="mt-4 text-sm text-ink-muted">{t("billing.storageChangeHelp", locale)}</p>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton variant="primary">{t("billing.seeCost", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        </div>
      ) : null}

      <Disclosure variant="inline" summary={t("billing.storageHow", locale)} className="mt-3">
        <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-muted">
          <p>{fill(t("billing.storageIncludedNote", locale), {
            full: String(status.full_spaces), equipment: String(status.equipment_spaces), gb: gb(status.included_bytes, locale),
          })}</p>
          <p>{t("billing.storagePoolNote", locale)}</p>
          {money ? <p>{fill(t(money.billing_period === "annual" ? "billing.storageAnnualNote" : "billing.storageMonthlyNote", locale), { price })}</p> : null}
          <p>{t("billing.storageTransferNote", locale)}</p>
          {money ? (
            <p>
              {money.auto_blocks && money.auto_ceiling_cents != null
                ? fill(t("billing.storageAutoOnLine", locale), { ceiling: rands(money.auto_ceiling_cents) })
                : t("billing.storageAutoOffLine", locale)}
            </p>
          ) : null}
          {money && canChange ? (
            <div className="mt-1">
              <DialogForm
                trigger={t("billing.storageAutoChange", locale)} triggerVariant="secondary" triggerSize="sm"
                title={t("billing.storageAutoTitle", locale)}
                description={fill(t("billing.storageAutoHelp", locale), { price, min: rands(minimumCeilingCents(status.blocks, money.block_monthly_cents)) })}
                closeLabel={t("ui.close", locale)} size="md"
              >
                <form action={saveAuto}>
                  <DialogFields>
                    <Checkbox name="auto" value="1" defaultChecked={money.auto_blocks} label={t("billing.storageAutoField", locale)} />
                    <Field label={t("billing.storageCeilingField", locale)} htmlFor="storage-ceiling">
                      <Input id="storage-ceiling" name="ceiling" inputMode="decimal" defaultValue={amountBox(money.auto_ceiling_cents)} />
                    </Field>
                    <Checkbox name="accept" value="1" label={fill(t("billing.storageAutoAccept", locale), { price })} />
                  </DialogFields>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton>{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            </div>
          ) : null}
        </div>
      </Disclosure>
    </Card>
  );
}
