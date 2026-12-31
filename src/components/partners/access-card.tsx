import { t, type Lang } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import {
  ACCESS_DAY_CHOICES,
  ACCESS_NO_END,
  CONTRACTOR_MAX_DAYS,
  DEFAULT_ACCESS_DAYS,
  daysLeft,
} from "@/lib/partner-access";
import { SubmitButton } from "@/components/ui/submit-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { BanIcon, CalendarIcon, EyeIcon } from "@/components/ui/icons";
import { setPartnerAccess, setPartnerAccessUntil, revokePartnerAccess } from "@/app/(app)/partners/actions";

export type PartnerAccess = {
  workshop_id: string;
  farm_id: string;
  name: string;
  see_all_vehicles: boolean;
  see_service_history: boolean;
  see_costs: boolean;
  see_team: boolean;
  /** When access ends; null is no end (only an approved FLEETWISE partner can have that). */
  access_until: string | null;
  /** Rapid Rise has approved this business as a FLEETWISE partner. */
  approved: boolean;
  /** When the contractor asked for more time; null once the end moves (20261208230000). */
  more_time_asked_at: string | null;
};

/** The four grants, in the order the dialog asks about them. */
function grantsOf(access: PartnerAccess) {
  return [
    { name: "see_all_vehicles", on: access.see_all_vehicles, key: "vehicles" },
    { name: "see_service_history", on: access.see_service_history, key: "history" },
    { name: "see_costs", on: access.see_costs, key: "costs" },
    { name: "see_team", on: access.see_team, key: "team" },
  ] as const;
}

/**
 * One quiet line saying what a connected contractor can see (F16).
 *
 * This used to be a card per contractor with four live checkboxes and a save button,
 * stacked above the directory, so a farm with seven contractors opened on 28 controls
 * and every connected contractor appeared twice. The screen now states the grant, and
 * changing it is a dialog behind the partner's own actions.
 */
export function PartnerAccessSummary({
  access,
  locale,
  className,
}: {
  access: PartnerAccess;
  locale: Lang;
  className?: string;
}) {
  const granted = grantsOf(access).filter((g) => g.on);
  return (
    <p className={className ?? "text-sm text-sand-600"}>
      {granted.length === 0
        ? t("access.summaryNone", locale)
        : t("access.summaryExtra", locale).replace(
            "{list}",
            granted.map((g) => t(`access.${g.key}`, locale)).join(", "),
          )}
    </p>
  );
}

/**
 * "What they can see", as a row in the partner's ActionMenu.
 *
 * Written as four plain sentences rather than four permission names, because the person
 * deciding is a farmer, not an administrator. The dialog states up front what they can
 * already see without any of them, otherwise "all off" reads as "they can see nothing",
 * which would be wrong and would make the whole thing look broken.
 *
 * The one thing with no switch is the farm's other contractors, and the dialog says so.
 * That is a competitor list; there is no version of a repair job that needs it.
 */
export function PartnerAccessDialog({
  access,
  locale,
  closeLabel,
  cancelLabel,
}: {
  access: PartnerAccess;
  locale: Lang;
  closeLabel: string;
  cancelLabel: string;
}) {
  const id = (name: string) => `acc_${access.workshop_id}_${name}`;
  return (
    <DialogForm
      triggerLook="menuItem" triggerIcon={<EyeIcon />}
      trigger={t("access.title", locale)}
      title={t("access.titleFor", locale).replace("{name}", access.name)}
      description={t("access.baseline", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={setPartnerAccess}>
        <input type="hidden" name="workshop_id" value={access.workshop_id} />
        <input type="hidden" name="farm_id" value={access.farm_id} />
        <DialogFields columns={1} className="gap-1">
          {grantsOf(access).map((g) => (
            <Checkbox
              key={g.name}
              id={id(g.name)}
              name={g.name}
              defaultChecked={g.on}
              label={t(`access.${g.key}`, locale)}
              hint={t(`access.${g.key}Hint`, locale)}
            />
          ))}
        </DialogFields>
        <p className="mt-3 text-sm text-sand-500">{t("access.neverPartners", locale)}</p>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("access.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/**
 * What a new link will open, chosen before it is sent. "Your whole fleet" starts ticked: the
 * usual reason for a link is a parts shop that needs a machine's VIN, and with nothing ticked
 * a contractor with no jobs yet would open an empty page. The farmer sees it and can untick.
 */
export function PartnerInviteGrants({ locale, idPrefix }: { locale: Lang; idPrefix: string }) {
  const none = { workshop_id: "", farm_id: "", name: "", see_all_vehicles: true, see_service_history: false, see_costs: false, see_team: false, access_until: null, approved: false, more_time_asked_at: null };
  return (
    <>
      {grantsOf(none).map((g) => (
        <Checkbox
          key={g.name}
          id={`${idPrefix}_${g.name}`}
          name={g.name}
          defaultChecked={g.on}
          label={t(`access.${g.key}`, locale)}
          hint={t(`access.${g.key}Hint`, locale)}
        />
      ))}
    </>
  );
}

/**
 * "How long" as a choice of days, or no end. The hint says the rule the database keeps: a
 * contractor without a FLEETWISE partner account gets at most seven days at a time. When the
 * contractor is known to be an approved partner the hint says that instead.
 */
export function AccessDurationField({
  locale,
  id,
  approved,
  defaultDays = DEFAULT_ACCESS_DAYS,
}: {
  locale: Lang;
  id: string;
  /** true: an approved partner; false: known not to be; undefined: not known yet (a new link). */
  approved?: boolean;
  defaultDays?: number | null;
}) {
  const hint = approved === true
    ? t("access.durationHintPartner", locale)
    : t("access.durationHint", locale).replace("{days}", String(CONTRACTOR_MAX_DAYS));
  return (
    <Field label={t("access.duration", locale)} htmlFor={id} hint={hint}>
      <Select id={id} name="access_days" defaultValue={defaultDays == null ? ACCESS_NO_END : String(defaultDays)}>
        {ACCESS_DAY_CHOICES.map((d) => (
          <option key={d} value={String(d)} disabled={approved === false && d > CONTRACTOR_MAX_DAYS}>
            {(d === 1 ? t("access.oneDay", locale) : t("access.nDays", locale).replace("{n}", String(d)))}
          </option>
        ))}
        <option value={ACCESS_NO_END} disabled={approved === false}>
          {t("access.noEnd", locale)}
        </option>
      </Select>
    </Field>
  );
}

/** One line under the grants: when access ends, or that it does not. */
export function PartnerAccessEnd({
  access,
  locale,
  className,
}: {
  access: PartnerAccess;
  locale: Lang;
  className?: string;
}) {
  const left = daysLeft(access.access_until);
  return (
    <>
      <p className={className ?? "text-sm text-sand-600"}>
        {access.access_until == null
          ? t("access.endsNever", locale)
          : t("access.endsOn", locale)
              .replace("{date}", () => dateTime(access.access_until, locale))
              .replace("{left}", () =>
                left === 1 ? t("access.oneDayLeft", locale) : t("access.nDaysLeft", locale).replace("{n}", String(left ?? 0)),
              )}
      </p>
      {access.more_time_asked_at ? (
        <p className="text-sm font-semibold text-status-due" data-more-time-asked="">
          {t("access.moreTimeAsked", locale).replace("{when}", () => dateTime(access.more_time_asked_at, locale))}
        </p>
      ) : null}
    </>
  );
}

/** "How long they have access", as a row in the partner's ActionMenu. Also how to renew. */
export function PartnerAccessDurationDialog({
  access,
  locale,
  closeLabel,
  cancelLabel,
}: {
  access: PartnerAccess;
  locale: Lang;
  closeLabel: string;
  cancelLabel: string;
}) {
  return (
    <DialogForm
      triggerLook="menuItem" triggerIcon={<CalendarIcon />}
      trigger={t("access.changeDuration", locale)}
      title={t("access.changeDurationFor", locale).replace("{name}", () => access.name)}
      description={t("access.changeDurationHint", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={setPartnerAccessUntil}>
        <input type="hidden" name="workshop_id" value={access.workshop_id} />
        <input type="hidden" name="farm_id" value={access.farm_id} />
        <PartnerAccessEnd access={access} locale={locale} className="mb-3 text-sm text-sand-600" />
        <DialogFields columns={1}>
          <AccessDurationField
            locale={locale}
            id={`dur_${access.workshop_id}`}
            approved={access.approved}
            defaultDays={access.approved && access.access_until == null ? null : DEFAULT_ACCESS_DAYS}
          />
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("access.saveDuration", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** Disconnect, as the last row in the partner's ActionMenu. Access stops at once. */
export function PartnerDisconnect({
  access,
  locale,
  closeLabel,
}: {
  access: PartnerAccess;
  locale: Lang;
  closeLabel: string;
}) {
  return (
    <ConfirmDialog
      action={revokePartnerAccess}
      triggerLook="menuItem" triggerIcon={<BanIcon />}
      triggerLabel={t("access.disconnect", locale)}
      title={t("access.disconnectTitle", locale)}
      intro={t("access.disconnectBody", locale).replace("{name}", access.name)}
      consequences={[t("access.disconnectConsequence", locale)]}
      footnote={t("access.disconnectFootnote", locale)}
      confirmLabel={t("access.disconnect", locale)}
      cancelLabel={t("common.cancel", locale)}
      closeLabel={closeLabel}
    >
      <input type="hidden" name="workshop_id" value={access.workshop_id} />
      <input type="hidden" name="farm_id" value={access.farm_id} />
    </ConfirmDialog>
  );
}
