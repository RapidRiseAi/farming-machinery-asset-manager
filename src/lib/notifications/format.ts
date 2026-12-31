/**
 * One place that turns a queued notification (template + payload) into human text, shared
 * by the in-app centre (src/app/(app)/notifications/page.tsx) and the Web-Push delivery
 * path (src/lib/push/deliver.ts) so both channels read identically.
 */
import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { dateTime, enumLabel, num, shortDate } from "@/lib/format";
import { gigabytes } from "@/lib/storage-allowance";
import { isUnnumbered } from "@/lib/partner-docs";
import { countedUnit } from "@/lib/stock";
import { isNudgeFeature, isNudgeTemplate, isSetupStep, nudgeKindOf, nudgeUrl } from "@/lib/nudges";
import { conflictTitle } from "@/lib/conflicts";
import { flagNotification } from "@/lib/record-flags";
import { fill as fillText } from "@/lib/fill";

export type NotePayload = Record<string, unknown>;

/**
 * A payload date as a person reads it ("12 Mar 2026"), never the ISO string the engine
 * stored. Empty stays empty, so a missing date cannot print "-" mid-sentence.
 */
function day(value: unknown, locale: Lang): string {
  return value ? shortDate(String(value), locale) : "";
}

/** A payload number with the locale's separators; anything unparseable passes through. */
function amount(value: unknown): string {
  const n = Number(value);
  return value == null || value === "" || !Number.isFinite(n) ? String(value ?? "") : num(n);
}

/** Decimal gigabytes, as the storage allowance counts (decision 14). */
function storageGb(raw: unknown): string {
  return `${gigabytes(Number(raw ?? 0))} GB`;
}

/** "20 L", or just "20" for a part counted in pieces (28 Dec 2026: "need 1 each of" read like a slip). */
function withUnit(qty: unknown, unit: unknown): string {
  return `${String(qty ?? "")} ${countedUnit(String(unit ?? ""))}`.trim();
}

function fill(key: string, locale: Lang, vars: Record<string, string>): string {
  return fillText(t(key, locale), vars);
}

/**
 * The bill that is coming, and what the owner has to do about it (20261231090000). A notice from before that migration
 * says neither, and it could not know: it told everybody the money would come off their card.
 */
function renewalDue(p: Record<string, unknown>, locale: Lang): string {
  const amount = rands(Number(p.amount_cents ?? 0));
  const ai = rands(Number(p.ai_cents ?? 0));
  const said = fill("notifications.tplBillingRenewalDue", locale, {
    date: p.due_on ? shortDate(String(p.due_on), locale) : "",
    amount: p.ai_billed !== true ? amount
      : Number(p.amount_cents ?? 0) > 0 ? fill("notifications.tplBillingRenewalWithAi", locale, { amount, ai })
        : fill("notifications.tplBillingRenewalAiOnly", locale, { ai }),
  });
  if (!p.pay_on) return said;
  const date = shortDate(String(p.pay_on), locale);
  return `${said} ${p.by_card === true ? fill("notifications.tplBillingRenewalByCard", locale, { date }) : fill("notifications.tplBillingRenewalToPay", locale, { date })}`;
}

/**
 * Body text for a notification. `machineName` (resolved from a live machines lookup) wins
 * over the name embedded in the payload; both fall back to "".
 */
export function formatNotification(
  template: string,
  payload: NotePayload,
  locale: Lang,
  machineName?: string
): string {
  const p = payload ?? {};
  const m = machineName ?? (p.machine_name as string) ?? "";
  const licenceType = p.licence_type ? t(`licenceType.${p.licence_type}`, locale) : "";
  const credentialType = p.credential ? t(`credentialType.${p.credential}`, locale) : "";
  switch (template) {
    case "staff_chat":
      return t("chat.notification", locale);
    // Two people changed the same record (20261217090000).
    case "edit_conflict_review":
    case "edit_conflict_held":
    case "edit_conflict_decided":
      return fill(`notifications.tpl${template === "edit_conflict_review" ? "ConflictReview" : template === "edit_conflict_held" ? "ConflictHeld" : "ConflictDecided"}`, locale, {
        record: conflictTitle({ entity: String(p.entity ?? ""), label: typeof p.label === "string" && p.label ? p.label : null }, locale),
      });
    // Records that do not add up (20261218130000): a tank below zero, the same thing twice.
    case "record_flag":
      return flagNotification(p as Record<string, unknown>, locale);
    // "Send me a test notification" (20261211090000).
    case "push_test":
      return t("notifications.tplPushTest", locale);
    // Which vehicle, when it is known: "A work item has been assigned to you" had to be opened to learn anything.
    case "job_assigned":
    case "fault_assigned":
      return m ? fill(template === "job_assigned" ? "notifications.tplJobGiven" : "notifications.tplProblemGiven", locale, { machine: m }) : t("notifications.tplJobAssigned", locale);
    // Tasks and reminders on the calendar (20261228120000): the reminder, and one given to you.
    case "calendar_task":
    case "calendar_task_assigned": {
      const when = [day(p.due_date, locale), typeof p.due_time === "string" ? p.due_time.slice(0, 5) : ""].filter(Boolean).join(" ");
      return fill(template === "calendar_task" ? "notifications.tplCalendarTask" : "notifications.tplCalendarTaskGiven", locale, {
        task: String(p.title ?? ""), when,
      });
    }
    case "service_due_soon":
      return fill("notifications.tplServiceDueSoon", locale, { machine: m, task: String(p.task ?? "") });
    case "service_overdue":
      return fill("notifications.tplServiceOverdue", locale, { machine: m, task: String(p.task ?? "") });
    case "stale_meter":
      // One vehicle is named; one and many are separate sentences, never "machine(s)".
      if (staleOnes(p).length === 1 && staleOnes(p)[0].name) return fill("notifications.tplStaleMeterNamed", locale, { machine: staleOnes(p)[0].name });
      return fill(Number(p.count ?? 0) === 1 ? "notifications.tplStaleMeterOne" : "notifications.tplStaleMeter", locale, {
        count: num(Number(p.count ?? 0), 0),
      });
    // Tips from FLEETWISE (20261210120000), to owners: a trial ending, the next set-up step,
    // gone quiet, a part of the plan never used.
    case "nudge_trial_ending":
      return fill("notifications.tplNudgeTrialEnding", locale, { date: day(p.ends_on, locale) });
    case "nudge_setup":
      return fill("notifications.tplNudgeSetup", locale, {
        step: t(`onboarding.${isSetupStep(p.step) ? p.step : "step1"}Title`, locale),
      });
    case "nudge_quiet":
      return typeof p.days === "number" && p.days > 0
        ? fill("notifications.tplNudgeQuiet", locale, { days: num(p.days, 0) })
        : t("notifications.tplNudgeQuietNever", locale);
    case "nudge_unused_feature":
      return t(`notifications.${NUDGE_FEATURE_KEY[isNudgeFeature(p.feature) ? p.feature : "fuel"]}`, locale);
    case "weekly_digest":
      return fill("notifications.tplWeeklyDigest", locale, {
        overdue: String(p.overdue_count ?? 0),
        dueSoon: String(p.due_soon_count ?? 0),
        faults: String(p.open_faults_count ?? 0),
      });
    case "fault_reported":
      return fill("notifications.tplFaultReported", locale, {
        machine: m,
        description: String(p.description ?? ""),
        // The enum in words ("Stopped"), never the stored value ("stopped").
        urgency: p.urgency ? enumLabel("urgency", String(p.urgency), locale) : "",
      });
    // A job card with nothing costed on it (a contractor's job, billed on their invoice)
    // read "job completed, R0,00", which looks like free work (9 Dec 2026).
    case "job_completed":
      return Number(p.total_cents) > 0
        ? fill("notifications.tplJobCompleted", locale, { machine: m, total: rands(p.total_cents as number) })
        : fill("notifications.tplJobCompletedNoTotal", locale, { machine: m });
    case "fuel_anomaly": {
      // A fill where the meter barely moved since the last one is not "134 757% over usual"
      // (what the test farm's owner read, 9 Dec 2026): it is a lot of fuel for almost no
      // work, or a wrong reading. Past five times the usual, say what actually happened.
      const litres = Number(p.litres);
      const perUnit = Number(p.consumption);
      const moved = litres > 0 && perUnit > 0 ? litres / perUnit : NaN;
      if (Number(p.delta_pct) >= 400 && Number.isFinite(moved)) {
        const n = moved < 10 ? amount(Math.round(moved * 10) / 10) : amount(Math.round(moved));
        return fill("notifications.tplFuelAnomalyBarelyMoved", locale, {
          machine: m,
          litres: amount(p.litres),
          moved: fill(p.unit === "hours" ? "notifications.fuelMovedHours" : "notifications.fuelMovedKm", locale, { n }),
        });
      }
      return fill("notifications.tplFuelAnomaly", locale, {
        machine: m,
        litres: amount(p.litres),
        delta: amount(p.delta_pct),
      });
    }
    case "low_stock":
      return fill("notifications.tplLowStock", locale, {
        part: String(p.part_no ?? p.description ?? ""),
        on_hand: withUnit(p.on_hand, p.unit),
        reorder_point: withUnit(p.reorder_point, p.unit),
      });
    case "stock_short":
      return fill("notifications.tplStockShort", locale, {
        part: String(p.part_no ?? p.description ?? ""),
        committed: withUnit(p.committed, p.unit),
        on_hand: withUnit(p.on_hand, p.unit),
        short: withUnit(p.short, p.unit),
        days: String(p.days ?? ""),
      });
    case "warranty_expiring":
      return fill("notifications.tplWarrantyExpiring", locale, { machine: m, date: day(p.expiry_date, locale) });
    case "warranty_expired":
      return fill("notifications.tplWarrantyExpired", locale, { machine: m, date: day(p.expiry_date, locale) });
    case "licence_expiring":
      return fill("notifications.tplLicenceExpiring", locale, {
        machine: m,
        type: licenceType,
        date: day(p.expiry_date, locale),
      });
    case "licence_expired":
      return fill("notifications.tplLicenceExpired", locale, {
        machine: m,
        type: licenceType,
        date: day(p.expiry_date, locale),
      });
    // The licence in the PERSON's pocket (20260921090000), as distinct from the disc on
    // the windscreen above. The payload carries a name and a document kind and no number:
    // this arrives by push and by email, on a phone somebody else may be holding.
    case "driver_credential_expiring":
      return fill("notifications.tplDriverCredentialExpiring", locale, {
        person: String(p.person ?? ""),
        credential: credentialType,
        date: day(p.expiry_date, locale),
      });
    case "driver_credential_expired":
      return fill("notifications.tplDriverCredentialExpired", locale, {
        person: String(p.person ?? ""),
        credential: credentialType,
        date: day(p.expiry_date, locale),
      });
    // An insurance claim lodged and still unpaid (20260921100000). It says HOW LONG,
    // because "a claim is outstanding" is a sentence a farm ignores and "lodged 60 days
    // ago" is one they ring the broker about.
    case "claim_outstanding":
      return fill("notifications.tplClaimOutstanding", locale, {
        machine: m,
        insurer: String(p.insurer ?? ""),
        claim: String(p.claim_number ?? ""),
        days: String(p.days ?? ""),
      });
    // A warranty claim sent to a dealer and still unpaid (20260921120000). Says HOW LONG,
    // for the same reason the insurance chase does.
    case "warranty_claim_outstanding":
      return fill("notifications.tplWarrantyClaimOutstanding", locale, {
        machine: m,
        supplier: String(p.supplier ?? ""),
        reference: String(p.reference ?? ""),
        days: String(p.days ?? ""),
      });
    // Work-request activity (F12b trigger 0311), surfaced in the owner inbox + alerts.
    case "work_request_status":
      return fill("notifications.tplWorkStatus", locale, {
        machine: m,
        kind: p.kind ? t(`workKind.${p.kind}`, locale) : "",
        status: p.status ? t(`workStatus.${p.status}`, locale) : "",
      });
    case "work_request_quoted":
      return fill("notifications.tplWorkQuoted", locale, { machine: m, amount: rands(p.amount_cents as number) });
    case "work_request_invoiced":
      return fill("notifications.tplWorkInvoiced", locale, { machine: m, amount: rands(p.amount_cents as number) });
    // A customer sent a contractor work (20261208200000), told to everyone at the workshop.
    case "work_request_new_partner": {
      const vars = {
        customer: String(p.customer ?? ""),
        machine: m,
        kind: p.kind ? t(`workKind.${p.kind}`, locale).toLowerCase() : "",
      };
      if (p.priority === "urgent") return fill("notifications.tplWorkNewPartnerUrgent", locale, vars);
      return fill("notifications.tplWorkNewPartner", locale, vars);
    }
    // A contractor's access to a customer ends soon, or has ended (20261208210000).
    case "access_ending_partner":
      return fill("notifications.tplAccessEndingPartner", locale, {
        customer: String(p.customer ?? ""),
        when: dateTime(p.ends_at as string, locale),
      });
    case "access_ended_partner":
      if (p.ran_out === true) return fill("notifications.tplAccessRanOutPartner", locale, { customer: String(p.customer ?? "") });
      return fill("notifications.tplAccessEndedPartner", locale, { customer: String(p.customer ?? "") });
    // A contractor used the business's access link (20261208220000).
    // A contractor asked to connect (20261209100000); the business approves on /partners.
    case "contractor_asked":
      return fill("notifications.tplContractorAsked", locale, { contractor: String(p.contractor ?? "") });
    case "contractor_connected":
      if (!p.access_until) return fill("notifications.tplContractorConnectedNoEnd", locale, { contractor: String(p.contractor ?? "") });
      return fill("notifications.tplContractorConnected", locale, {
        contractor: String(p.contractor ?? ""),
        when: dateTime(p.access_until as string, locale),
      });
    // A contractor asks the business for more time (20261208230000).
    case "contractor_more_time":
      return fill("notifications.tplContractorMoreTime", locale, {
        contractor: String(p.contractor ?? ""),
        when: dateTime(p.access_until as string, locale),
      });
    // A partner sent a quote or an invoice (F14, 0381 notify trigger). The amount is the
    // VAT-INCLUSIVE total, because that is what the farmer is being asked to agree to.
    case "partner_quote_received":
      return fill("notifications.tplPartnerQuote", locale, {
        number: String(p.number ?? ""),
        amount: rands(p.amount_cents as number),
      });
    case "partner_invoice_received":
      return fill("notifications.tplPartnerInvoice", locale, {
        number: String(p.number ?? ""),
        amount: rands(p.amount_cents as number),
      });
    // Outstanding-action reminders (F13 engine 0330).
    case "quote_awaiting":
      return fill("notifications.tplQuoteAwaiting", locale, { machine: m, amount: rands(p.amount_cents as number) });
    case "invoice_awaiting":
      return fill("notifications.tplInvoiceAwaiting", locale, { machine: m, amount: rands(p.amount_cents as number) });
    // The money clock (G2 engine 0414). Each of these has a partner-side twin, the same
    // fact told to the person who can act on it, which for an overdue invoice is both
    // sides at once.
    case "quote_expiring":
      return fill("notifications.tplQuoteExpiring", locale, { number: String(p.number ?? ""), due: day(p.due_date, locale) });
    case "quote_expiring_partner":
      return fill("notifications.tplQuoteExpiringPartner", locale, {
        number: String(p.number ?? ""), customer: String(p.customer ?? ""), due: day(p.due_date, locale),
      });
    case "invoice_due_soon":
      return fill("notifications.tplInvoiceDueSoon", locale, {
        number: String(p.number ?? ""), amount: rands(p.amount as number), due: day(p.due_date, locale),
      });
    case "invoice_overdue":
      return fill("notifications.tplInvoiceOverdue", locale, {
        number: String(p.number ?? ""), amount: rands(p.amount as number), due: day(p.due_date, locale),
      });
    case "invoice_overdue_partner":
      return fill("notifications.tplInvoiceOverduePartner", locale, {
        number: String(p.number ?? ""), customer: String(p.customer ?? ""), amount: rands(p.amount as number),
      });
    // A standing invoice was raised overnight (G8). A draft nobody knows about is the
    // same as no invoice at all, so the schedule tells the partner it fired.
    // Ideas and problems (20261209200000): the sender hears what became of theirs, and
    // Rapid Rise hears of each new one.
    case "idea_update": {
      const status = t(`ideas.status.${String(p.status ?? "received")}`, locale);
      const reply = typeof p.reply === "string" ? p.reply.trim() : "";
      return reply
        ? fill("notifications.tplIdeaUpdateReply", locale, { title: String(p.title ?? ""), status, reply })
        : fill("notifications.tplIdeaUpdate", locale, { title: String(p.title ?? ""), status });
    }
    // Rapid Rise told everyone, or one group, something new (20261209230000).
    case "announcement": {
      const title = String(p.title ?? "");
      const body = typeof p.body === "string" ? p.body.trim() : "";
      return body ? `${title}: ${body}` : title;
    }
    case "idea_new":
      return fill("notifications.tplIdeaNew", locale, {
        kind: t(`ideas.kindShort.${String(p.kind ?? "feature")}`, locale), title: String(p.title ?? ""),
      });
    case "recurring_raised":
      // A schedule that does not send itself raises a DRAFT, which has no number until it is
      // sent (20261209170000): say "a draft invoice", not its placeholder.
      if (isUnnumbered(typeof p.number === "string" ? p.number : null)) {
        return fill("notifications.tplRecurringRaisedDraft", locale, { schedule: String(p.schedule ?? "") });
      }
      return fill("notifications.tplRecurringRaised", locale, {
        schedule: String(p.schedule ?? ""), number: String(p.number ?? ""),
      });
    // Answers from the customer's emailed link (G2). The partner is not watching the
    // screen when someone accepts at 9pm, which is exactly why these exist.
    case "quote_accepted_partner":
      return fill("notifications.tplQuoteAcceptedPartner", locale, {
        number: String(p.number ?? ""), by: String(p.by ?? ""), amount: rands(p.amount as number),
      });
    case "quote_declined_partner":
      return fill("notifications.tplQuoteDeclinedPartner", locale, {
        number: String(p.number ?? ""), reason: String(p.reason ?? ""),
      });
    // A client wrote from their page with the partner (20261208170000).
    case "client_message_partner":
      // "I have paid" from a link is the client's word, not money received: say so, so
      // nobody reads the notice as a payment and skips checking the bank (9 Dec 2026).
      if (p.kind === "payment") {
        return fill("notifications.tplClientSaysPaid", locale, { client: String(p.client ?? "") });
      }
      return fill("notifications.tplClientMessagePartner", locale, {
        client: String(p.client ?? ""),
        kind: p.kind ? t(`clientMessageKind.${p.kind}`, locale).toLowerCase() : "",
      });
    // The farm recorded a payment in the app (9 Dec 2026): a fact from a signed-in
    // customer, not a claim from a link, so it is worded as one.
    case "payment_recorded_partner":
      return fill("notifications.tplPaymentRecordedPartner", locale, {
        number: String(p.number ?? ""), by: String(p.by ?? ""), amount: rands(p.amount as number),
      });
    case "payment_claimed_partner":
      return fill("notifications.tplPaymentClaimedPartner", locale, {
        number: String(p.number ?? ""), reference: String(p.reference ?? ""), amount: rands(p.amount as number),
      });
    // AARTO nomination-deadline reminder (G2 engine 0371). `status` = expiring | expired.
    case "aarto_nomination_due":
      return fill(
        p.status === "expired" ? "notifications.tplAartoNominationOverdue" : "notifications.tplAartoNominationDue",
        locale,
        { machine: m, deadline: day(p.deadline, locale), notice: String(p.notice_number ?? "") }
      );
    // == Subscription billing ================================================
    // These four were being WRITTEN by the dunning engine and rendered by nothing. With
    // `default: return template` below, a farmer whose card was declined read the literal
    // string "billing_payment_failed" in their alert centre, the same failure wave 4b
    // found on /reports/schedules, on the one message that most has to be legible.
    case "billing_payment_failed":
      return p.next_retry_on
        ? fill("notifications.tplBillingPaymentFailed", locale, {
            date: shortDate(String(p.next_retry_on), locale),
          })
        : t("notifications.tplBillingPaymentFailedFinal", locale);
    case "billing_grace_ending":
      return p.grace_ends_on
        ? fill("notifications.tplBillingGraceEnding", locale, {
            date: shortDate(String(p.grace_ends_on), locale),
          })
        : t("notifications.tplBillingGraceEndingSoon", locale);
    case "billing_downgraded":
      // Says what was lost AND that nothing was deleted, because the first question a
      // farmer asks is whether their records are still there.
      return fill("notifications.tplBillingDowngraded", locale, {
        plan: p.plan ? t(`plan.${String(p.plan)}`, locale) : "",
      });
    // Seven days' grace, then access stops until paid (20261029090100).
    case "billing_suspended":
      // Since 20261115120000 the notice carries the last day the owner may read and export.
      return p.retrieval_ends_on
        ? fill("notifications.tplBillingSuspendedUntil", locale, { date: shortDate(String(p.retrieval_ends_on), locale) })
        : t("notifications.tplBillingSuspended", locale);
    // The first day a payment is late: seven days of grace, no new paid extras (decision 41).
    case "billing_grace_started":
      return fill("notifications.tplBillingGraceStarted", locale, {
        amount: rands(Number(p.outstanding_cents ?? 0)),
        date: p.grace_ends_on ? shortDate(String(p.grace_ends_on), locale) : "",
      });
    // A cancelled period ended: the owner's 90 days of reading begin (decision 38).
    case "billing_access_ended":
      return fill("notifications.tplBillingAccessEnded", locale, {
        date: p.retrieval_ends_on ? shortDate(String(p.retrieval_ends_on), locale) : "",
      });
    // Before the owner's reading closes, at 30, 7 and 1 days.
    case "billing_retrieval_ending":
      return fill("notifications.tplBillingRetrievalEnding", locale, {
        date: p.retrieval_ends_on ? shortDate(String(p.retrieval_ends_on), locale) : "",
      });
    // Scheduled deletion after the reading window (20261120120000): only ever sent while deletion
    // is switched on, at least 30 days ahead, then 7 and 1 days before.
    case "retention_deletion_scheduled":
      return fill("notifications.tplRetentionDeletionScheduled", locale, {
        date: p.delete_after ? shortDate(String(p.delete_after), locale) : "",
      });
    case "billing_resumed":
      return t("notifications.tplBillingResumed", locale);
    case "billing_card_expiring":
      return fill("notifications.tplBillingCardExpiring", locale, {
        card: `${String(p.card_brand ?? "").toUpperCase()} ${String(p.last4 ?? "")}`.trim(),
        date: p.expires_on ? shortDate(String(p.expires_on), locale) : "",
      });
    // The only billing message that arrives BEFORE anything goes wrong (20260918140000).
    // It names the amount and the date, because the job of this sentence is to make the
    // deduction recognisable when it lands on a bank statement three days later.
    // While AI use is invoiced (20261010090000) the sentence says so, with the use so far:
    // the invoice carries it beside the plan, and an unexplained extra on the statement is
    // exactly what this message exists to prevent.
    case "billing_renewal_due":
      return renewalDue(p, locale);
    // == Addressed to Rapid Rise, not to the farm ===========================
    // A dispute carries roughly 48 BUSINESS HOURS before Paystack accepts it on our
    // behalf and takes the amount out of a payout, so the deadline is in the sentence
    // rather than left for the reader to already know.
    // A larger customer asked for a quote at sign-up (decision 39, 20261115130000).
    case "capacity_quote_requested":
      return fill("notifications.tplCapacityQuoteRequested", locale, {
        full: String(p.full_spaces ?? ""),
        equipment: String(p.equipment ?? 0),
      });
    case "billing_dispute":
      return fill("notifications.tplBillingDispute", locale, {
        amount: rands(Number(p.amount_incl_cents ?? 0)),
        event: String(p.event ?? ""),
      });
    case "billing_refund":
      return fill("notifications.tplBillingRefund", locale, {
        amount: rands(Number(p.amount_incl_cents ?? 0)),
        event: String(p.event ?? ""),
      });
    // A support case whose deadline is close. The hours are in the sentence because that
    // is the entire content of the message, "a ticket is due" without saying when is a
    // line somebody reads and postpones.
    case "support_ticket_due":
      return fill("notifications.tplSupportTicketDue", locale, {
        subject: String(p.subject ?? ""),
        hours: String(Math.max(0, Math.round(Number(p.hours_left ?? 0)))),
      });
    // The support desk (20261028100800): Rapid Rise hears of a new question, a customer's
    // reply and a case nearing its answer-by time; the customer hears that we answered.
    // The payload is only the case id, so the sentence never carries the question itself.
    case "support_request_new":
      return t("support.notify.requestNew", locale);
    case "support_customer_reply":
      return t("support.notify.customerReply", locale);
    case "support_request_due": {
      const hours = Math.round(Number(p.hours_left ?? 0));
      return hours > 0
        ? fill("support.notify.requestDue", locale, { hours: String(hours) })
        : t("support.notify.requestOverdue", locale);
    }
    case "support_reply":
      return t("support.notify.reply", locale);
    // AI and voice usage (docs/AI_USAGE.md), to the farm's owners: 80% of the monthly
    // limit, the limit reached (voice and AI now paused), and a linked OpenAI key failing.
    case "ai_limit_80":
      return fill("notifications.tplAiLimit80", locale, {
        spent: rands(Math.round(Number(p.spent_cents ?? 0))),
        limit: rands(Math.round(Number(p.limit_cents ?? 0))),
      });
    case "ai_limit_reached":
      return fill("notifications.tplAiLimitReached", locale, { limit: rands(Math.round(Number(p.limit_cents ?? 0))) });
    // Pooled storage (20261118120000), to the owners: 80% and 95%, full, an automatic block.
    case "storage_warning":
      return fill("notifications.tplStorageWarning", locale, {
        percent: String(Number(p.percent ?? 80)),
        used: storageGb(p.used_bytes),
        total: storageGb(p.total_bytes),
      });
    case "storage_full":
      return fill("notifications.tplStorageFull", locale, { used: storageGb(p.used_bytes), total: storageGb(p.total_bytes) });
    case "storage_block_added":
      return fill("notifications.tplStorageBlockAdded", locale, {
        blocks: String(Number(p.blocks ?? 1)),
        monthly: rands(Number(p.monthly_cents ?? 0)),
        ceiling: rands(Number(p.ceiling_cents ?? 0)),
        today: rands(Number(p.today_cents ?? 0)),
      });
    // The customer-wide assistance limit replaced the per-site one (20261118120200).
    case "assistance_budget_migrated":
      return fill("notifications.tplAssistanceBudgetMigrated", locale, { limit: rands(Number(p.limit_cents ?? 0)) });
    case "ai_key_failed":
      return fill(p.fallback === "platform" ? "notifications.tplAiKeyFailedPlatform" : "notifications.tplAiKeyFailedPause", locale, {
        reason: t(
          p.reason === "quota"
            ? "notifications.aiKeyReasonQuota"
            : p.reason === "unreadable"
              ? "notifications.aiKeyReasonUnreadable"
              : "notifications.aiKeyReasonRefused",
          locale,
        ),
      });
    // Finance agreements and contracts (20261028110800), to owners and managers. The
    // payloads carry no amounts on purpose: these also travel by email and push.
    case "finance_instalment_due":
      return fill(p.kind === "balloon" ? "assetFinance.tplBalloonDue" : "assetFinance.tplInstalmentDue", locale, {
        lender: financeParty(p.lender, locale),
        machine: m,
        date: day(p.due_date, locale),
        n: String(p.seq ?? ""),
        count: String(p.count ?? ""),
      });
    case "finance_instalment_overdue":
      return fill("assetFinance.tplInstalmentOverdue", locale, {
        lender: financeParty(p.lender, locale),
        machine: m,
        date: day(p.due_date, locale),
      });
    case "contract_notice_due":
      return fill(p.auto_renews ? "assetFinance.tplNoticeDueRenews" : "assetFinance.tplNoticeDue", locale, {
        party: String(p.party ?? ""),
        date: day(p.notice_date, locale),
        end: day(p.end_date, locale),
      });
    case "contract_ending":
      return fill(p.auto_renews ? "assetFinance.tplContractRenewing" : "assetFinance.tplContractEnding", locale, {
        party: String(p.party ?? ""),
        date: day(p.end_date, locale),
      });
    default:
      return template;
  }
}

/** Each feature a tip may name, and its sentence. */
const NUDGE_FEATURE_KEY = { fuel: "tplNudgeFuel", checklists: "tplNudgeChecklists", trips: "tplNudgeTrips" } as const;

/** Each tip's own title, which is also its email's subject. */
const NUDGE_TITLE_KEY = {
  trial_ending: "nudgeTrial", setup: "nudgeSetup", quiet: "nudgeQuiet", unused_feature: "nudgeUnused",
} as const;

/** The support desk's alerts (20261028100800). */
const SUPPORT_TEMPLATES = new Set(["support_request_new", "support_customer_reply", "support_request_due", "support_reply"]);

/** A lender moved from the old machine fields with none recorded was saved as "-". */
function financeParty(value: unknown, locale: Lang): string {
  const v = String(value ?? "").trim();
  return v === "" || v === "-" ? t("assetFinance.lenderNotRecorded", locale) : v;
}

/** Short category title for a push notification. */
export function notificationTitle(template: string, locale: Lang): string {
  // The support desk's own alerts (not the older dispute chase, support_ticket_due).
  if (SUPPORT_TEMPLATES.has(template)) return t("support.pushTitle", locale);
  if (template === "push_test") return t("pushTitle.test", locale);
  const nudge = nudgeKindOf(template);
  if (nudge) return t(`pushTitle.${NUDGE_TITLE_KEY[nudge]}`, locale);
  // Finance and contract reminders have a title of their own. Their templates never start
  // with payment_, which routes to the documents family below.
  if (template.startsWith("finance_") || template.startsWith("contract_")) return t("assetFinance.pushTitle", locale);
  const family = template.startsWith("service_")
    ? "service"
    : template.startsWith("warranty_")
      ? "warranty"
      : template.startsWith("licence_")
        ? "licence"
        // Its own family, not "licence". A driver credential is not a vehicle document,
        // and titling it "Licence renewal" tells the farm something about a vehicle while
        // nothing about a vehicle has changed.
        : template.startsWith("driver_credential_")
          ? "driverCredential"
        : template === "claim_outstanding"
          ? "claim"
        : template === "client_message_partner"
          ? "clientMessage"
        : template === "idea_update"
          ? "ideas"
        : template.startsWith("calendar_task")
          ? "calendar"
        : template.startsWith("edit_conflict_")
          ? "conflicts"
        : template === "record_flag"
          ? "flags"
        : template === "announcement"
          ? "announcement"
        : template === "idea_new"
          ? "ideasAdmin"
        : template.startsWith("access_")
          ? "access"
        : template === "contractor_connected" || template === "contractor_more_time" || template === "contractor_asked"
          ? "partners"
        : template.startsWith("fault_")
          ? "fault"
          : template.startsWith("job_")
            ? "job"
            : template.startsWith("fuel_")
              ? "fuel"
              : template.startsWith("work_request_") ||
                  template === "quote_awaiting" ||
                  template === "invoice_awaiting"
                ? "work"
                : template.startsWith("partner_") ||
                    template.startsWith("quote_") ||
                    template.startsWith("invoice_") ||
                    template.startsWith("payment_")
                  ? "documents"
                : template === "low_stock" || template === "stock_short"
                  ? "stock"
                : template.startsWith("aarto_")
                  ? "aarto"
                : template.startsWith("billing_")
                  ? "billing"
                : template.startsWith("ai_")
                  ? "ai"
                  : template;
  return t(`pushTitle.${family}`, locale);
}

/** Deep link a notification click should open (best-effort; falls back to the alert centre). */
/** The vehicles a readings reminder is about (0205: `machines` holds an id and a name each). */
function staleOnes(p: NotePayload): { id: string; name: string }[] {
  return (Array.isArray(p.machines) ? (p.machines as unknown[]) : []).flatMap((m) => {
    const one = m as { machine_id?: unknown; machine_name?: unknown } | null;
    return typeof one?.machine_id === "string" && /^[0-9a-f-]{36}$/i.test(one.machine_id)
      ? [{ id: one.machine_id, name: typeof one.machine_name === "string" ? one.machine_name : "" }]
      : [];
  });
}

export function notificationUrl(template: string, payload: NotePayload): string {
  const p = payload ?? {};
  if (isNudgeTemplate(template)) return nudgeUrl(template, p);
  if (template === "push_test") return "/account";
  if (template.startsWith("edit_conflict_"))
    return typeof p.conflict_id === "string" && /^[0-9a-f-]{36}$/i.test(p.conflict_id) ? `/conflicts/${p.conflict_id}` : "/conflicts";
  if (template === "record_flag") return "/conflicts#flags";
  // A task opens on its month, at the task (20261228120000).
  if (template.startsWith("calendar_task")) {
    const month = typeof p.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.due_date) ? p.due_date.slice(0, 7) : "";
    const task = typeof p.task_id === "string" && /^[0-9a-f-]{36}$/i.test(p.task_id) ? `#task-${p.task_id}` : "";
    return `/calendar${month ? `?m=${month}` : ""}${task}`;
  }
  if (template === "staff_chat") return typeof p.href === "string" && /^\/chat\/[0-9a-f-]{36}$/i.test(p.href) ? p.href : "/chat";
  // A fault opens its own page, photo and all (16 Dec 2026); the list when the id is missing.
  if (template.startsWith("fault_")) return typeof p.fault_id === "string" && /^[0-9a-f-]{36}$/i.test(p.fault_id) ? `/faults/${p.fault_id}` : "/faults";
  // Where the contractor's customers and how long each one lasts are listed.
  if (template.startsWith("access_")) return "/contractor";
  if (template === "contractor_connected" || template === "contractor_more_time" || template === "contractor_asked") return "/partners";
  if ((template === "job_completed" || template === "job_assigned") && p.job_card_id) return `/jobcards/${p.job_card_id}`;
  // Work-request activity + quote/invoice reminders deep-link to the request itself.
  if (
    (template.startsWith("work_request_") || template === "quote_awaiting" || template === "invoice_awaiting") &&
    p.work_request_id
  )
    return `/work/${p.work_request_id}`;
  // What a client sent from their page opens that client, where the partner reads it.
  // An answer to someone's idea opens their list; a new idea opens Rapid Rise's inbox.
  if (template === "idea_update") return "/ideas";
  // An announcement opens the page it names (a path on this site only), else What's new.
  // "//host" is another site to a browser, so the character after the first slash is never one.
  if (template === "announcement") return typeof p.link === "string" && /^\/([A-Za-z0-9_?=&#-][A-Za-z0-9/_?=&#-]*)?$/.test(p.link) ? p.link : "/whats-new";
  if (template === "idea_new") return "/admin/ideas";
  if (template === "client_message_partner" && typeof p.client_id === "string" && /^[0-9a-f-]{36}$/i.test(p.client_id))
    return `/contractor/clients/${p.client_id}#client-messages`;
  // Anything that names a document opens that document, the partner-side reminders and
  // the customer's answers from the emailed link included.
  if (p.document_id) return `/documents/${p.document_id}`;
  // A low-stock nudge opens the store it is about; a shortfall opens the panel that
  // explains which services are waiting on the part.
  // The Monday summary and the readings reminder are about the whole fleet, not one vehicle.
  if (template === "weekly_digest") return "/dashboard";
  if (template === "stale_meter") return staleOnes(p).length === 1 ? `/machines/${staleOnes(p)[0].id}?tab=history#meter-reading` : "/machines?reading=old";
  if (template === "low_stock") return "/parts#store";
  if (template === "stock_short") return "/parts#next";
  // AARTO nomination reminders deep-link to the fines workflow.
  if (template.startsWith("aarto_")) return "/fines";
  // A person's own documents, which is a personnel screen rather than a machine one. The
  // payload carries no machine, so without this the fallback at the bottom would send the
  // farm to the alert centre and leave them to find the page.
  if (template.startsWith("driver_credential_")) return "/team/licences";
  // The claim itself, not the machine. A farm opening this is going to ring their broker,
  // and the reference and the lodging date are on the incident.
  if (template === "claim_outstanding") return "/incidents";
  // Straight to the repair the claim is about: the reference, the amount and the dealer
  // are all on that job card, and it is where the claim can be updated.
  if (template === "warranty_claim_outstanding" && p.job_card_id)
    return `/jobcards/${p.job_card_id}`;
  if (template === "warranty_claim_outstanding") return "/jobcards";
  // Disputes and refunds are addressed to Rapid Rise, whose billing screen is a different
  // one, sending an rr_admin to a farm's own /billing page would show them nothing they
  // can act on.
  if (template === "billing_dispute" || template === "billing_refund") return "/admin/billing";
  if (template === "capacity_quote_requested") return "/admin/billing#quote-requests";
  // The support desk: Rapid Rise opens the case, the customer opens their conversation.
  if (template === "support_reply" && typeof p.ticket_id === "string") return `/help/${p.ticket_id}`;
  if (SUPPORT_TEMPLATES.has(template) && typeof p.ticket_id === "string") return `/admin/support/${p.ticket_id}`;
  if (template === "support_ticket_due" && typeof p.ticket_id === "string") return `/admin/support/${p.ticket_id}`;
  // A ticket chase goes to the list of cases, not to a farm's billing page.
  if (template === "support_ticket_due") return "/admin/support";
  // Every other billing alert is about the same one page, and it is not a machine.
  // A suspended farm cannot open /billing (the app's layout sends it to /suspended).
  if (template === "billing_suspended") return "/suspended";
  // The owner's reading after an unpaid renewal is on /suspended, after a cancellation on /closed.
  if (template === "billing_access_ended") return "/closed";
  if (template === "billing_retrieval_ending") return p.reason === "unpaid" ? "/suspended" : "/closed";
  if (template === "retention_deletion_scheduled") return "/closed";
  if (template.startsWith("billing_")) return "/billing";
  if (template.startsWith("storage_")) return "/billing#storage";
  // The limit, the usage by person and the linked key all live on one owner page.
  if (template.startsWith("ai_") || template === "assistance_budget_migrated") return "/settings/ai";
  // An instalment opens its machine's Costs tab, where it is paid; a contract the Finance page.
  if (template.startsWith("finance_") && p.machine_id) return `/machines/${p.machine_id}?tab=costs`;
  if (template.startsWith("finance_") || template.startsWith("contract_")) return "/finance";
  if (p.machine_id) return `/machines/${p.machine_id}`;
  return "/notifications";
}
