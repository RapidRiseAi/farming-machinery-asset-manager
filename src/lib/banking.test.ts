/** A bank statement as South African banks and Excel save it: read right, and the same file twice adds nothing. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyBankMapping, guessBankMapping, isBankFee, likelySupplier, parseStatement, payeeName, readHeaders } from "./banking";

const read = (text: string) => parseStatement(applyBankMapping(text, guessBankMapping(readHeaders(text))));

test("one signed amount column, saved by Excel in South Africa", () => {
  const s = read("Date;Description;Reference;Amount\r\n2026/11/30;EFT Swartland Vervoer;INV-0003;3 000,00\r\n2026/12/01;Fuel;;-1 250,55\r\n");
  assert.equal(s.headerError, null);
  assert.deepEqual(s.rows.map((r) => [r.row?.txn_date, r.row?.description, r.row?.reference, r.row?.amount_cents]), [
    ["2026-11-30", "EFT Swartland Vervoer", "INV-0003", 300000],
    ["2026-12-01", "Fuel", null, -125055],
  ]);
  assert.deepEqual([s.inCents, s.outCents, s.firstDate, s.lastDate], [300000, 125055, "2026-11-30", "2026-12-01"]);
});

test("money in and money out in columns of their own: the column says which way it went", () => {
  const s = read("Date,Description,Money in,Money out\n2026-12-01,Paid by client,500.00,\n2026-12-02,Card fee,,50.00\n2026-12-03,Card fee,,-50.00\n");
  assert.deepEqual(s.rows.map((r) => r.row?.amount_cents), [50000, -5000, -5000]);
});

test("the same charge twice on one day is two lines, and the same file again numbers them the same", () => {
  const text = "Date,Description,Amount\n2026-12-01,Card fee,-50.00\n2026-12-01,Card fee,-50.00\n";
  const numbers = () => read(text).rows.map((r) => r.row?.occurrence);
  assert.deepEqual(numbers(), [1, 2]);
  assert.deepEqual(numbers(), [1, 2]);
});

test("a line that cannot be read is named by the row the sheet itself shows, and only that line is left out", () => {
  const s = read("\nDate,Description,Amount\n2026-12-01,Opening balance,0.00\n\n31/02/2026,No such day,10.00\n2026-12-02,Good,10.00\n");
  assert.deepEqual(s.rows.map((r) => [r.line, r.valid, r.errors[0]]), [[3, false, "amount_zero"], [5, false, "date_invalid"], [6, true, undefined]]);
  assert.deepEqual([s.validCount, s.invalidCount], [1, 2]);
});

test("a sheet without dates or amounts says which is missing", () => {
  assert.equal(parseStatement("description,amount\nFuel,10\n").headerError, "missing_date");
  assert.equal(parseStatement("date,description\n2026-12-01,Fuel\n").headerError, "missing_amount");
  assert.equal(parseStatement("").headerError, "empty");
});

test("who a payment went to is the supplier whose first name the line holds, and the one it holds most of", () => {
  const known = [{ name: "Midas Moorreesburg" }, { name: "Landbou Weekblad" }, { name: "Landbou Onderdele Malmesbury" }, { name: "BP Malmesbury" }, { name: "Die Boer Winkel" }];
  const who = (description: string, reference: string | null = null) => likelySupplier({ description, reference }, known)?.name ?? null;
  assert.equal(who("LANDBOU ONDERDELE", "INV 88213"), "Landbou Onderdele Malmesbury");
  assert.equal(who("POS PURCHASE BP MALMESBURY 4512"), "BP Malmesbury");
  assert.equal(who("EFTMIDASMOORREES"), "Midas Moorreesburg");
  assert.equal(who("DEBIT ORDER", "BOER WINKEL"), "Die Boer Winkel");
  // The town alone says nobody, and two letters inside a word are not a name.
  assert.equal(who("ENGEN MOORREESBURG"), null);
  assert.equal(who("BPOST COURIERS"), null);
  assert.equal(who(""), null);
});

test("a name to start from, without the card number and the capitals", () => {
  assert.equal(payeeName("ENGEN MALMESBURY 4512*8891"), "Engen Malmesbury");
  assert.equal(payeeName("Swartland Verhuring"), "Swartland Verhuring");
  assert.equal(payeeName("883412"), "883412");
  assert.equal(payeeName(null), "");
});

test("the bank's own charges are told from a payment to somebody", () => {
  for (const text of ["BANK CHARGES", "Monthly fee", "SERVICE FEE", "BANKKOSTE", "Diensfooi", "CASH DEPOSIT FEE"]) assert.ok(isBankFee(text), text);
  for (const text of ["ENGEN MALMESBURY", "School fees Pieter", "COFFEE BEANS", null]) assert.ok(!isBankFee(text), String(text));
});
