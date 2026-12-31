import { acknowledgeFault, assignFault, reopenFault, resolveFault, startFault } from "@/app/(app)/faults/actions";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { CheckIcon, UndoIcon, EyeIcon, PlayIcon, UserIcon } from "@/components/ui/icons";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, type Lang } from "@/lib/i18n";
import { withCurrent } from "@/lib/people";
import type { FaultAction } from "@/lib/fault-standing";

type Fault = { id: string; assignedTo: string | null };
type Person = { id: string; name: string };

/** Where the save goes back to: the problem's own page when it was pressed there, else the list as it was filtered. */
function Which({ id, here }: { id: string; here: boolean }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      {here ? <input type="hidden" name="from" value="detail" /> : null}
    </>
  );
}

/**
 * The things to do with a problem that are not its next step: who will look at it, seen, started, sorted, and putting a
 * sorted one back. One menu for the list and for the problem's own page (31 Dec 2026); each had its own copy.
 */
export function FaultMenu({ fault, actions, title, team, names, here = false, locale }: {
  fault: Fault;
  /** From `faultActions`, less what the page already has as a button. */
  actions: readonly FaultAction[];
  /** The vehicle, so the menu says what it is about. */
  title: string;
  team: readonly { id: string; name: string | null }[];
  names: ReadonlyMap<string, string>;
  /** On the problem's own page. */
  here?: boolean;
  locale: Lang;
}) {
  if (actions.length === 0) return null;
  const people: Person[] = withCurrent(team, fault.assignedTo, names);
  const closeLabel = t("ui.close", locale);
  return (
    <ActionMenu title={title} label={t("common.actions", locale)} closeLabel={closeLabel}>
      {actions.includes("give") && people.length > 0 ? (
        <DialogForm triggerLook="menuItem" triggerIcon={<UserIcon />} trigger={t("faults.assign", locale)} title={t("faults.assign", locale)} description={title} closeLabel={closeLabel} size="md">
          <form action={assignFault}>
            <Which id={fault.id} here={here} />
            <DialogFields columns={1}>
              <Field label={t("faults.assignTo", locale)} htmlFor={`fault-to-${fault.id}`}>
                <Select id={`fault-to-${fault.id}`} name="assigned_to" defaultValue={fault.assignedTo ?? ""}>
                  <option value="">{t("faults.nobodyYet", locale)}</option>
                  {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              </Field>
            </DialogFields>
            <DialogActions cancelLabel={t("common.cancel", locale)}>
              <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
      ) : null}
      {actions.includes("sorted") ? <FaultSorted id={fault.id} title={title} look="menuItem" here={here} locale={locale} /> : null}
      {actions.includes("start") ? (
        <form action={startFault}><Which id={fault.id} here={here} /><SubmitButton look="menuItem" leftIcon={<PlayIcon />}>{t("faults.startWork", locale)}</SubmitButton></form>
      ) : null}
      {actions.includes("seen") ? (
        <form action={acknowledgeFault}><Which id={fault.id} here={here} /><SubmitButton look="menuItem" leftIcon={<EyeIcon />}>{t("faults.acknowledge", locale)}</SubmitButton></form>
      ) : null}
      {actions.includes("reopen") ? (
        <form action={reopenFault}><Which id={fault.id} here={here} /><SubmitButton look="menuItem" leftIcon={<UndoIcon />}>{t("faults.reopen", locale)}</SubmitButton></form>
      ) : null}
    </ActionMenu>
  );
}

/**
 * "It's sorted". It takes the problem off the list, so it asks first (6 Dec 2026: it was one tap with no way back); a
 * sorted one can be put back from its own page.
 */
export function FaultSorted({ id, title, look = "button", here = false, locale }: { id: string; title: string; look?: "button" | "menuItem"; here?: boolean; locale: Lang }) {
  return (
    <DialogForm
      triggerLook={look} triggerVariant="secondary" triggerIcon={<CheckIcon />}
      trigger={t("faults.itsSorted", locale)} title={t("faults.itsSorted", locale)} description={title} closeLabel={t("ui.close", locale)} size="md"
    >
      <form action={resolveFault}>
        <Which id={id} here={here} />
        <p className="text-sm text-ink-muted">{t("faults.sortedConfirm", locale)}</p>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("faults.itsSorted", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
