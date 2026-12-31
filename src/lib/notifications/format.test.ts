/**
 * What a notification actually SAYS, in both languages.
 *
 * `t()` returns the key it was given when there is no string for it, and a notification is
 * the one surface where that failure is invisible in development: the row is queued by SQL
 * at 03:00 and rendered on somebody else's phone. `pnpm i18n:keys` catches a missing static
 * key; it cannot catch a missing MEMBER of a group whose key is built at runtime from an
 * enum, `credentialType.${p.credential}` is composed from a database value, and a group
 * that is short one value renders `credentialType.medical` to a farmer.
 *
 * That has happened in this codebase: four billing status groups never existed and both
 * screens showed raw Postgres enums from day one. So every enum-keyed group used by this
 * formatter is walked here, value by value, in English and in Afrikaans.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { t } from "@/lib/i18n";
import { shortDate } from "@/lib/format";
import { formatNotification, notificationTitle, notificationUrl } from "./format";

const LANGS = ["en", "af"] as const;

/** `public.driver_credential_type`, the migration's enum, written out. */
const CREDENTIAL_TYPES = [
  "drivers_licence",
  "prdp",
  "competency",
  "medical",
  "induction",
  "other",
] as const;

/** `public.licence_type`, the vehicle's documents, not the driver's. */
const LICENCE_TYPES = [
  "vehicle_licence",
  "roadworthy",
  "permit",
  "crossborder",
  "insurance",
  "other",
] as const;

test("every credential kind has a name in both languages", () => {
  for (const lang of LANGS) {
    for (const kind of CREDENTIAL_TYPES) {
      const key = `credentialType.${kind}`;
      const label = t(key, lang);
      assert.notEqual(label, key, `${key} renders its own key in ${lang}`);
      assert.ok(label.trim().length > 0, `${key} is blank in ${lang}`);
    }
  }
});

test("every vehicle licence kind still has a name in both languages", () => {
  for (const lang of LANGS) {
    for (const kind of LICENCE_TYPES) {
      const key = `licenceType.${kind}`;
      assert.notEqual(t(key, lang), key, `${key} renders its own key in ${lang}`);
    }
  }
});

test("a driver credential reminder names the person and the document, in both languages", () => {
  for (const lang of LANGS) {
    const text = formatNotification(
      "driver_credential_expired",
      { person: "Sipho Ndlovu", credential: "prdp", expiry_date: "2026-08-21" },
      lang,
    );
    assert.ok(text.includes("Sipho Ndlovu"), `the person is missing in ${lang}: ${text}`);
    // As a person reads it ("21 Aug 2026"), never the ISO string the engine stored.
    assert.ok(text.includes(shortDate("2026-08-21", lang)), `the date is missing in ${lang}: ${text}`);
    assert.ok(!text.includes("2026-08-21"), `the raw ISO date leaked in ${lang}: ${text}`);
    assert.ok(text.includes(t("credentialType.prdp", lang)), `the document kind is missing in ${lang}`);
    // The placeholders were all filled. A stray "{person}" on a farmer's phone is the
    // failure mode this whole file exists for.
    assert.ok(!/\{[a-z_]+\}/.test(text), `an unfilled placeholder survived in ${lang}: ${text}`);
  }
});

test("the reminder carries no licence number, because the payload never has one", () => {
  // The engine builds its payload without `number` on purpose, this text is delivered by
  // push and by email and read on a phone somebody else may be holding. If a future change
  // starts putting one in the payload, the formatter must still not print it.
  const text = formatNotification(
    "driver_credential_expiring",
    { person: "Sipho Ndlovu", credential: "drivers_licence", expiry_date: "2026-10-01", number: "L-12345" },
    "en",
  );
  assert.ok(!text.includes("L-12345"), `a licence number reached the inbox: ${text}`);
});

test("the push title says driver documents, and the click goes to the personnel page", () => {
  for (const lang of LANGS) {
    const title = notificationTitle("driver_credential_expired", lang);
    // The family chain falls through to the template name itself when nothing matches,
    // so a missing branch shows "pushTitle.driver_credential_expired" as the push title.
    assert.ok(!title.startsWith("pushTitle."), `the title fell through in ${lang}: ${title}`);
    assert.notEqual(title, notificationTitle("licence_expired", lang),
      "a driver's documents were titled as a vehicle licence renewal");
  }
  // No machine in the payload, so without its own branch this would land on the alert
  // centre and leave the farm to find the page themselves.
  assert.equal(
    notificationUrl("driver_credential_expired", { credential_id: "x", person: "Sipho" }),
    "/team/licences",
  );
});

test("a warranty chase names the dealer, the reference and how long it has waited", () => {
  for (const lang of LANGS) {
    const text = formatNotification(
      "warranty_claim_outstanding",
      { machine_name: "Rooi Massey", supplier: "Barloworld", reference: "W-8812", days: 60 },
      lang,
    );
    for (const bit of ["Rooi Massey", "Barloworld", "W-8812", "60"]) {
      assert.ok(text.includes(bit), `${bit} is missing in ${lang}: ${text}`);
    }
    assert.ok(!/\{[a-z_]+\}/.test(text), `an unfilled placeholder survived in ${lang}: ${text}`);
  }
  // Its own push-title family, not the insurance one: a dealer and an insurer are
  // different conversations, and the title is the only thing a locked phone shows.
  assert.notEqual(
    notificationTitle("warranty_claim_outstanding", "en"),
    notificationTitle("claim_outstanding", "en"),
  );
  assert.ok(!notificationTitle("warranty_claim_outstanding", "af").startsWith("pushTitle."));
  // Straight to the repair, where the claim can actually be updated.
  assert.equal(
    notificationUrl("warranty_claim_outstanding", { job_card_id: "jc-1", claim_id: "c-1" }),
    "/jobcards/jc-1",
  );
  // And to the list when an older row has no job card on it.
  assert.equal(notificationUrl("warranty_claim_outstanding", { claim_id: "c-1" }), "/jobcards");
});

test("the renewal notice says 'plus AI and voice use' only while that use is invoiced", () => {
  for (const locale of LANGS) {
    const plain = formatNotification("billing_renewal_due", { due_on: "2026-11-01", amount_cents: 58400 }, locale);
    assert.ok(plain.includes(shortDate("2026-11-01", locale)), plain);
    assert.ok(!/\{|AI/.test(plain), `${locale}: ${plain}`);

    const withAi = formatNotification(
      "billing_renewal_due",
      { due_on: "2026-11-01", amount_cents: 58400, ai_billed: true, ai_cents: 4735 },
      locale,
    );
    assert.ok(withAi.includes("AI"), `${locale}: ${withAi}`);
    assert.ok(/47[,.]35/.test(withAi), `${locale}: the AI use so far is in the sentence: ${withAi}`);
    assert.ok(/584[,.]00/.test(withAi), `${locale}: the plan amount is still there: ${withAi}`);
    assert.ok(!withAi.includes("{"), `${locale}: no placeholder left: ${withAi}`);
  }
});

test("the renewal notice says whether the card is charged or somebody has to pay, and on which day", () => {
  const bill = { due_on: "2027-01-21", pay_on: "2027-01-28", amount_cents: 148500, ai_billed: false, ai_cents: 0 };
  assert.match(formatNotification("billing_renewal_due", { ...bill, by_card: true }, "en"), /renews on 21 Jan 2027\. The bill is R1\s485,00\. It comes off your card by itself on 28 Jan 2027\.$/);
  assert.match(formatNotification("billing_renewal_due", { ...bill, by_card: false }, "en"), /The bill is R1\s485,00\. Please pay it on the billing page by 28 Jan 2027\.$/);
  // Only the AI use is left to pay.
  assert.match(formatNotification("billing_renewal_due", { ...bill, amount_cents: 0, ai_billed: true, ai_cents: 1200, by_card: true }, "en"), /The bill is your AI and voice use \(R12,00 so far\)\. It comes off/);
  // A notice from before the change promises nothing about a card.
  assert.ok(!/card|kaart/.test(formatNotification("billing_renewal_due", { due_on: "2027-01-21", amount_cents: 148500 }, "af")));
  for (const locale of LANGS) assert.ok(!formatNotification("billing_renewal_due", { ...bill, by_card: true }, locale).includes("{"), locale);
});

test("a contractor's new-work notice names the customer, the work and the vehicle, and opens the request", () => {
  for (const kind of ["repair", "quote", "inspection", "parts", "other"]) {
    for (const lang of LANGS) {
      const payload = { work_request_id: "wr-1", customer: "Karoo Haulage", machine_name: "Truck 7", kind, priority: "normal" };
      const text = formatNotification("work_request_new_partner", payload, lang);
      assert.ok(text.includes("Karoo Haulage") && text.includes("Truck 7"), `customer or vehicle missing in ${lang}: ${text}`);
      assert.ok(text.includes(t(`workKind.${kind}`, lang).toLowerCase()), `the kind of work is missing in ${lang}: ${text}`);
      assert.ok(!/\{[a-z_]+\}/.test(text) && !text.includes("workKind."), `unfilled in ${lang}: ${text}`);
      const urgent = formatNotification("work_request_new_partner", { ...payload, priority: "urgent" }, lang);
      assert.notEqual(urgent, text, `urgent work reads the same as normal work in ${lang}`);
      assert.ok(!notificationTitle("work_request_new_partner", lang).startsWith("pushTitle."), `the push title fell through in ${lang}`);
    }
  }
  assert.equal(notificationUrl("work_request_new_partner", { work_request_id: "wr-1" }), "/work/wr-1");
});

test("a contractor's access notices name the customer and the end, and open the contractor home", () => {
  for (const lang of LANGS) {
    const ending = formatNotification("access_ending_partner", { customer: "Karoo Haulage", ends_at: "2026-12-09T14:30:00Z" }, lang);
    assert.ok(ending.includes("Karoo Haulage") && ending.includes(shortDate("2026-12-09T14:30:00Z", lang)), `ending in ${lang}: ${ending}`);
    assert.ok(ending.includes("16:30"), `the end is not in South African time in ${lang}: ${ending}`);
    const ranOut = formatNotification("access_ended_partner", { customer: "Karoo Haulage", ran_out: true }, lang);
    const ended = formatNotification("access_ended_partner", { customer: "Karoo Haulage", ran_out: false }, lang);
    for (const text of [ending, ranOut, ended]) {
      assert.ok(text.includes("Karoo Haulage") && !/\{[a-z_]+\}/.test(text), `unfilled in ${lang}: ${text}`);
    }
    assert.notEqual(ranOut, ended, `running out reads the same as being ended in ${lang}`);
    for (const template of ["access_ending_partner", "access_ended_partner"]) {
      assert.ok(!notificationTitle(template, lang).startsWith("pushTitle."), `the push title fell through in ${lang}`);
    }
  }
  assert.equal(notificationUrl("access_ended_partner", { farm_id: "f-1" }), "/contractor");
});

test("a business is told who used its access link and until when, and it opens the partners page", () => {
  for (const lang of LANGS) {
    const until = formatNotification("contractor_connected", { contractor: "Karoo Diesel", access_until: "2026-12-15T08:00:00Z" }, lang);
    const open = formatNotification("contractor_connected", { contractor: "Karoo Diesel", access_until: null, approved_partner: true }, lang);
    assert.ok(until.includes("Karoo Diesel") && until.includes(shortDate("2026-12-15T08:00:00Z", lang)) && until.includes("10:00"), `until in ${lang}: ${until}`);
    assert.ok(open.includes("Karoo Diesel") && !open.includes("-") , `no end in ${lang}: ${open}`);
    for (const text of [until, open]) assert.ok(!/\{[a-z_]+\}/.test(text), `unfilled in ${lang}: ${text}`);
    assert.ok(!notificationTitle("contractor_connected", lang).startsWith("pushTitle."), `the push title fell through in ${lang}`);
  }
  assert.equal(notificationUrl("contractor_connected", { workshop_id: "w-1" }), "/partners");
});

test("a business is told which contractor asks for more time and when access ends, and it opens the partners page", () => {
  for (const lang of LANGS) {
    const text = formatNotification("contractor_more_time", { contractor: "Karoo Diesel", access_until: "2026-12-15T08:00:00Z" }, lang);
    assert.ok(text.includes("Karoo Diesel") && text.includes(shortDate("2026-12-15T08:00:00Z", lang)) && text.includes("10:00"), `ask in ${lang}: ${text}`);
    assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
    assert.equal(notificationTitle("contractor_more_time", lang), notificationTitle("contractor_connected", lang));
  }
  assert.equal(notificationUrl("contractor_more_time", { workshop_id: "w-1" }), "/partners");
});

test("a fuel fill where the meter barely moved says so, instead of a percentage in the hundred thousands", () => {
  for (const lang of LANGS) {
    const odd = formatNotification("fuel_anomaly", { machine_name: "D-Max", unit: "km", litres: 95, consumption: 95, baseline: 0.0704, delta_pct: 134757 }, lang);
    const hours = formatNotification("fuel_anomaly", { machine_name: "MF 5711", unit: "hours", litres: 310, consumption: 310, baseline: 5.79, delta_pct: 5259 }, lang);
    const usual = formatNotification("fuel_anomaly", { machine_name: "MF 5711", unit: "hours", litres: 130, consumption: 9.5, baseline: 5.8, delta_pct: 64 }, lang);
    assert.ok(odd.includes("95") && odd.includes("1 km") && !odd.includes("134"), `barely moved in ${lang}: ${odd}`);
    assert.ok(hours.includes("310") && hours.includes(t("notifications.fuelMovedHours", lang).replace("{n}", "1")), `hours in ${lang}: ${hours}`);
    assert.ok(usual.includes("64%"), `an ordinary anomaly keeps its percentage in ${lang}: ${usual}`);
    for (const text of [odd, hours, usual]) assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
  }
});

test("partner notices from 9 Dec 2026 read in both languages and open the right page", () => {
  for (const lang of LANGS) {
    const asked = formatNotification("contractor_asked", { contractor: "Agri Trek" }, lang);
    const paid = formatNotification("payment_recorded_partner", { number: "INV-0007", by: "Jan", amount: 125000, document_id: "d-1" }, lang);
    const done = formatNotification("job_completed", { machine_name: "JD 6155M", total_cents: 0 }, lang);
    const costed = formatNotification("job_completed", { machine_name: "JD 6155M", total_cents: 125000 }, lang);
    assert.ok(asked.includes("Agri Trek"), `asked in ${lang}: ${asked}`);
    assert.ok(paid.includes("INV-0007") && paid.includes("Jan") && paid.includes("1"), `paid in ${lang}: ${paid}`);
    assert.ok(done.includes("JD 6155M") && !done.includes("R0"), `a job with no costs on the card says no R0 in ${lang}: ${done}`);
    assert.ok(costed.includes("R1"), `a costed job keeps its total in ${lang}: ${costed}`);
    for (const text of [asked, paid, done, costed]) assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
    assert.equal(notificationTitle("contractor_asked", lang), notificationTitle("contractor_connected", lang));
  }
  assert.equal(notificationUrl("contractor_asked", { workshop_id: "w-1" }), "/partners");
  assert.equal(notificationUrl("payment_recorded_partner", { document_id: "d-1" }), "/documents/d-1");
});

test("a client saying they paid is worded as their word, not as money received", () => {
  for (const lang of LANGS) {
    const said = formatNotification("client_message_partner", { client: "Swartland Vervoer", kind: "payment", client_id: "c-1" }, lang);
    const asked = formatNotification("client_message_partner", { client: "Swartland Vervoer", kind: "question", client_id: "c-1" }, lang);
    assert.ok(said.includes("Swartland Vervoer") && said !== asked, `payment in ${lang}: ${said}`);
    assert.ok(!/sent you a payment|vir jou 'n betaling/i.test(said), `a claim must not read as a payment sent in ${lang}: ${said}`);
    for (const text of [said, asked]) assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
  }
});

test("a recurring draft is announced as a draft, not by its placeholder", () => {
  for (const lang of LANGS) {
    const draft = formatNotification("recurring_raised", { schedule: "Retainer", number: "DRAFT-ca500000-0000-4000-8000-000000000001" }, lang);
    const sent = formatNotification("recurring_raised", { schedule: "Retainer", number: "INV-0004" }, lang);
    assert.ok(draft.includes("Retainer") && !draft.includes("DRAFT-"), `draft in ${lang}: ${draft}`);
    assert.ok(sent.includes("INV-0004"), `sent in ${lang}: ${sent}`);
    for (const text of [draft, sent]) assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
  }
});

test("an answer to someone's idea, and a new idea for Rapid Rise, read whole in both languages", () => {
  for (const lang of LANGS) {
    for (const status of ["received", "looking", "planned", "built", "not_now"]) {
      const bare = formatNotification("idea_update", { title: "Faster fuel page", status }, lang);
      const said = formatNotification("idea_update", { title: "Faster fuel page", status, reply: "Next week." }, lang);
      assert.ok(bare.includes("Faster fuel page") && !bare.includes("ideas.status"), `${status} in ${lang}: ${bare}`);
      assert.ok(said.includes("Next week."), `reply in ${lang}: ${said}`);
      for (const text of [bare, said]) assert.ok(!/{[a-z_]+}/.test(text), `unfilled in ${lang}: ${text}`);
    }
    for (const kind of ["problem", "improvement", "feature"]) {
      const text = formatNotification("idea_new", { title: "Faster fuel page", kind }, lang);
      assert.ok(text.includes("Faster fuel page") && !text.includes("ideas.kindShort"), `${kind} in ${lang}: ${text}`);
    }
  }
});

test("an announcement reads as its title and message, and opens only a page on this site", () => {
  for (const lang of LANGS) {
    assert.equal(formatNotification("announcement", { title: "Monthly reports", body: "They are here." }, lang), "Monthly reports: They are here.");
    assert.equal(formatNotification("announcement", { title: "Monthly reports", body: "" }, lang), "Monthly reports");
  }
  assert.equal(notificationUrl("announcement", { link: "/reports" }), "/reports");
  assert.equal(notificationUrl("announcement", { link: "https://evil.example" }), "/whats-new");
  // "//host" starts with a slash but is another site to a browser.
  assert.equal(notificationUrl("announcement", { link: "//evil.example" }), "/whats-new");
  assert.equal(notificationUrl("announcement", { link: "//evilexample" }), "/whats-new");
  assert.equal(notificationUrl("announcement", { link: "/" }), "/");
  assert.equal(notificationUrl("announcement", {}), "/whats-new");
});

test("a fault alert opens that fault's own page (16 Dec 2026), the list without an id", () => {
  const id = "7a0a6baf-56bf-479a-8fa3-c96b1ae8e056";
  assert.equal(notificationUrl("fault_reported", { fault_id: id, machine_id: "m" }), `/faults/${id}`);
  assert.equal(notificationUrl("fault_reported", { machine_id: "m" }), "/faults");
  assert.equal(notificationUrl("fault_reported", { fault_id: "../admin" }), "/faults");
});
