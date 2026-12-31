import type { ReactNode } from "react";
import Link from "next/link";
import { t, type Lang } from "@/lib/i18n";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { NextSteps } from "@/components/ui/next-steps";
import { Stepper } from "@/components/ui/stepper";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { approveJobCard, changeJobCardStatus, returnJobCard, takeJob } from "@/app/(app)/jobcards/actions";

/** The four stages a person thinks in. Waiting for parts is still work in progress. */
const STEP_OF: Record<string, number> = { reported: 0, open: 0, in_progress: 1, waiting_parts: 1, completed: 2, approved: 3 };

/**
 * Where a job is, whose it is, and the one or two things to do next (30 Dec 2026, open request 48).
 *
 * "This job is done" used to be a grey button under a list of what was still missing, each with a button to a form of
 * its own. It is one form now (`finish`), and the button always works.
 */
export function JobStandingCard({ job, sentence, name, canWork, canApprove, canReturn, canTake, give, finish, requestHref, locale }: {
  job: { id: string; status: string; updated_at: string; review_note: string | null; completion_effects_recorded: boolean };
  /** `jobStanding`: whose it is, or who still has to look at it. */
  sentence: string;
  /** Names the pop-ups: which vehicle this is about. */
  name: string;
  canWork: boolean;
  canApprove: boolean;
  /** Finished work can still go back; once the invoice is in it cannot. */
  canReturn: boolean;
  /** Nobody has it, and this person may put their own name on it. */
  canTake: boolean;
  /** For the owner, while nobody has it: give it to somebody. */
  give?: ReactNode;
  /** The form that finishes the job; the look is this card's to choose. */
  finish: (variant: "primary" | "secondary") => ReactNode;
  /** The contractor's work request this card belongs to. */
  requestHref?: string;
  locale: Lang;
}) {
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const steps = [t("jobview.steps.open", locale), t("jobview.steps.working", locale), t("jobview.steps.done", locale), t("jobview.steps.approved", locale)];
  const step = STEP_OF[job.status] ?? 0;
  const review = job.status === "completed" && canApprove;
  const ids = (
    <>
      <input type="hidden" name="id" value={job.id} />
      <input type="hidden" name="updated_at" value={job.updated_at} />
    </>
  );
  const move = (to: "in_progress" | "waiting_parts", words: string, variant: "primary" | "secondary") => (
    <form action={changeJobCardStatus}>
      {ids}
      <input type="hidden" name="status" value={to} />
      <SubmitButton variant={variant}>{t(`jobcards.workflow.${words}`, locale)}</SubmitButton>
    </form>
  );

  return (
    <Card className="flex flex-col gap-4">
      <Stepper
        steps={steps} current={step} finished={job.status === "approved"} label={t("jobview.progress", locale)}
        progressLabel={t("jobview.stepOf", locale).replace("{n}", String(step + 1)).replace("{total}", String(steps.length))}
      />
      {job.review_note && ["in_progress", "waiting_parts"].includes(job.status) ? (
        <div className="rounded-xl bg-callout-warn-bg px-3 py-2.5">
          <p className="text-sm font-semibold text-sand-900">{t("jobcards.workflow.correctionsRequested", locale)}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-sand-900">{job.review_note}</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <p className="min-w-0 text-base text-ink">{sentence}</p>
        <NextSteps>
          {canWork && ["reported", "open"].includes(job.status) ? move("in_progress", "startWork", "primary") : null}
          {canWork && job.status === "in_progress" ? finish("primary") : null}
          {canWork && job.status === "in_progress" ? move("waiting_parts", "waitForParts", "secondary") : null}
          {canWork && job.status === "waiting_parts" ? move("in_progress", "resumeWork", "primary") : null}
          {canWork && job.status === "waiting_parts" ? finish("secondary") : null}
          {canTake ? (
            <form action={takeJob}>
              <input type="hidden" name="id" value={job.id} />
              <input type="hidden" name="on" value="1" />
              <SubmitButton variant="secondary">{t("jobview.take", locale)}</SubmitButton>
            </form>
          ) : null}
          {give}
          {review ? (
            <ConfirmDialog
              action={approveJobCard} tone="brand" triggerVariant="primary" triggerLabel={t("jobview.approve", locale)}
              title={t("jobview.approveTitle", locale)} intro={t("jobview.approveIntro", locale)}
              confirmLabel={t("jobview.approve", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={closeLabel}
            >
              {ids}
            </ConfirmDialog>
          ) : null}
          {review && canReturn ? (
            <DialogForm trigger={t("jobview.sendBack", locale)} triggerVariant="secondary" title={t("jobview.sendBack", locale)} description={name} closeLabel={closeLabel} size="md">
              <form action={returnJobCard}>
                {ids}
                <Field label={t("jobcards.workflow.returnReason", locale)} htmlFor="return-reason" required>
                  <Textarea id="return-reason" name="reason" required minLength={3} rows={3} />
                </Field>
                <DialogActions cancelLabel={cancelLabel}>
                  <SubmitButton variant="primary">{t("jobview.sendBack", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          ) : null}
          {requestHref ? <Link href={requestHref} className={buttonVariants({ variant: "secondary" })}>{t("jobview.linkedRequest", locale)}</Link> : null}
        </NextSteps>
      </div>
      {review && !canReturn ? (
        <p className="border-t border-edge-soft pt-3 text-sm text-ink-muted">
          {t(job.completion_effects_recorded ? "jobcards.workflow.billedReview" : "jobcards.workflow.historicalReview", locale)}
        </p>
      ) : null}
    </Card>
  );
}
