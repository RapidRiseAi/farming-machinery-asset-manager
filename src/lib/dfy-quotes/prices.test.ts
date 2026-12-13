import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, reviseCall, startCall, updateCount } from "./call";
import { calculateQuote, parseQuote } from "./model";
import { priceNewQuote, readPrices, setLinePrice } from "./prices";
import { lineDetail, totals } from "./presentation";

test("catalogue prices apply on new work and do not retroactively change saved quotes", () => {
  const prices = readPrices(
    '{"document_file":{"minutes":6,"pricing":{"mode":"hour","cents":40000}}}',
  );
  const before = startCall("small", "en");
  const after = priceNewQuote(before, prices);
  assert.equal(calculateQuote(before).standard.grossCents, 32500);
  assert.equal(calculateQuote(after).standard.grossCents, 35500);
  const entered = setLinePrice(after, "call-document_file", {
    minutes: 6,
    pricing: { mode: "unit", cents: 3550 },
  });
  const reopened = parseQuote(JSON.parse(JSON.stringify(entered)));
  const result = calculateQuote(reopened);
  assert.equal(result.standard.grossCents, 34600);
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
  assert.equal(calculateQuote(revised).standard.grossCents, 38150);
});
test("fixed line totals stay within the cap as quantities fall and do not discount travel", () => {
  let q = startCall("small", "en");
  q.monthlyKm = 40;
  q = setLinePrice(q, "call-document_file", {
    minutes: 6,
    pricing: { mode: "total", cents: 6000 },
  });
  assert.equal(calculateQuote(q).standard.grossCents, 53500);
  q.workload.documents = 1;
  const r = calculateQuote(q);
  assert.equal(
    r.lines.find((l) => l.service === "document_file")?.limited,
    true,
  );
  assert.equal(r.standard.grossCents, 52500);
  q.workload.documents = 0;
  assert.equal(calculateQuote(q).standard.grossCents, 47500);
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
