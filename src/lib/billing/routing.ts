import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaymentMode } from "./config";
import { PaystackBillingAdapter } from "./paystack";

// Only a service-role read of the immutable farm classification can choose a key.
// Never take this from a cookie, an invoice URL, Paystack metadata or a submitted flag.
export async function farmPaymentMode(db: SupabaseClient, farmId: string): Promise<PaymentMode | null> {
  const { data, error } = await db.rpc("paystack_farm_mode", { p_farm: farmId });
  if (error) throw new Error("Payment account classification unavailable");
  return data === "test" || data === "live" ? data : null;
}

export function configuredProvider(mode: PaymentMode) {
  const provider = new PaystackBillingAdapter({ mode });
  return provider.enabled ? provider : null;
}

export async function providerForFarm(db: SupabaseClient, farmId: string) {
  const mode = await farmPaymentMode(db, farmId);
  return mode ? configuredProvider(mode) : null;
}

// The same endpoint can receive both types of event. The signature identifies
// the key, then the handler independently checks the attempt's business.
export function signedProvider(body: string, signature: string | null) {
  for (const mode of ["live", "test"] as const) {
    const provider = configuredProvider(mode);
    if (provider?.verifyWebhookSignature(body, signature)) return provider;
  }
  return null;
}
