import { createServiceClient } from "@/lib/supabase/service";

/**
 * Tell the database's watchdog that Supabase's API refused a fresh token as "issued at future"
 * (PGRST303). On 7 Dec 2026 PostgREST's clock stopped at 09:30 UTC and it refused every sign-in
 * after that until a restart by hand at 16:19; the watchdog's own probe uses the service key,
 * issued long ago, so it saw nothing. Reports in two different minutes make it restart the project
 * (20261207090000). Best effort: never throws, never holds a page more than two seconds.
 */
export async function reportApiTokenFault(code: string | undefined | null): Promise<boolean> {
  if (code !== "PGRST303") return false;
  try {
    const { error } = await createServiceClient()
      .rpc("report_api_token_fault", { p_code: code })
      .abortSignal(AbortSignal.timeout(2_000));
    return !error;
  } catch {
    return false;
  }
}
