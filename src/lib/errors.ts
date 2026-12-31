import { t, type Lang } from "@/lib/i18n";
import { megabytes, minutes, PDF_MAX_BYTES, PHOTO_MAX_BYTES, VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MAX_MS } from "@/lib/limits";

/**
 * One place that turns an error code into a sentence a person can read.
 *
 * == The problem this solves ================================================
 * Server actions in this app reject by redirecting to `?error=<something>`, and
 * there are 259 such paths. 232 of them put RAW ENGLISH or a raw Postgres
 * message straight into the URL:
 *
 *     redirect("/admin/farms?error=Name+is+required")
 *     redirect(`/admin/templates?error=${encodeURIComponent(error.message)}`)
 *
 * Pages then render whatever arrives, most of them with a hand-rolled ternary
 * chain that covers two or three codes and falls through to printing the code
 * itself:
 *
 *     <Flash tone="error" message={sp.error === "upgrade" ? t(...) : sp.error} />
 *
 * So in a product that keeps 3,560 translation keys at parity, an Afrikaans
 * farmer could be shown `need-name`, `po_line_qty`, or a Supabase error string
 * in English. And because every page invented its own mapping, coverage was
 * patchy by construction.
 *
 * == The rule ===============================================================
 * `errorMessage()` ALWAYS returns a translated sentence. An unrecognised code
 * yields the generic apology, never the raw code, a person seeing
 * "Something didn't work" learns as much as they would from `wrong_direction`,
 * and at least it is in their language.
 *
 * Adding a new error: add the code to CODE_KEYS below and the key to both
 * dictionaries. `npm run design:lint` does not police this, but
 * `scripts/i18n_parity.mjs` will catch a key that exists in one language only.
 */

/** Sentences that quote a limit name it as {photoMb}, {pdfMb}, {voiceMb} or {minutes}: one source. */
function withLimits(text: string): string {
  return text
    .replace("{photoMb}", String(megabytes(PHOTO_MAX_BYTES)))
    .replace("{pdfMb}", String(megabytes(PDF_MAX_BYTES)))
    .replace("{voiceMb}", String(megabytes(VOICE_NOTE_MAX_BYTES)))
    .replace("{minutes}", String(minutes(VOICE_NOTE_MAX_MS)));
}

/** The generic fallback. Used whenever a code is not recognised. */
const FALLBACK = "errors.generic";

/**
 * Every error code the app can emit, mapped to an i18n key.
 *
 * Keys are matched after normalisation (see `normalise`), so the slug form
 * (`need-name`), the underscore form (`need_name`) and the raw English that was
 * historically put in the URL (`Name+is+required`) all land on the same entry.
 * The raw-English aliases are kept so the mapping works even before every
 * action is converted to emit a slug.
 */
const CODE_KEYS: Record<string, string> = {
  // The direct upload pipeline (src/lib/upload): every refusal says what happened and what to
  // do next, and that the person's other details are kept. Numbers come from the catalogue.
  "upload-too-large": "upload.err.tooLarge",
  "upload-too-large-for-storage": "upload.err.tooLargeForStorage",
  "upload-wrong-type": "upload.err.wrongType",
  "upload-storage-full": "upload.err.storageFull",
  "upload-target": "upload.err.target",
  "upload-too-many": "upload.err.tooMany",
  "upload-request-reused": "upload.err.requestReused",
  "upload-expired": "upload.err.expired",
  "upload-too-long": "upload.err.tooLong",
  "upload-not-received": "upload.err.notReceived",
  "upload-malformed": "upload.err.malformed",
  "upload-too-many-pixels": "upload.err.tooManyPixels",
  "upload-unsupported-codec": "upload.err.unsupportedCodec",
  "upload-video-not-supported": "upload.err.videoNotSupported",
  "upload-empty": "upload.err.empty",
  "upload-not-attached": "upload.err.failed",
  "upload-unavailable": "upload.err.unavailable",
  "upload-interrupted": "upload.err.interrupted",
  // Machinery finance and lease tracking (20261028110000 onwards): the slugs the finance
  // functions raise and the finance actions send.
  "finance-balloon-too-large": "assetFinance.errBalloonTooLarge",
  "finance-dates": "assetFinance.errDates",
  "finance-instalment-below-interest": "assetFinance.errBelowInterest",
  "finance-instalment-mismatch": "assetFinance.errMismatch",
  "finance-instalment-too-high": "assetFinance.errTooHigh",
  "finance-instalment-too-low": "assetFinance.errTooLow",
  "finance-lender-required": "assetFinance.errLenderRequired",
  "finance-machine-invalid": "assetFinance.errMachineInvalid",
  "finance-not-active": "assetFinance.errNotActive",
  "finance-not-found": "assetFinance.errNotFound",
  "finance-payment-amount": "assetFinance.errPaymentAmount",
  "finance-payment-future": "assetFinance.errPaymentFuture",
  "finance-payment-too-much": "assetFinance.errPaymentTooMuch",
  "finance-principal-below-paid": "assetFinance.errPrincipalBelowPaid",
  "finance-principal-required": "assetFinance.errPrincipalRequired",
  "finance-rate-or-instalment": "assetFinance.errRateOrInstalment",
  "finance-schedule-invalid": "assetFinance.errScheduleInvalid",
  "finance-settle-date": "assetFinance.errSettleDate",
  "finance-statement-incomplete": "assetFinance.errStatementIncomplete",
  "finance-term-below-paid": "assetFinance.errTermBelowPaid",
  "finance-term-frequency": "assetFinance.errTermFrequency",
  "finance-term-required": "assetFinance.errTermRequired",
  "finance-rate-invalid": "assetFinance.errRateInvalid",
  "finance-lead-invalid": "assetFinance.errLeadInvalid",
  "finance-amount-invalid": "assetFinance.errAmountInvalid",
  "finance-doc-missing": "assetFinance.errDocMissing",
  "finance-doc-too-big": "assetFinance.errDocTooBig",
  "finance-doc-type": "assetFinance.errDocType",
  "finance-doc-failed": "assetFinance.errDocFailed",
  "contract-dates": "assetFinance.errContractDates",
  "contract-party-required": "assetFinance.errPartyRequired",
  "contract-renew-date": "assetFinance.errRenewDate",
  "contract-renewal-needs-end": "assetFinance.errRenewalNeedsEnd",

  "driving-invalid": "driving.error",

  // A failure that was ours (errorCode in lib/action-errors): reported, and said plainly.
  "try-again": "interaction.actionFailed",
  // A repeat of a request whose first attempt is still running (runOnce, request_claims).
  "still-saving": "errors.stillSaving",
  // Counting stock and adding parts (12 Dec 2026).
  "stock-count-invalid": "errors.stockCountInvalid",
  "stock-count-empty": "errors.stockCountEmpty",
  "parts-bulk-empty": "errors.partsBulkEmpty",
  // Moving diesel between tanks (post 11, 20261211110000).
  "transfer-invalid": "errors.transferInvalid",
  "transfer-same-tank": "errors.transferSameTank",
  "transfer-future": "errors.transferFuture",
  "fuel-future": "errors.fuelFuture",
  "line-failed": "errors.recurringLineFailed",
  "lines-failed": "errors.documentLinesFailed",

  "work-transition": "errors.workTransition",
  "work-changed": "errors.workChanged",
  "work-use-document": "errors.workUseDocument",
  "work-history-failed": "errors.workHistoryFailed",
  "work-file-saved-amount-failed": "errors.workFileSavedAmountFailed",
  "job-not-editable": "errors.jobNotEditable",
  "job-work-mode": "errors.jobWorkMode",
  "job-provider-required": "errors.jobProviderRequired",
  "job-no-changes": "errors.jobNoChanges",
  "job-changed": "errors.jobChanged",
  "this-capture-was-already-saved-with-different-intake-details": "errors.intakeChanged",
  "document-number-required": "errors.documentNumberRequired",
  "document-number-used": "errors.documentNumberUsed",
  "job-invalid-date": "errors.jobInvalidDate",
  "job-invalid-meter": "errors.jobInvalidMeter",
  "job-invalid-transition": "errors.jobInvalidTransition",
  "job-work-required": "errors.jobWorkRequired",
  "job-meter-required": "errors.jobMeterRequired",
  "job-return-reason": "errors.jobReturnReason",
  "job-assignee-invalid": "errors.jobAssigneeInvalid",
  "job-taken": "errors.jobTaken",
  "job-remove-finished": "errors.jobRemoveFinished",
  "job-remove-request": "errors.jobRemoveRequest",
  "job-remove-invoice": "errors.jobRemoveInvoice",
  "job-remove-claim": "errors.jobRemoveClaim",
  "job-remove-started": "errors.jobRemoveStarted",
  "job-meter-decreased": "errors.jobMeterDecreased",
  // record_meter_reading and record_fuel_issue (20261208120000): a reading for today or later
  // that is lower than the machine already reads. Raised in the database's own words.
  "a-currentnewer-meter-reading-cannot-decrease-the-machines-reading": "errors.meterDecreased",
  "job-invalid-line": "errors.jobInvalidLine",
  "job-line-description": "errors.jobLineDescription",
  "job-line-quantity": "errors.jobLineQuantity",
  "job-line-price": "errors.jobLinePrice",
  "job-linked-invoice": "errors.jobLinkedInvoice",
  "bad-file-type": "errors.receipt",
  "upload-failed": "errors.receipt",
  "file-too-large": "errors.receipt",
  "bad-request": "errors.badValues",
  "nothing-to-do": "errors.badValues",
  // == Permission, session, existence ========================================
  forbidden: "errors.forbidden",
  "not-allowed": "errors.forbidden",
  // Emitted as "You+can+invite+manager/mechanic/operator+only", the slashes are
  // stripped by `normalise`, which is why the key looks run-together.
  "you-can-invite-managermechanicoperator-only": "errors.inviteRole",
  auth: "errors.session",
  "no-profile": "errors.session",
  "mfa-off-failed": "errors.mfaOffFailed",
  "mfa-required": "errors.mfaRequired",
  "email-test-only": "errors.emailTestOnly",
  "no-farm": "errors.noFarm",
  "no-farm-context": "errors.noFarm",
  "missing-farm": "errors.noFarm",
  "farm-not-found": "errors.noFarm",
  "no-workshop": "errors.noWorkshop",
  "not-found": "errors.notFound",
  "schedule-not-found": "errors.notFound",
  "template-not-found": "errors.notFound",
  "part-not-found": "errors.notFound",
  "partner-not-found": "errors.notFound",
  "suggested-partner-not-found": "errors.notFound",
  "unknown-template": "errors.notFound",
  "missing-fine": "errors.notFound",
  "missing-partner": "errors.notFound",
  "missing-vehicle": "errors.notFound",
  "missing-machine": "errors.pickMachine",
  "missing-id": "errors.missing",
  "missing-ids": "errors.missing",
  missing: "errors.missing",
  empty: "errors.missing",

  // == Things the person needs to fill in ====================================
  name: "errors.needName",
  "need-name": "errors.needName",
  "missing-name": "errors.needName",
  "name-is-required": "errors.needName",
  "kit-name-is-required": "errors.needName",
  "part-number-is-required": "errors.needPartNo",
  "pick-a-part-or-enter-a-part-number": "errors.needPartNo",
  "need-amount": "errors.needAmount",
  "quote-date": "docAnswer.extendPast",
  "budget-amount-is-required": "errors.needAmount",
  "enter-a-quote-amount": "errors.needQuote",
  "enter-an-invoice-amount": "errors.needInvoice",
  "need-email": "errors.needEmail",
  // An emailed link opened in another browser than the one that asked for it (PKCE).
  "auth-other-browser": "auth.errOtherBrowser",
  "a-valid-email-is-required": "errors.needEmail",
  "a-valid-email-is-required-to-invite": "errors.needEmail",
  "need-description": "errors.needDescription",
  // New quote / invoice with its lines in one save (17 Dec 2026).
  "too-many-lines": "errors.tooManyLines",
  // A price or a discount that cannot be read is said, not saved as nothing (31 Dec 2026).
  "line-price": "errors.linePrice",
  "discount-unclear": "errors.discountUnclear",
  "lines-not-saved": "errors.linesNotSaved",
  // Two people changed the same record (20261217090000).
  "already-decided": "conflicts.errAlreadyDecided",
  "conflict-choice": "conflicts.errChoice",
  "conflict-record-gone": "conflicts.errRecordGone",
  // Added on the phone to a record made offline that FLEETWISE refused: it waits for that one.
  "waits-for-record": "offline.reason.waitsForRecord",
  "task-is-required": "errors.needDescription",
  "empty-note": "errors.needDescription",
  "pick-a-machine-and-describe-the-problem": "errors.needFault",
  "need-recipient": "errors.needRecipient",
  "missing-recipient": "errors.needRecipient",
  "need-supplier": "errors.needSupplier",
  "need-line": "errors.needLine",
  "add-at-least-one-valid-line": "errors.needLine",
  "template-has-no-lines": "errors.needLine",
  "kit-has-no-items": "errors.needLine",
  "name-and-lines-required": "errors.needLine",
  "pick-a-kit": "errors.pickKit",
  "pick-a-template": "errors.pickTemplate",
  "pick-a-machine": "errors.pickMachine",
  "expiry-date-is-required": "errors.needExpiry",
  "set-an-hour-or-month-interval": "errors.needInterval",
  // Services, parts and tasks (open request 47, 20261228100000 to 20261228120000).
  "service-done-future": "errors.serviceDoneFuture",
  "service-done-no-task": "errors.serviceDoneNoTask",
  "service-interval-positive": "errors.serviceIntervalPositive",
  "service-last-above-meter": "errors.serviceLastAboveMeter",
  "task-assignee-not-member": "errors.taskAssigneeNotMember",
  "task-title-required": "errors.taskTitleRequired",
  "task-date-required": "errors.taskDateRequired",
  "stock-not-kept": "errors.stockNotKept",
  "stock-need-qty": "errors.needQty",
  "enter-a-valid-reading": "errors.badReading",
  "void-reason": "errors.needReason",
  "revise-reason": "errors.needReason",
  "writeoff-reason": "errors.needReason",
  "revise-empty": "errors.needLine",

  // == Values that don't make sense ==========================================
  "invalid-values": "errors.badValues",
  "invalid-status": "errors.badValues",
  "bad-status": "errors.badValues",
  "invalid-type": "errors.badValues",
  "bad-plan": "errors.badValues",
  "wrong-direction": "errors.wrongDirection",
  "save-failed": "errors.saveFailed",

  // == Meter corrections and replacements (20260920100000) ===================
  // The commands refuse in English prose from a migration, so the action turns each
  // refusal into a code rather than putting a Postgres sentence on a farmer's screen.
  "meter-correct-missing": "errors.meterCorrectMissing",
  "meter-correct-failed": "errors.meterCorrectFailed",
  "meter-replace-invalid": "errors.meterReplaceInvalid",
  "meter-replace-failed": "errors.meterReplaceFailed",

  // == Subscription billing ==================================================
  // None of these were mapped, so every refusal on /billing and /admin/billing
  // rendered as the generic apology, including the ones a person can act on
  // ("there is no saved card", "a payment is already in progress"). Several of
  // them are about MONEY, where "Something didn't work" is the least useful
  // sentence available: the first question is always whether they were charged,
  // so each of these answers it.
  "billing-unavailable": "errors.billingUnavailable",
  "billing-site-url-missing": "errors.billingUnavailable",
  // The vehicle ceiling (20260910230000). Three codes rather than one, because the person
  // reading them is different each time: the owner adding a vehicle can buy more slots,
  // the owner importing a sheet needs to know the whole file was refused, and the
  // CONTRACTOR cannot fix it at all and must be told whose limit it is.
  // Self-serve sign-up (20260911120000). A visitor who has not signed in yet reads
  // these, so every one says what to do next rather than what went wrong.
  "signup-email": "errors.signupEmail",
  "signup-password": "errors.signupPassword",
  "signup-name": "errors.signupName",
  "signup-farm": "errors.signupFarm",
  "signup-vehicles": "errors.signupVehicles",
  "signup-too-many": "errors.signupTooMany",
  // The sign-up rate limit (20260918130000). Worded as congestion rather than as an
  // accusation: the overwhelming majority of people who ever see it are sharing an office
  // connection with somebody else who just signed up, not abusing anything.
  "signup-busy": "errors.signupBusy",
  "signup-company": "errors.signupCompany",
  "handover-ended": "handover.errors.ended",
  "pooled-failed": "adminArrangements.failed",
  "pooled-own-subscription": "adminArrangements.ownSubscription",
  "pooled-main-unpaid": "adminArrangements.mainUnpaid",
  "dfy-bad": "adminArrangements.dfyBad",
  "usage-bad": "adminArrangements.usageBad",
  "usage-nothing": "adminArrangements.usageNothing",
  "fuel-card-file": "fuelCards.errors.file",
  "fuel-card-columns": "fuelCards.errors.columns",
  "fuel-card-empty": "fuelCards.errors.empty",
  "fuel-card-vehicle": "fuelCards.errors.vehicle",
  "trip-vehicle": "trips.errors.vehicle",
  "trip-failed": "trips.errors.failed",
  "trip-reading": "trips.errors.reading",
  "trip-ended-time": "trips.errors.endedTime",
  "trip-already-started": "trips.errors.alreadyStarted",
  "trip-not-underway": "trips.errors.notUnderway",
  "trip-load-closed": "trips.errors.loadClosed",
  "trip-closing-required": "trips.errors.closingRequired",
  "trip-customer": "trips.errors.customer",
  "trip-received-by": "trips.errors.receivedBy",
  "trip-photo": "trips.errors.photo",
  "trip-amount": "trips.errors.amount",
  "route-not-configured": "routes.errors.not_configured",
  "route-none": "routes.errors.no_route",
  "route-limit": "routes.errors.limit",
  "route-unavailable": "routes.errors.unavailable",
  "route-stops": "routes.errors.invalid",
  "route-closed": "routes.errors.closed",
  "machine-move-failed": "machineMove.failed",
  "machine-move-other-customer": "machineMove.otherCustomer",
  "closure-owner-only": "closure.errors.ownerOnly",
  "closure-understood": "closure.errors.understood",
  "closure-export-first": "closure.errors.exportFirst",
  "closure-link-dead": "closure.errors.linkDead",
  "closure-name": "closure.errors.name",
  "closure-failed": "closure.errors.failed",
  "unsubscribe-failed": "unsubscribe.failed",
  "apply-missing": "errors.applyMissing",
  "apply-email": "errors.applyEmail",
  "apply-consent": "errors.applyConsent",
  "apply-busy": "errors.applyBusy",
  "apply-failed": "errors.applyFailed",
  "join-code": "errors.joinCode",
  "join-email": "errors.joinEmail",
  "join-email-taken": "errors.joinEmailTaken",
  "join-used": "errors.joinUsed",
  "join-busy": "errors.joinBusy",
  "join-failed": "errors.joinFailed",
  "join-mail-failed": "errors.joinMailFailed",
  "partner-name-needed": "errors.partnerNameNeeded",
  "partner-connected": "errors.partnerConnected",
  "partner-no-login": "errors.partnerNoLogin",
  "partner-not-connected": "errors.partnerNotConnected",
  "client-link-unavailable": "errors.clientLinkUnavailable",
  "client-link-closed": "errors.clientLinkClosed",
  // A contractor asking a customer for more time (20261208230000).
  "more-time-no-end": "errors.moreTimeNoEnd",
  "more-time-no-link": "errors.moreTimeNoLink",
  "application-missing": "errors.applicationMissing",
  "application-email-taken": "errors.applicationEmailTaken",
  "application-failed": "errors.applicationFailed",
  // One sentence for every reason a promo code did not work, unknown, switched off,
  // expired, or all taken. Saying which would tell a stranger trying codes that a
  // particular one exists, and the visitor's next move is the same either way.
  "signup-promo": "errors.signupPromo",
  // Emitted twice by /signup when the posted plan or period is not one we sell. It was
  // never mapped, so the product's own front door answered with the generic apology.
  "signup-plan": "errors.signupPlan",
  "terms-required": "errors.termsRequired",
  // The wording was redeployed between the page loading and the form arriving, so what
  // they ticked is not what we publish. Ask again rather than record the wrong version.
  "terms-stale": "errors.termsStale",
  "billing-not-paid": "errors.billingNotPaid",
  "signup-plan-unavailable": "errors.signupPlanUnavailable",
  // fuel/actions.ts bounces with raw English sentences, `bounce("Enter a tank name")` -
  // which `norm()` turns into these. Unmapped, they fell through to the fallback, so the
  // sentence the author wrote was the one thing nobody read. Mapped here rather than by
  // editing that file, which also makes them translated.
  "enter-a-tank-name": "errors.tankName",
  "enter-a-tank-and-litres": "errors.tankAndLitres",
  "pick-a-tank": "errors.pickTank",
  "signup-failed": "errors.signupFailed",
  // Self-serve plan and slot changes (20260911140000).
  "billing-quota-invalid": "errors.billingQuotaInvalid",
  "billing-quota-below-fleet": "errors.billingQuotaBelowFleet",
  "billing-quota-failed": "errors.billingQuotaFailed",
  "billing-plan-invalid": "errors.billingPlanInvalid",
  "billing-plan-failed": "errors.billingPlanFailed",
  "vehicle-limit-reached": "errors.vehicleLimitReached",
  "vehicle-limit-import": "errors.vehicleLimitImport",
  "vehicle-limit-client": "errors.vehicleLimitClient",
  "billing-no-subscription": "errors.billingNoSubscription",
  "billing-nothing-due": "errors.billingNothingDue",
  "billing-in-flight": "errors.billingInFlight",
  // A lost claim and an in-flight attempt are the same thing to the reader:
  // somebody else is already paying this, wait rather than press again.
  "billing-claim-failed": "errors.billingInFlight",
  "billing-below-minimum": "errors.billingBelowMinimum",
  "billing-no-card": "errors.billingNoCard",
  "billing-no-email": "errors.billingNoEmail",
  "billing-declined": "errors.billingDeclined",
  "billing-mismatch": "errors.billingMismatch",
  "billing-checkout-failed": "errors.billingCheckoutFailed",
  "billing-reconcile-failed": "errors.billingReconcileFailed",
  "billing-already-cancelled": "errors.billingAlreadyCancelled",
  "billing-not-cancelling": "errors.billingNotCancelling",
  "billing-already-subscribed": "errors.billingAlreadySubscribed",
  "billing-bad-plan": "errors.billingBadPlan",
  "billing-bad-period": "errors.billingBadPeriod",
  "billing-bad-trial": "errors.billingBadTrial",
  // A discount is a percentage or an amount, never both (20260920150000). The database
  // refuses it too; this is so the refusal is a sentence rather than a check constraint.
  "billing-discount-both": "errors.billingDiscountBoth",
  "billing-discount-bad": "errors.billingDiscountBad",
  // Driver and operator documents (20260921090000). The database refuses the impossible
  // combinations too, one person or one name, never both, and these turn each refusal
  // into a sentence a farmer can act on instead of a check-constraint name.
  "credential-bad-type": "errors.credentialBadType",
  "credential-two-people": "errors.credentialTwoPeople",
  "credential-no-person": "errors.credentialNoPerson",
  "credential-bad-date": "errors.credentialBadDate",
  "credential-backwards": "errors.credentialBackwards",
  "credential-bad-lead": "errors.credentialBadLead",
  "credential-missing": "errors.credentialMissing",
  "credential-save-failed": "errors.credentialSaveFailed",
  // Accidents and insurance claims (20260921100000). The two "need" codes mirror check
  // constraints the database would otherwise refuse by name: a claim that has been paid
  // carries its amount and its date, or the "still owed by the insurer" total on the same
  // screen would quietly be too small.
  "incident-bad-kind": "errors.incidentBadKind",
  "incident-bad-status": "errors.incidentBadStatus",
  "incident-bad-date": "errors.incidentBadDate",
  "incident-bad-amount": "errors.incidentBadAmount",
  "incident-bad-id": "errors.incidentBadId",
  "incident-need-lodged": "errors.incidentNeedLodged",
  "incident-need-settlement": "errors.incidentNeedSettlement",
  "incident-missing": "errors.incidentMissing",
  "incident-save-failed": "errors.incidentSaveFailed",
  // Book-value policy (20260921110000). "forbidden" is deliberately NOT one of these: the
  // RPC raises 42501 for a role that may not set a policy, and the action maps that to the
  // existing permission sentence rather than inventing a second way to say the same thing.
  "depreciation-missing": "errors.depreciationMissing",
  "depreciation-bad-method": "errors.depreciationBadMethod",
  "depreciation-bad-rate": "errors.depreciationBadRate",
  "depreciation-bad-life": "errors.depreciationBadLife",
  "depreciation-bad-residual": "errors.depreciationBadResidual",
  "depreciation-bad-date": "errors.depreciationBadDate",
  "depreciation-save-failed": "errors.depreciationSaveFailed",
  // Warranty claims (20260921120000). "too-much" and "duplicate" are database refusals
  // turned into the sentence that names what to do: a claim cannot exceed the repair, and
  // one repair carries one live claim.
  "warranty-bad-status": "errors.warrantyBadStatus",
  "warranty-bad-date": "errors.warrantyBadDate",
  "warranty-bad-amount": "errors.warrantyBadAmount",
  "warranty-need-submitted": "errors.warrantyNeedSubmitted",
  "warranty-need-payout": "errors.warrantyNeedPayout",
  "warranty-too-much": "errors.warrantyTooMuch",
  "warranty-duplicate": "errors.warrantyDuplicate",
  "warranty-missing": "errors.warrantyMissing",
  "warranty-save-failed": "errors.warrantySaveFailed",
  // Asking for help (20260921141000). "too-many" is the per-farm ceiling and the only one
  // of these with a next step, so it does not fall through to the generic apology.
  "help-need-subject": "errors.helpNeedSubject",
  "help-need-message": "errors.helpNeedMessage",
  "help-subject-long": "errors.helpSubjectLong",
  "help-message-long": "errors.helpMessageLong",
  "help-too-many": "errors.helpTooMany",
  "help-failed": "errors.helpFailed",
  "idea-need-title": "errors.ideaNeedTitle",
  "idea-too-many": "errors.ideaTooMany",
  "idea-bad-screenshot": "errors.ideaBadScreenshot",
  "refer-failed": "errors.referFailed",
  "idea-failed": "errors.ideaFailed",
  "announce-failed": "errors.announceFailed",
  "announce-link": "errors.announceLink",
  // The support desk (20261028100900 to 20261028101300, lib/support/refusals.ts).
  "support-slow-down": "support.errors.slowDown",
  "support-farm-not-yours": "support.errors.farmNotYours",
  "support-export-owner": "support.errors.exportOwner",
  "support-kind-invalid": "support.errors.kindInvalid",
  "support-need-message": "support.errors.needMessage",
  "support-message-long": "support.errors.messageLong",
  "support-closed": "support.errors.closed",
  "support-status-invalid": "support.errors.statusInvalid",
  "support-need-resolution": "support.errors.needResolution",
  "support-assignee-invalid": "support.errors.assigneeInvalid",
  "support-person-invalid": "support.errors.personInvalid",
  "support-channel-invalid": "support.errors.channelInvalid",
  "support-no-customer": "support.errors.noCustomer",
  "support-visit-reason": "support.errors.visitReason",
  "support-visit-ticket": "support.errors.visitTicket",
  "support-visit-farm": "support.errors.visitFarm",
  "support-settings-invalid": "support.errors.settingsInvalid",
  "support-holiday-invalid": "support.errors.holidayInvalid",
  // Rapid Rise's client page (/admin/farms/[id]).
  "admin-farm-invalid": "adminHome.errors.farmInvalid",
  "admin-farm-activate-by-payment": "adminHome.errors.activateByPayment",
  "admin-invite-role": "adminHome.errors.inviteRole",
  "admin-invite-fields": "adminHome.errors.inviteFields",
  "admin-user-invalid": "adminHome.errors.userInvalid",
  "admin-user-self": "adminHome.errors.userSelf",
  // Tyres (20260921150000). "not-fitted" is the RPC refusing to take off a tyre that is
  // on nothing, which is a mistake with a next step rather than a failure.
  "tyre-bad-number": "errors.tyreBadNumber",
  "tyre-bad-date": "errors.tyreBadDate",
  "tyre-need-machine": "errors.tyreNeedMachine",
  "tyre-missing": "errors.tyreMissing",
  "tyre-not-fitted": "errors.tyreNotFitted",
  "tyre-save-failed": "errors.tyreSaveFailed",
  "tyre-runs-back": "errors.tyreRunsBack",
  "tyre-off-before-on": "errors.tyreOffBeforeOn",
  "tyre-same-place": "errors.tyreSamePlace",
  "tyre-nothing-measured": "errors.tyreNothingMeasured",
  "tyre-too-many": "errors.tyreTooMany",
  "billing-save-failed": "errors.saveFailed",

  // == Somebody's own account (20260911190000) ===============================
  // Until these shipped there was no way for anyone to change their own password or email
  // at all, so there were no codes for it either.
  "name-required": "errors.nameRequired",
  "template-lines": "errors.templateLines",
  "too-long": "errors.tooLong",
  "password-short": "errors.passwordShort",
  "password-mismatch": "errors.passwordMismatch",
  "password-failed": "errors.passwordFailed",
  "email-unchanged": "errors.emailUnchanged",
  "email-failed": "errors.emailFailed",
  // An operator problem, and the sentence says so, a farmer reading "we could not send"
  // will check their own spelling for something that is entirely ours.
  "email-not-configured": "errors.emailNotConfigured",
  "no-email": "errors.noEmail",
  "more-than-owed": "errors.moreThanOwed",
  "refund-too-big": "errors.refundTooBig",
  "not-an-invoice": "errors.notAnInvoice",

  // == State that blocks the action ==========================================
  locked: "errors.locked",
  closed: "errors.closed",
  "not-issued": "errors.notIssued",
  "already-void": "errors.alreadyVoid",
  "already-sent": "errors.alreadySent",
  "already-linked": "errors.alreadyLinked",
  "already-synced": "errors.alreadySynced",
  "already-settled": "errors.alreadySettled",
  "not-linked": "errors.notLinked",
  "this-partner-is-not-connected-yet": "errors.notLinked",
  "revoke-failed": "errors.revokeFailed",

  // == Entitlement ===========================================================
  upgrade: "errors.upgrade",
  "upgrade-required": "errors.upgrade",

  // == Files and import ======================================================
  "logo-format": "errors.logoFormat",
  "logo-too-big": "errors.logoTooBig",
  "receipt": "errors.receipt",
  // The purchase saved but its photo did not stick (keepPostedReceipt), and why.
  "receipt-failed": "expenses.receiptErr.failed",
  "receipt-no-file": "expenses.receiptErr.no_file",
  "receipt-too-big": "expenses.receiptErr.too_big",
  "receipt-wrong-type": "expenses.receiptErr.wrong_type",
  // The same number from the same supplier is on the books already (partner_expenses_supplier_ref_uq, 0501).
  "purchase-twice": "expenses.errTwice",
  "purchase-bank-total": "expenses.errBankTotal",
  "purchase-money": "expenses.errMoney",
  // A contractor or an API call aimed at a farm that is suspended, closed or not paid yet.
  "farm-not-active": "errors.farmNotActive",
  "support-look-only": "errors.supportLookOnly",
  "billing-extend-bad": "errors.billingExtendBad",
  "billing-extend-reason": "errors.billingExtendReason",
  "billing-manual-bad": "errors.billingManualBad",
  "billing-manual-proof": "errors.billingManualProof",
  "billing-manual-proof-big": "errors.billingManualProofBig",
  "billing-manual-proof-type": "errors.billingManualProofType",
  "billing-manual-reason": "errors.billingManualReason",
  // The database's own refusals for a manual payment (20261029100000), by their words.
  "billing-the-amount-must-be-more-than-nothing-and-no-more-than-is-owed": "errors.billingManualAmount",
  "billing-that-bank-reference-is-already-recorded": "errors.billingManualDuplicate",
  "billing-a-card-payment-is-still-in-flight-on-this-invoice": "errors.billingManualInFlight",
  "billing-only-an-open-invoice-can-be-paid": "errors.billingManualNotOpen",
  "billing-the-date-received-must-be-within-the-last-year": "errors.billingManualDate",
  "billing-the-bank-reference-is-needed": "errors.billingManualReference",
  "billing-choose-how-it-was-paid": "errors.billingManualMethod",
  "billing-only-a-payment-recorded-by-hand-can-be-reversed-here": "errors.billingManualNotManual",
  "billing-that-payment-is-already-reversed": "errors.billingManualReversed",
  "billing-service-bad": "errors.billingServiceBad",
  "billing-service-empty": "errors.billingServiceEmpty",
  "billing-an-invoice-for-nothing-is-not-sent": "errors.billingServiceNothing",
  "billing-the-due-date-must-be-within-the-next-120-days": "errors.billingServiceDue",
  "no-csv-provided": "errors.noCsv",
  "invalid-csv-header": "errors.badCsvHeader",
  "no-valid-rows": "errors.noValidRows",
  "nothing-valid": "errors.noValidRows",
  "too-many-rows": "errors.tooManyRows",
  "too-many": "errors.tooManyRows",

  // == Purchase orders =======================================================
  // These are emitted in camelCase (`po-needSupplier`), which `normalise`
  // lower-cases WITHOUT inserting a separator, so the lookup key has no hyphen
  // in the second half. Verified against what the code actually emits rather
  // than guessed; `scripts/` has a check that every emitted code is covered.
  "po-badstatus": "errors.badValues",
  "po-cannotconvert": "errors.poCannot",
  "po-failed": "errors.saveFailed",
  "po-hasexpense": "errors.poHas",
  "po-linefailed": "po.err.lineFailed",
  "po-needamount": "errors.needAmount",
  "po-needdescription": "errors.needDescription",
  "po-needqty": "errors.needQty",
  "po-needsupplier": "errors.needSupplier",
  "po-notfound": "errors.notFound",

  // == Cross-farm attempts (these are RLS doing its job) =====================
  "you-cannot-record-a-reading-for-that-farm": "errors.wrongFarm",
  "you-cannot-report-a-fault-for-that-farm": "errors.wrongFarm",
  "wrong-farm": "errors.wrongFarm",

  // == Team invites ==========================================================
  "email-name-and-role-required": "errors.needInvite",
  "invite-refused": "errors.inviteRefused",
  "invite-switched-off": "errors.inviteSwitchedOff",
  "invite-failed": "errors.inviteFailed",

  // == Auth ==================================================================
  "need-password": "errors.needPassword",
  // The bot check (lib/security/turnstile.ts) on sign-up, sign-in and the partner form: the
  // token was missing or refused (or JavaScript is off), or Cloudflare could not be asked.
  "captcha-retry": "errors.captchaRetry",
  "captcha-unavailable": "errors.captchaUnavailable",
  // Too many sign-in attempts for this address or from this connection
  // (lib/security/sign-in-throttle.ts). The same words whether or not the address exists.
  "signin-busy": "errors.signinBusy",

  // The public QR actions use a bare `?error=1` as a generic sentinel. Mapped so
  // it resolves to a sentence rather than the digit.
  "1": FALLBACK,

  unknown: FALLBACK,

  // == Billing: paying and cancelling a stopped farm (review round 4) ========
  // The claim refused the amount it was given twice: an EFT landed while the person was
  // paying (finding app-11). They look at the bill again rather than pay a stale figure.
  "billing-amount-changed": "errors.billingAmountChanged",
  // A suspended subscription is not cancelled; paying is the way out (finding money-4).
  "billing-cancel-suspended": "errors.billingCancelSuspended",
  // A sign-up that has not paid has nothing to cancel; unpaid, it closes by itself (round 5,
  // finding money-8). A cancelled one reuses billing-already-cancelled.
  "billing-cancel-pending": "errors.billingCancelPending",
  // Slots and plan are not changed on a paused subscription (round 5, gate-3).
  "billing-change-paused": "errors.billingChangePaused",
  "billing-eft-too-long": "errors.billingEftTooLong",
  "billing-discount-needs-end": "errors.billingDiscountNeedsEnd",
  // The plan minimum (20261104200000): fewer slots than five, or a plan change onto a
  // price with a minimum the farm's slots do not reach.
  "billing-slots-minimum": "errors.billingSlotsMinimum",
  "billing-plan-needs-slots": "errors.billingPlanNeedsSlots",
  // == Rapid Rise's billing console, the rest of its refusals (app-2) ===========
  // Every refusal the four admin RPCs can raise, by their words, in their latest
  // definitions: billing_record_manual_payment (20261029100000), billing_reverse_manual_payment
  // (20261029130000), billing_raise_service_invoice (20261029120000) and
  // admin_extend_billing_access (20261029140000, plus its paused-or-overdue rule). "Rapid
  // Rise only" is 42501 and reads as `forbidden`; "BILLING: no subscription" folds onto
  // `billing-no-subscription` above. `billing-amount-unclear` (app-5),
  // `billing-manual-proof-failed` and `billing-service-qty` are the actions' own codes.
  "billing-amount-unclear": "errors.billingAmountUnclear",
  "billing-manual-proof-failed": "errors.billingManualProofFailed",
  "billing-attach-the-proof-of-payment": "errors.billingManualProof",
  "billing-no-such-invoice": "errors.billingNoSuchInvoice",
  "billing-say-why-the-payment-is-reversed": "errors.billingManualReason",
  "billing-no-such-farm": "errors.billingNoSuchFarm",
  "billing-add-between-one-and-twenty-lines": "errors.billingServiceLines",
  "billing-every-line-needs-a-description": "errors.billingServiceDescription",
  "billing-a-quantity-must-be-from-1-to-10000": "errors.billingServiceQty",
  "billing-service-qty": "errors.billingServiceQty",
  "billing-a-price-must-be-from-r0-to-r1-000-000": "errors.billingServicePrice",
  "billing-extend-access-by-up-to-60-days": "errors.billingExtendBad",
  "billing-say-why-access-is-extended": "errors.billingExtendReason",
  "billing-only-a-paused-or-overdue-farm-can-be-kept-open": "errors.billingExtendNotOverdue",
  // == Support equipment and plan gates on new work (20261114090100, 20261114090200) ===
  // The tables refuse restricted work for an equipment asset with these slugs, whatever
  // path wrote it (screen, offline replay, assistant, import, API).
  "equipment-refused-driver-workflow": "errors.equipmentRefusedDriver",
  "equipment-refused-driving-log": "errors.equipmentRefusedDriver",
  "equipment-refused-maps": "errors.equipmentRefusedTracking",
  "equipment-refused-fuel": "errors.equipmentRefusedFuel",
  "equipment-refused-budgets": "errors.equipmentRefusedBudgets",
  "equipment-refused-finance-agreements": "errors.equipmentRefusedFinance",
  "equipment-refused-tyre-detail": "errors.equipmentRefusedTyres",
  "equipment-refused-trips": "errors.equipmentRefusedTrips",
  "equipment-refused-road-licensing": "errors.equipmentRefusedLicensing",
  "equipment-refused-depreciation": "errors.equipmentRefusedDepreciation",
  "equipment-type-not-eligible": "errors.equipmentTypeNotEligible",
  "equipment-review-reason": "errors.equipmentReviewReason",
  "equipment-review-bad": "errors.equipmentReviewBad",
  "equipment-review-closed": "errors.equipmentReviewClosed",
  "plan-feature-trips": "errors.planFeatureTrips",
  "plan-feature-maps": "errors.planFeatureMaps",
  // Trips and maps after a downgrade, map readiness in the database (20261119090000).
  "maps-not-ready": "errors.mapsNotReady",
  "trip-driver-not-member": "errors.tripDriverNotMember",
  // The machine import (B3): refusals said in words, not English in the address bar.
  "import-empty": "errors.importEmpty",
  "import-header": "errors.importHeader",
  "sheet-unreadable": "errors.sheetUnreadable",
  "import-no-valid": "errors.importNoValid",
  "import-too-many": "errors.importTooMany",
  // Capacity and conversion (20261114090300).
  "equipment-limit-reached": "errors.equipmentLimitReached",
  "equipment-not-in-agreement": "errors.equipmentNotInAgreement",
  "equipment-retired": "errors.equipmentRetired",
  "capacity-needed": "errors.capacityNeeded",
  "preview-changed": "errors.previewChanged",
  "equipment-convert-same": "errors.equipmentConvertSame",
  "equipment-convert-open-driving": "errors.equipmentConvertOpenDriving",
  "equipment-convert-open-trips": "errors.equipmentConvertOpenTrips",
  "equipment-convert-tracker-linked": "errors.equipmentConvertTrackerLinked",
  "preview-bad-quantity": "errors.previewBadQuantity",
  // == Mid-period changes (20261115110000) =====================================
  // Raised by the quote engine with the slug as the message, or returned as a quote's
  // `reason` when a change cannot be priced.
  "quote-changed": "errors.quoteChanged",
  "quote-expired": "errors.quoteExpired",
  "quote-not-open": "errors.quoteNotOpen",
  "quote-not-found": "errors.quoteNotFound",
  "quote-awaiting-payment": "errors.quoteAwaitingPayment",
  "billing-subscription-ended": "errors.billingSubscriptionEnded",
  "billing-change-pending": "errors.billingChangePending",
  "billing-plan-unpriced": "errors.billingPlanUnpriced",
  "billing-change-metered": "errors.billingChangeMetered",
  "billing-quantity-invalid": "errors.billingQuantityInvalid",
  "billing-equipment-not-reducible": "errors.billingEquipmentNotReducible",
  "billing-capacity-quote": "errors.billingCapacityQuote",
  "billing-change-mixed": "errors.billingChangeMixed",
  "billing-grace-no-extras": "errors.billingGraceNoExtras",
  // Custom asset fields (20261121100000).
  "custom-field-invalid": "errors.customFieldInvalid",
  "custom-field-limit": "errors.customFieldLimit",
  "custom-field-required": "errors.customFieldRequired",
  "custom-field-retired": "errors.customFieldRetired",
  "custom-field-choice-in-use": "errors.customFieldChoiceInUse",
  "plan-feature-custom_fields": "errors.planFeatureCustomFields",
  // Import staging (20261121110000).
  "import-invalid": "errors.importInvalid",
  "import-file-too-large": "errors.importFileTooLarge",
  "import-closed": "errors.importClosed",
  "import-unreviewed": "errors.importUnreviewed",
  "import-undecided": "errors.importUndecided",
  "import-incomplete": "errors.importIncomplete",
  "import-date-future": "errors.importDateFuture",
  "import-extraction-off": "errors.importExtractionOff",
  "import-extraction-spend": "errors.importExtractionSpend",
  "import-extraction-failed": "errors.importExtractionFailed",
  "plan-feature-document_extraction": "errors.planFeatureDocumentExtraction",
  // Manual questions (20261121120000).
  "manual-not-a-manual": "errors.manualNotAManual",
  "manual-questions-off": "errors.manualQuestionsOff",
  // A scanned manual needs the AI reader, switched off here (MANUAL_READER_PROVIDER=none).
  "manual-scanned-off": "errors.manualScannedOff",
  "manual-invalid": "errors.manualInvalid",
  "manual-empty": "errors.manualEmpty",
  // Storage blocks and automatic storage (20261118120000, 20261118120100).
  "storage-reduction-over-usage": "errors.storageReductionOverUsage",
  "storage-ceiling-invalid": "errors.storageCeilingInvalid",
  "storage-ceiling-too-low": "errors.storageCeilingTooLow",
  "storage-terms-required": "errors.storageTermsRequired",
  "storage-auto-failed": "errors.storageAutoFailed",
  "billing-change-failed": "errors.billingChangeFailed",
  // The owner's 90 days of reading (20261115120000).
  "retrieval-owner-only": "errors.retrievalOwnerOnly",
  "retrieval-ended": "errors.retrievalEnded",
  // Ending a subscription at once is Rapid Rise's, after an agreed refund (decision 26).
  "billing-cancel-immediate": "errors.billingCancelImmediate",
  // Sign-up with support equipment and the 200 line (20261115130000).
  "signup-equipment": "errors.signupEquipment",
  "signup-capacity-quote": "errors.signupCapacityQuote",
  // Done-For-You agreements and service orders (20261120100000).
  "service-invalid": "errors.serviceInvalid",
  "service-changed": "errors.serviceChanged",
  "service-expired": "errors.serviceExpired",
  "service-not-open": "errors.serviceNotOpen",
  "service-not-ready": "errors.serviceNotReady",
  "service-not-orderable": "errors.serviceNotOrderable",
  "service-below-minimum": "errors.serviceBelowMinimum",
  "service-overlap": "errors.serviceOverlap",
  "service-not-accepted": "errors.serviceNotAccepted",
  "service-billing-site": "errors.serviceBillingSite",
  "service-no-subscription": "errors.serviceNoSubscription",
  "service-agreement-term": "errors.serviceAgreementTerm",
  "service-terms-required": "errors.serviceTermsRequired",
  // Scheduled deletion and the complete export (20261120110000, 20261120120000).
  "retention-invalid": "errors.retentionInvalid",
  // The Android app's versions at /admin/app-version (20261128100000).
  "app-version-invalid": "errors.appVersionInvalid",
  "retention-phrase": "errors.retentionPhrase",
  "retention-blocked": "errors.retentionBlocked",
  "export-invalid": "errors.exportInvalid",
  "export-limit": "errors.exportLimit",
  "export-not-allowed": "errors.exportNotAllowed",
};

/**
 * Fold every historical spelling of a code onto one lookup key.
 *
 * Handles the three shapes that reach us: slugs (`need-name`), snake case
 * (`wrong_direction`) and the raw English that was put straight in the URL
 * (`Name+is+required`, which arrives here already decoded to `Name is
 * required`). Trailing punctuation is dropped so `Not found.` matches
 * `not-found`.
 */
function normalise(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[+_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Turn whatever arrived in `?error=` into a sentence in the reader's language.
 *
 * Returns `undefined` for an absent code so it drops straight into a `Flash`:
 *
 *   <Flash tone="error" message={errorMessage(sp.error, locale)} />
 */
export function errorMessage(
  code: string | string[] | undefined | null,
  locale: Lang,
): string | undefined {
  if (!code) return undefined;
  const raw = Array.isArray(code) ? code[0] : code;
  if (!raw) return undefined;

  const key = CODE_KEYS[normalise(raw)];
  if (key) return withLimits(t(key, locale));

  // An unmapped code is a gap in this file, not something to show a farmer.
  // Surface it to the developer without ever putting it on screen.
  if (process.env.NODE_ENV !== "production") {
    console.warn(`[errors] unmapped error code: ${JSON.stringify(raw)}, add it to CODE_KEYS`);
  }
  return t(FALLBACK, locale);
}

/** Exposed for the test that asserts every code maps to a real key. */
export const ERROR_CODE_KEYS = CODE_KEYS;
