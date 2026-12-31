import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { dateTime } from "@/lib/format";
import {
  canTypeValue,
  CONFLICT_COLUMNS,
  conflictFieldLabel,
  conflictTitle,
  conflictValue,
  valueKind,
  type ConflictRow,
} from "@/lib/conflicts";
import { conflictHref, conflictNames } from "@/lib/conflicts-server";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Fact, FactList } from "@/components/ui/facts";
import { Flash } from "@/components/ui/flash";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ChoiceRadio } from "@/components/preferences/choice-radio";

import { canDecide } from "../can-decide";
import { decideConflict } from "../actions";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One clash (20261217090000): what the record said when the second person's screen was drawn, what
 * each person changed it to and when, and (for an owner or a manager) the choice. Until someone
 * decides, the record keeps the change that arrived first.
 */
export default async function ConflictPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; decided?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id)) notFound();
  const profile = await requireProfile();
  const locale = profile.lang;
  const supabase = await createClient();

  const data = must(await supabase.from("edit_conflicts").select(CONFLICT_COLUMNS).eq("id", id).maybeSingle(), "conflicts:one");
  if (!data) notFound();
  const c = data as unknown as ConflictRow;
  const [names, href, decider] = await Promise.all([conflictNames(supabase, [c]), conflictHref(supabase, c), canDecide(c, profile)]);
  const who = (person: string | null) => (person && names.people[person]) || t("conflicts.someone", locale);
  const theirs = who(c.theirs_by);
  const mine = who(c.mine_by);
  const value = (column: string, v: unknown) => conflictValue(c.entity, column, v, locale, names);
  const fields = Object.entries(c.fields);

  const decideDialog =
    c.status === "open" && decider ? (
      <DialogForm
        trigger={t("conflicts.decide", locale)}
        title={t("conflicts.decideTitle", locale)}
        description={t("conflicts.decideHelp", locale)}
        closeLabel={t("ui.close", locale)}
        size="md"
      >
        <form action={decideConflict}>
          <input type="hidden" name="conflict_id" value={c.id} />
          <DialogFields columns={1}>
            {c.kind === "delete" ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold text-sand-900">{t("conflicts.deleteQuestion", locale)}</legend>
                <ChoiceRadio
                  name="choice"
                  value="keep"
                  defaultChecked
                  label={t("conflicts.keepIt", locale)}
                  hint={t("conflicts.keepItHint", locale).replace("{theirs}", theirs)}
                />
                <ChoiceRadio
                  name="choice"
                  value="delete"
                  label={t("conflicts.deleteIt", locale)}
                  hint={t("conflicts.deleteItHint", locale).replace("{mine}", mine)}
                />
              </fieldset>
            ) : (
              fields.map(([column, f]) => {
                const typeable = canTypeValue(valueKind(c.entity, column));
                const kind = valueKind(c.entity, column);
                return (
                  <fieldset key={column} className="flex flex-col gap-2">
                    <legend className="mb-1 text-sm font-semibold text-sand-900">{conflictFieldLabel(column, locale)}</legend>
                    <ChoiceRadio
                      name={`choice_${column}`}
                      value="theirs"
                      defaultChecked
                      label={value(column, f.theirs)}
                      hint={t("conflicts.choiceBy", locale).replace("{name}", theirs)}
                    />
                    <ChoiceRadio
                      name={`choice_${column}`}
                      value="mine"
                      label={value(column, f.mine)}
                      hint={t("conflicts.choiceBy", locale).replace("{name}", mine)}
                    />
                    {typeable ? (
                      <>
                        <ChoiceRadio name={`choice_${column}`} value="typed" label={t("conflicts.somethingElse", locale)} />
                        <Field label={t("conflicts.typedLabel", locale)} htmlFor={`typed-${column}`} hint={t("conflicts.typedHint", locale)}>
                          <Input
                            id={`typed-${column}`}
                            name={`typed_${column}`}
                            type={kind === "date" ? "date" : "text"}
                            inputMode={kind === "number" || kind === "money" ? "decimal" : undefined}
                            maxLength={4000}
                          />
                        </Field>
                      </>
                    ) : null}
                  </fieldset>
                );
              })
            )}
          </DialogFields>
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary">{t("conflicts.saveDecision", locale)}</SubmitButton>
          </DialogActions>
        </form>
      </DialogForm>
    ) : null;

  const standing = c.status === "open"
    ? <Badge tone="warning">{t("conflicts.needsDecision", locale)}</Badge>
    : <Badge tone="ok">{t("conflicts.decided", locale)}</Badge>;
  const choose = c.status === "open" ? (
    <div className="mt-4 border-t border-edge-soft pt-4">
      <p className="text-sm text-ink-muted">{t(decider ? "conflicts.youDecide" : "conflicts.managerDecides", locale)}</p>
      {decideDialog ? <div className="mt-3">{decideDialog}</div> : null}
    </div>
  ) : null;

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={conflictTitle(c, locale)}
        lead={c.kind === "delete" ? t("conflicts.leadDelete", locale) : t("conflicts.leadEdit", locale)}
        back={{ href: "/conflicts", label: t("conflicts.title", locale) }}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.decided ? t("conflicts.savedDecision", locale) : undefined} />

      {/* What there is to choose between first, with the choice under it; when it happened after. */}
      {c.kind === "delete" ? (
        <Card>
          <CardHeader action={standing}>
            <CardTitle>{t("conflicts.changedMeanwhile", locale).replace("{name}", theirs)}</CardTitle>
          </CardHeader>
          <FactList>
            {fields.map(([column, f]) => (
              <Fact
                key={column}
                label={conflictFieldLabel(column, locale)}
                value={value(column, f.theirs)}
                hint={t("conflicts.wasValue", locale).replace("{value}", value(column, f.base))}
              />
            ))}
          </FactList>
          {choose}
        </Card>
      ) : (
        <Card>
          <CardHeader action={standing}>
            <CardTitle>{t("conflicts.whoSaidWhat", locale)}</CardTitle>
          </CardHeader>
          <div className="flex flex-col divide-y divide-edge-soft">
          {fields.map(([column, f]) => (
          <div key={column} className="py-3 first:pt-0">
            <h3 className="text-sm font-semibold text-ink">{conflictFieldLabel(column, locale)}</h3>
            <FactList>
              <Fact label={t("conflicts.before", locale)} value={value(column, f.base)} muted />
              <Fact label={t("conflicts.changedBy", locale).replace("{name}", theirs)} value={value(column, f.theirs)} hint={t("conflicts.showingNow", locale)} />
              <Fact label={t("conflicts.changedBy", locale).replace("{name}", mine)} value={value(column, f.mine)} />
              {c.status === "resolved" && c.resolution && column in c.resolution ? (
                <Fact label={t("conflicts.decidedValue", locale).replace("{name}", who(c.resolved_by))} value={value(column, c.resolution[column])} />
              ) : null}
            </FactList>
          </div>
          ))}
          </div>
          {choose}
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            {t("conflicts.whatHappened", locale)}
          </CardTitle>
        </CardHeader>
        <FactList>
          <Fact
            label={t("conflicts.firstChange", locale).replace("{name}", theirs)}
            value={c.theirs_at ? dateTime(c.theirs_at, locale) : t("conflicts.unknownTime", locale)}
          />
          <Fact
            label={t("conflicts.secondChange", locale).replace("{name}", mine)}
            value={dateTime(c.mine_made_at, locale)}
            hint={
              Math.abs(Date.parse(c.mine_at) - Date.parse(c.mine_made_at)) > 120_000
                ? t("conflicts.arrivedLater", locale).replace("{when}", dateTime(c.mine_at, locale))
                : undefined
            }
          />
          <Fact label={t("conflicts.screenFrom", locale).replace("{name}", mine)} value={dateTime(c.seen_at, locale)} />
        </FactList>
        {href ? (
          <Link href={href} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-3" })}>
            {t("conflicts.openRecord", locale)}
          </Link>
        ) : null}
      </Card>

      {c.status === "resolved" && c.kind === "delete" ? (
        <p className="text-sm text-sand-700">
          {(c.resolution as { $delete?: boolean } | null)?.$delete
            ? t("conflicts.decidedDelete", locale).replace("{name}", who(c.resolved_by))
            : t("conflicts.decidedKeep", locale).replace("{name}", who(c.resolved_by))}
        </p>
      ) : null}
    </PageContainer>
  );
}
