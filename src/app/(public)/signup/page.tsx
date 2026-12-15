import { PublicShell } from "@/components/public-shell";
import { deviceLocale } from "@/lib/locale";
import SignupForm from "./signup-form";
import { signUp } from "./actions";

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; quote?: string } & Record<string, string | string[] | undefined>>;
}) {
  return (
    <PublicShell locale={await deviceLocale()} width="full">
      <SignupForm searchParams={searchParams} submit={signUp} />
    </PublicShell>
  );
}
