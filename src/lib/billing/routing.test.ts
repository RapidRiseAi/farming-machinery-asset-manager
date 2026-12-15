import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PaystackBillingAdapter } from "./paystack";
import { providerForFarm, signedProvider } from "./routing";

const primary = "sk_" + "live_unit_fixture";
const sandbox = "sk_test_unit_fixture";
const db = (data: unknown, error: unknown = null) => ({
  rpc: async () => ({ data, error }),
}) as unknown as SupabaseClient;

test("payment routing uses only verified businesses and never borrows the wrong key", async () => {
  process.env.BILLING_PROVIDER = "paystack";
  process.env.PAYSTACK_SECRET_KEY = primary;
  process.env.PAYSTACK_TEST_SECRET_KEY = sandbox;
  const sign = (key: string) => createHmac("sha512",key).update("body").digest("hex");
  assert.equal(signedProvider("body",sign(primary))?.mode,"live");
  assert.equal(signedProvider("body",sign(sandbox))?.mode,"test");
  assert.equal(signedProvider("body",sign("other")),null);
  for (const mode of ["live","test"] as const) {
    const provider = await providerForFarm(db(mode),"business");
    assert.equal(provider?.mode,mode);
    assert.ok(provider?.verifyWebhookSignature("body",sign(mode === "test" ? sandbox : primary)));
  }
  for (const mode of [null,"demo",false]) assert.equal(await providerForFarm(db(mode),"business"),null);
  await assert.rejects(providerForFarm(db("test",{}),"business"));
  delete process.env.PAYSTACK_TEST_SECRET_KEY;
  assert.equal(await providerForFarm(db("test"),"business"),null);
  process.env.PAYSTACK_SECRET_KEY = sandbox;
  assert.equal(await providerForFarm(db("live"),"business"),null);
  assert.equal((await providerForFarm(db("test"),"business"))?.mode,"test");
  process.env.PAYSTACK_TEST_SECRET_KEY = primary;
  assert.equal(await providerForFarm(db("test"),"business"),null);
});

test("Paystack verification refuses a missing or different transaction environment", async () => {
  process.env.BILLING_PROVIDER = "paystack";
  process.env.PAYSTACK_SECRET_KEY = primary;
  process.env.PAYSTACK_TEST_SECRET_KEY = sandbox;
  for (const mode of ["live","test"] as const) {
    for (const domain of ["live","test",undefined]) {
      const adapter = new PaystackBillingAdapter({ mode, fetchImpl: async (_url, init) => {
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer " + (mode === "test" ? sandbox : primary));
        return Response.json({ status: true, data: { status: "success", domain } });
      } });
      assert.equal((await adapter.verifyTransaction("unit")).ok, domain === mode);
    }
  }
});
