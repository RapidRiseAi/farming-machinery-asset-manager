import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, reviseCall, startCall, updateCount } from "./call";
import { calculateQuote, parseQuote } from "./model";
import {
  bookOverrides,
  fullPrices,
  priceFile,
  importPriceFile,
  priceNewQuote,
  readPrices,
  setLinePrice,
} from "./prices";
import { lineDetail, totals } from "./presentation";

test("catalogue prices apply on new work and do not retroactively change saved quotes", () => {
  const prices = readPrices(
    '{"document_file":{"minutes":6,"pricing":{"mode":"hour","cents":40000}}}',
  );
  const before = startCall("small", "en");
  const after = priceNewQuote(before, prices);
  assert.equal(calculateQuote(before).standard.grossCents, 28333);
  assert.equal(calculateQuote(after).standard.grossCents, 33000);
  const entered = setLinePrice(after, "call-document_file", {
    minutes: 6,
    pricing: { mode: "unit", cents: 3550 },
  });
  const reopened = parseQuote(JSON.parse(JSON.stringify(entered)));
  const result = calculateQuote(reopened);
  assert.equal(result.standard.grossCents, 32100);
  const docs = result.lines.find((l) => l.service === "document_file")!;
  assert.equal(docs.cents, 7100);
  assert.match(lineDetail(docs, reopened, "en"), /R35,50/);
  assert.doesNotMatch(totals(reopened, result, "en")[0][0], /R500/);
  assert.equal(prices.document_file.pricing?.cents, 40000);
  const revised = reviseCall(
    reopened,
    updateCount(reopened, "documents", 3),
    "en",
    prices,
  );
  assert.equal(calculateQuote(revised).standard.grossCents, 35650);
});
test("fixed line totals stay within the cap as quantities fall and do not discount travel", () => {
  let q = startCall("small", "en");
  q.monthlyKm = 40;
  q = setLinePrice(q, "call-document_file", {
    minutes: 6,
    pricing: { mode: "total", cents: 6000 },
  });
  assert.equal(calculateQuote(q).standard.grossCents, 51000);
  q.workload.documents = 1;
  const r = calculateQuote(q);
  assert.equal(
    r.lines.find((l) => l.service === "document_file")?.limited,
    true,
  );
  assert.equal(r.standard.grossCents, 50000);
  q.workload.documents = 0;
  assert.equal(calculateQuote(q).standard.grossCents, 45000);
});
test("catalogue edits cover manual calls, visits and newly selected services", () => {
  const prices = readPrices(
    '{"site_visit":{"minutes":35},"foreman":{"minutes":12,"pricing":{"mode":"hour","cents":25000}}}',
  );
  const q = priceNewQuote(startCall("small", "en"), prices);
  assert.equal(q.call?.visit, 35);
  const call = reviseCall(q, answer(q, "drivers", 1), "en", prices);
  const row = calculateQuote(call).lines.find((l) => l.service === "foreman");
  assert.equal(row?.minutes, 12);
  // This row gets the remaining cent when the monthly total is allocated.
  assert.equal(row?.cents, 21667);
});
test("zero and one-off pricing, invalid rates and fixed defaults", () => {
  let q = startCall("small", "en");
  q = reviseCall(q, answer(q, "setup", 1), "en");
  q = setLinePrice(q, "call-import_prepare", {
    minutes: 45,
    pricing: { mode: "total", cents: 25000 },
  });
  assert.equal(calculateQuote(q).oneOff.grossCents, 25000);
  q = setLinePrice(q, "call-import_prepare", {
    minutes: 45,
    pricing: { mode: "hour", cents: 0 },
  });
  assert.equal(calculateQuote(q).oneOff.grossCents, 0);
  for (const cents of [-1, 50001, 220.25])
    assert.throws(() =>
      calculateQuote(
        setLinePrice(q, "call-import_prepare", {
          minutes: 45,
          pricing: { mode: "hour", cents },
        }),
      ),
    );
  assert.throws(() =>
    readPrices(
      '{"records":{"minutes":3,"pricing":{"mode":"total","cents":200}}}',
    ),
  );
});

test("complete price files round trip and reject invalid rates and unknown services", () => {
  const custom = {
    document_file: {
      minutes: 2,
      pricing: { mode: "hour" as const, cents: 36000 },
    },
  };
  assert.deepEqual(importPriceFile(priceFile(custom)), custom);
  const all = fullPrices({});
  assert.equal(Object.keys(all).length, 97);
  assert.equal(all.driver_call.minutes, 3);
  assert.equal(all.foreman.minutes, 5);
  assert.throws(() => bookOverrides({ ...all, extra: { minutes: 2 } }));
  assert.throws(() => bookOverrides({ ...all, site_visit: { minutes: 1441 } }));
  assert.throws(() =>
    bookOverrides({
      ...all,
      document_file: { minutes: 1, pricing: { mode: "unit", cents: 834 } },
    }),
  );
  assert.throws(() =>
    importPriceFile(JSON.stringify(startCall("small", "en"))),
  );
});
test("monthly report choices only bill hands-on time", () => {
  const q = startCall("blank", "en");
  for (const [choice, minutes] of [
    [0, 0],
    [1, 7],
    [2, 8],
    [3, 34],
    [4, 1],
  ]) {
    const result = calculateQuote(
      reviseCall(q, answer(q, "report", choice), "en"),
    );
    assert.equal(result.monthlyMinutes, minutes);
  }
});
