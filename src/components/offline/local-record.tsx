"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { dequeue, enqueue, listMutations, subscribe } from "@/lib/offline/queue";
import { queueMutation, storedActorId } from "@/lib/offline/capture";
import type { EditableField } from "@/lib/offline/form-summary";
import type { QueuedMutation } from "@/lib/offline/types";
import { entryPairs, entryReason, entryTitle } from "@/lib/offline/waiting-text";
import { addedTo, fieldOf, keptLines, withLines, type KeptLine, localListPath, localRecordAt, sentRecordId, withChangedFields, withEverythingAdded, type LocalKind, keptPricesInclVat } from "@/lib/offline/local-records";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Fact, FactList } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { addClientVehicle } from "@/app/(app)/contractor/clients/actions";
import { buttonVariants } from "@/components/ui/button";
import { blankLine, LineCards, type LineRow } from "@/components/documents/line-cards";
import { parseRandsToCents, rands } from "@/lib/money";
import { figureText, figureSent } from "@/lib/typed-number";
import { dateTag } from "@/lib/days";
import { keepWords } from "@/components/ui/keep-words";

const RECORD_PATH = /^\/(machines|jobcards|work|documents|faults|contractor\/clients)\/([0-9a-f-]{36})$/i;
const RELOAD_KEY = "fw:on-phone-reload:";

/**
 * A record made on this phone with no signal, drawn from what was entered (17 Dec 2026, the founder:
 * "if i make a record offline i should be able to view it and use it etc as normally"). The service
 * worker shows this page at the record's own address; it reads the record from the phone's queue,
 * lets the person add to it, change what they typed, or delete it, all before it is sent. Once it
 * arrives, the same address shows FLEETWISE's own screen. Nobody else sees it until then.
 */
export function LocalRecord({ locale }: { locale: Lang }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const [items, setItems] = useState<QueuedMutation[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      const me = storedActorId();
      void listMutations()
        .then((all) => {
          if (alive) setItems(all.filter((m) => m.scope === "app" && Boolean(me) && m.actor_id === me));
        })
        .catch(() => alive && setItems([]));
    };
    load();
    const unsub = subscribe(load);
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const found = items ? localRecordAt(pathname, items) : null;
  const path = RECORD_PATH.exec(pathname);

  // Marks the page as drawn on the phone, which hides the "kept copy of this screen" note.
  useEffect(() => {
    if (!found) return;
    document.documentElement.setAttribute("data-local-record", "");
    return () => document.documentElement.removeAttribute("data-local-record");
  }, [found]);

  // Not on the phone (any more): it was sent. A reported problem now has FLEETWISE's own id; anything
  // else keeps its address, so with signal the page is loaded again from FLEETWISE, once.
  useEffect(() => {
    if (!items || found || !path) return;
    const sent = sentRecordId(path[2]);
    if (sent && sent !== path[2].toLowerCase()) {
      router.replace(`/${path[1]}/${sent}`);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    try {
      const key = RELOAD_KEY + pathname;
      const last = Number(sessionStorage.getItem(key) ?? 0);
      if (Date.now() - last < 30_000) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      return;
    }
    window.location.reload();
  }, [items, found, path, pathname, router]);

  if (!items) return <p className="text-sm text-ink-muted">{t("offline.localLoading", locale)}</p>;

  if (!found) {
    const list = path ? `/${path[1]}` : "/home";
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("offline.localMissingTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="text-sm text-ink-muted">{t("offline.localMissing", locale)}</p>
        <Link href={list} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-3" })}>
          {t("offline.localBack", locale)}
        </Link>
      </Card>
    );
  }

  const { entry, kind, id } = found;
  const added = addedTo(id, items);
  const reason = entryReason(entry, locale);
  const pairs = entryPairs(entry);
  const title = pairs[0]?.[1] || t(`offline.localKind.${kind}`, locale);
  // The back link names the list it returns to ("Clients"), as on every other screen.
  const list = t(`offline.localList.${kind}`, locale);
  const listName = list.charAt(0).toUpperCase() + list.slice(1);
  const when = new Date(entry.queued_at).toLocaleString(dateTag(locale), {
    timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });

  return (
    <div className="flex flex-col gap-4" data-testid="local-record">
      <PageHeader
        back={{ href: localListPath(kind), label: listName }}
        eyebrow={t(`offline.localKind.${kind}`, locale)}
        title={title}
        lead={t("offline.localLead", locale).replace("{when}", when)}
        leadAs="text"
      />
      <p>
        <Badge tone="warning">{t("offline.notSentYet", locale)}</Badge>
      </p>

      {reason ? (
        <div className="rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-3 text-sm text-callout-warn-ink">
          <p className="font-semibold">{t("offline.localRefused", locale)}</p>
          <p className="mt-0.5 break-words">{reason}</p>
          <Link href="/queue" className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-1" })}>
            {t("offline.waitingAll", locale)}
          </Link>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("offline.localDetails", locale)}</CardTitle>
        </CardHeader>
        {pairs.length ? (
          <FactList>
            {pairs.map(([label, value], i) => (
              <Fact key={`${label}-${i}`} label={label} value={value} />
            ))}
          </FactList>
        ) : (
          <p className="text-sm text-ink-muted">{entryTitle(entry, locale)}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {entry.form_fields?.length ? <ChangeDialog entry={entry} locale={locale} /> : null}
          <DeleteDialog entry={entry} items={items} kind={kind} locale={locale} />
        </div>
      </Card>

      {kind === "document" ? <DocumentLines entry={entry} locale={locale} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("offline.localAdded", locale)}</CardTitle>
        </CardHeader>
        {added.length ? (
          <ul className="flex flex-col gap-2">
            {added.map((m) => (
              <li key={m.client_id} className="rounded-lg border border-sand-200 px-3 py-2 text-sm">
                <p className="font-medium text-ink">{entryTitle(m, locale)}</p>
                {entryPairs(m).slice(0, 4).map(([label, value], i) => (
                  <p key={`${label}-${i}`} className="break-words text-ink-muted">
                    {label}: <span className="text-ink">{value}</span>
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">{t("offline.localNothingAdded", locale)}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {kind === "job_card" ? <JobLineDialog jobCardId={id} locale={locale} /> : null}
          {kind === "client" ? <ClientVehicleDialog clientId={id} locale={locale} /> : null}
          {kind === "client" ? (
            <Link href="/documents" className="focus-ring inline-flex min-h-[44px] items-center rounded-lg border border-sand-300 px-4 text-sm font-semibold text-ink">
              {t("offline.localMakeDocument", locale)}
            </Link>
          ) : null}
          {kind === "machine" ? (
            <>
              <Link href="/faults" className="focus-ring inline-flex min-h-[44px] items-center rounded-lg border border-sand-300 px-4 text-sm font-semibold text-ink">
                {t("offline.localReportProblem", locale)}
              </Link>
              <Link href="/jobcards" className="focus-ring inline-flex min-h-[44px] items-center rounded-lg border border-sand-300 px-4 text-sm font-semibold text-ink">
                {t("offline.localOpenJob", locale)}
              </Link>
            </>
          ) : null}
        </div>
        {kind === "client" || kind === "machine" ? (
          <p className="mt-2 text-xs text-ink-muted">{t(`offline.localPickHint.${kind}`, locale)}</p>
        ) : null}
      </Card>
    </div>
  );
}

/** Change what was typed, before it is sent: the same save, carrying the new values. */
function ChangeDialog({ entry, locale }: { entry: QueuedMutation; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("offline.localChange", locale)}
      triggerVariant="secondary"
      title={t("offline.localChangeTitle", locale)}
      description={t("offline.localChangeHelp", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <ChangeForm entry={entry} locale={locale} />
    </DialogForm>
  );
}

/** What the box opens with: a figure is kept with a dot and shown as the app writes it. */
function keptText(entry: QueuedMutation, field: EditableField): string {
  const kept = fieldOf(entry, field.name) ?? "";
  return field.type === "number" ? (figureText(kept, field.places ?? 3) ?? kept) : kept;
}

function ChangeForm({ entry, locale }: { entry: QueuedMutation; locale: Lang }) {
  const { close } = useDialogForm();
  const fields = entry.form_fields ?? [];
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const changes: Record<string, string> = {};
    for (const f of fields) {
      const value = String(data.get(`field_${f.name}`) ?? "");
      if (value !== (fieldOf(entry, f.name) ?? "")) changes[f.name] = value;
    }
    if (Object.keys(changes).length) await enqueue(withChangedFields(entry, changes));
    close();
  };
  return (
    <form onSubmit={(e) => void onSubmit(e)}>
      <DialogFields columns={1}>
        {fields.map((f) => (
          <Field key={f.name} label={f.label} htmlFor={`local-${f.name}`}>
            {f.type === "long" ? (
              <Textarea id={`local-${f.name}`} name={`field_${f.name}`} rows={3} defaultValue={fieldOf(entry, f.name) ?? ""} />
            ) : (
              <Input
                id={`local-${f.name}`}
                name={`field_${f.name}`}
                type={f.type === "date" ? "date" : "text"}
                inputMode={f.type === "number" ? "decimal" : undefined}
                step={f.type === "number" ? 10 ** -(f.places ?? 3) : undefined}
                defaultValue={keptText(entry, f)}
              />
            )}
          </Field>
        ))}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("offline.localSaveChange", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}

/** Delete it and everything added to it, before it is sent: nobody else ever saw it. */
function DeleteDialog({ entry, items, kind, locale }: { entry: QueuedMutation; items: QueuedMutation[]; kind: LocalKind; locale: Lang }) {
  const router = useRouter();
  const all = withEverythingAdded(entry, items);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    for (const m of all) await dequeue(m.client_id);
    router.push(localListPath(kind));
  };
  return (
    <DialogForm
      trigger={t("offline.localDelete", locale)}
      triggerVariant="secondary"
      title={t("offline.localDeleteTitle", locale)}
      description={
        all.length > 1
          ? t("offline.localDeleteMany", locale).replace("{count}", String(all.length - 1))
          : t("offline.localDeleteOne", locale)
      }
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form onSubmit={(e) => void onSubmit(e)}>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="danger">{t("offline.localDeleteConfirm", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** A part or labour on a job card made offline: kept with the card, sent after it. */
function JobLineDialog({ jobCardId, locale }: { jobCardId: string; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("offline.localAddLine", locale)}
      triggerVariant="secondary"
      title={t("offline.localAddLine", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <JobLineForm jobCardId={jobCardId} locale={locale} />
    </DialogForm>
  );
}

function JobLineForm({ jobCardId, locale }: { jobCardId: string; locale: Lang }) {
  const { close } = useDialogForm();
  const [kind, setKind] = useState("part");
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields: Record<string, string> = { job_card_id: jobCardId, kind };
    for (const name of ["description", "part_no", "qty", "unit_cost", "hours", "rate"]) {
      const v = String(data.get(name) ?? "").trim();
      if (v) fields[name] = v;
    }
    await queueMutation({ type: "add_job_line", scope: "app", fields });
    close();
  };
  return (
    <form onSubmit={(e) => void onSubmit(e)}>
      <DialogFields columns={1}>
        <Field label={t("offline.localLineKind", locale)} htmlFor="local-line-kind">
          <Select id="local-line-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="part">{t("lineKind.part", locale)}</option>
            <option value="labour">{t("lineKind.labour", locale)}</option>
            <option value="other">{t("lineKind.other", locale)}</option>
          </Select>
        </Field>
        <Field label={t("conflicts.col.description", locale)} htmlFor="local-line-desc" required={kind !== "part"}>
          <Input id="local-line-desc" name="description" required={kind !== "part"} maxLength={2000} />
        </Field>
        {kind === "part" ? (
          <>
            <Field label={t("conflicts.col.part_no", locale)} htmlFor="local-line-part">
              <Input id="local-line-part" name="part_no" maxLength={200} />
            </Field>
            <Field label={t("conflicts.col.qty", locale)} htmlFor="local-line-qty" required>
              <Input id="local-line-qty" name="qty" inputMode="decimal" defaultValue="1" required />
            </Field>
          </>
        ) : null}
        {kind === "labour" ? (
          <>
            <Field label={t("conflicts.col.hours", locale)} htmlFor="local-line-hours" required>
              <Input id="local-line-hours" name="hours" inputMode="decimal" required />
            </Field>
            <Field label={t("offline.localLineRate", locale)} htmlFor="local-line-rate">
              <Input id="local-line-rate" name="rate" inputMode="decimal" />
            </Field>
          </>
        ) : (
          <Field label={t("offline.localLineCost", locale)} htmlFor="local-line-cost">
            <Input id="local-line-cost" name="unit_cost" inputMode="decimal" />
          </Field>
        )}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("offline.localAddLineSave", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}

/** A vehicle for a client made offline: the real form, kept by itself and sent after the client. */
function ClientVehicleDialog({ clientId, locale }: { clientId: string; locale: Lang }) {
  return (
    <DialogForm
      trigger={t("offline.localAddVehicle", locale)}
      triggerVariant="secondary"
      title={t("offline.localAddVehicle", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={addClientVehicle} data-offline-create="client_vehicle">
        <RequestIdInput action="clients:add-vehicle" />
        <input type="hidden" name="client_id" value={clientId} />
        <DialogFields columns={1}>
          <Field label={t("conflicts.col.name", locale)} htmlFor="local-cv-name" required>
            <Input id="local-cv-name" name="name" required maxLength={200} />
          </Field>
          <Field label={t("conflicts.col.make", locale)} htmlFor="local-cv-make">
            <Input id="local-cv-make" name="make" maxLength={120} />
          </Field>
          <Field label={t("conflicts.col.model", locale)} htmlFor="local-cv-model">
            <Input id="local-cv-model" name="model" maxLength={120} />
          </Field>
          <Field label={t("conflicts.col.reg_no", locale)} htmlFor="local-cv-reg">
            <Input id="local-cv-reg" name="reg_no" maxLength={60} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("offline.localAddVehicleSave", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/**
 * The lines of a quote or invoice made offline, before it is sent: shown, one added, one taken out.
 * They are the kept save's own lines (withLines), so it still arrives as ONE save, lines and all.
 */
function DocumentLines({ entry, locale }: { entry: QueuedMutation; locale: Lang }) {
  const lines = keptLines(entry);
  const takeOut = async (index: number) => {
    await enqueue(withLines(entry, lines.filter((_, i) => i !== index)));
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("offline.localLines", locale).replace("{count}", String(lines.length))}</CardTitle>
      </CardHeader>
      {lines.length ? (
        <ul className="divide-y divide-edge-soft">
          {lines.map((l, i) => (
            <li key={`${i}-${l.description}`} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="min-w-0 break-words">
                <span className="font-semibold text-ink">{l.description || t(`lineKind.${l.kind}`, locale)}</span>
                <span className="block text-sm tabular-nums text-ink-muted">
                  {keepWords([t(`lineKind.${l.kind}`, locale), l.partNo || null, `${figureText(l.qty || "1", 3) ?? l.qty} × ${rands(parseRandsToCents(l.unitPrice) ?? 0)}`].filter(Boolean).join(" · "))}
                </span>
              </span>
              <ActionLine onAct={() => takeOut(i)} label={t("offline.localLineRemove", locale)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">{t("offline.localNoLines", locale)}</p>
      )}
      <div className="mt-3">
        <DialogForm
          trigger={t("offline.localAddDocLine", locale)}
          triggerVariant="secondary"
          title={t("offline.localAddDocLine", locale)}
          closeLabel={t("ui.close", locale)}
          size="md"
        >
          <DocumentLineForm entry={entry} lines={lines} locale={locale} />
        </DialogForm>
      </div>
    </Card>
  );
}

/** A small "take it out" for one line: a form, so it goes through the app's own submit button. */
function ActionLine({ onAct, label }: { onAct: () => Promise<void>; label: string }) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); void onAct(); }}>
      <SubmitButton variant="ghost" size="sm">{label}</SubmitButton>
    </form>
  );
}

function DocumentLineForm({ entry, lines, locale }: { entry: QueuedMutation; lines: KeptLine[]; locale: Lang }) {
  const { close } = useDialogForm();
  const [rows, setRows] = useState<LineRow[]>([blankLine(0)]);
  // The document has one tick for all its prices, set when it was made: said here, not asked again.
  const inclVat = keptPricesInclVat(entry);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed: KeptLine[] = rows
      .map((r) => ({ description: r.description.trim(), kind: r.kind, qty: figureSent(r.qty.trim() || "1", 3), unitPrice: figureSent(r.price.trim(), 2), partNo: r.partNo.trim() }))
      .filter((l) => l.description !== "");
    if (typed.length === 0) return;
    await enqueue(withLines(entry, [...lines, ...typed]));
    close();
  };
  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3">
      <LineCards
        rows={rows} onChange={setRows} inclusive={inclVat} onInclusive={() => {}} vatRateBps={0}
        locale={locale} priceName="line_unit_price" inclusiveName="lines_incl_vat" idPrefix="local-doc"
      />
      <p className="text-sm text-ink-muted">{t(inclVat ? "offline.localPricesIncl" : "offline.localPricesEx", locale)}</p>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">
          {rows.length > 1 ? t("doc.saveLines", locale).replace("{n}", String(rows.length)) : t("doc.saveLine", locale)}
        </SubmitButton>
      </DialogActions>
    </form>
  );
}
