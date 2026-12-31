import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { effectiveFarmRole, getProfile, homePathFor, type Profile } from "@/lib/auth";
import { usableBy } from "@/lib/checklists";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { isPlan, planAllows, profileRefuses } from "@/lib/entitlements";
import { mapsAvailable } from "@/lib/features";
import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { memberQr } from "@/lib/member-qr";
import { moduleOn } from "@/lib/modules";
import { captureError } from "@/lib/observability";
import { ReadFailed, soft } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { PublicShell } from "@/components/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { CheckIcon, KeyIcon, WarningIcon } from "@/components/ui/icons";
import { QrFrame, QrMessage } from "./qr-frame";
import { QrMember, type QrVehicle } from "./qr-member";
import { freshSent } from "./remembered-name";
import { sinceTime } from "@/lib/format";

// Public branded gate; vehicle content requires current farm membership. Always dynamic.
export const dynamic = "force-dynamic";

type ScannedVehicle = QrVehicle & {
  primary_attachment_id: string | null;
  profile: string | null;
  farms: { plan: string; settings: Record<string, unknown> | null } | null;
};

/**
 * Three outcomes, kept apart on purpose: a token we do not know is a different
 * message from a lookup that could not run, and a driver in a field deserves to
 * be told which, "ask the office for a new sticker" is wrong advice when the
 * database simply blinked.
 *
 * Each status is its OWN member rather than `"not_found" | "unavailable"` on one,
 * so TypeScript narrows to `found` after the two early returns.
 */
type VehicleLookup =
  | { status: "found"; vehicle: ScannedVehicle }
  | { status: "not_found" }
  | { status: "unavailable" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the confirmation screen says, per kind of capture. */
const SENT_COPY: Record<"fault" | "reading" | "fuel", { title: string; body: string }> = {
  fault: { title: "qr.sentFaultTitle", body: "qr.sentFaultBody" },
  reading: { title: "qr.sentReadingTitle", body: "qr.sentReadingBody" },
  fuel: { title: "qr.sentFuelTitle", body: "qr.sentFuelBody" },
};

const PRIMARY = buttonVariants({ variant: "primary", size: "lg", fullWidth: true });
const SECONDARY = buttonVariants({ variant: "secondary", size: "lg", fullWidth: true });

const QR_ERROR_KEYS: Record<string, string> = {
  invalid_reading: "qr.errorInvalidReading",
  reading_backwards: "qr.errorReadingBackwards",
  invalid_fuel: "qr.errorInvalidFuel",
  upgrade: "qr.errorUpgrade",
  rate_limited: "qr.errorRateLimited",
  not_found: "qr.notFoundBody",
  unavailable: "qr.errorUnavailable",
  "1": "qr.errorUnavailable",
};

async function getVehicle(token: string): Promise<VehicleLookup> {
  if (!UUID_PATTERN.test(token)) return { status: "not_found" };
  try {
    const svc = createServiceClient();
    const { data, error } = await svc
      .from("machines")
      .select("id, farm_id, name, type, reg_no, meter_type, current_reading, current_reading_date, primary_attachment_id, profile, farms!inner(plan, settings, status, deleted_at)")
      .eq("public_token", token)
      .is("deleted_at", null)
      .in("farms.status", ["trial", "active"])
      .is("farms.deleted_at", null)
      .maybeSingle();
    if (error) {
      // The driver is told it could not run (below); this is so that we hear of it too.
      captureError(new ReadFailed("public-qr:machine", error), { where: "public-qr:machine" });
      return { status: "unavailable" };
    }
    if (!data) return { status: "not_found" };
    // PostgREST types a to-one embed as an ARRAY even though it returns a single
    // object at runtime, so normalise rather than casting the shape away, a
    // double cast here would hide it if the relation ever really did return many.
    const row = data as Record<string, unknown> & { farms?: unknown };
    const farms = Array.isArray(row.farms) ? (row.farms[0] ?? null) : (row.farms ?? null);
    return {
      status: "found",
      vehicle: { ...(row as object), farms } as ScannedVehicle,
    };
  } catch (error) {
    // Told it could not run, like a failed read above; reported so that we hear of it too.
    captureError(error, { where: "public-qr:machine" });
    return { status: "unavailable" };
  }
}

/** The machine's own photo, signed through the same service client the page already
 *  uses, stickers get swapped between machines and codes get scanned from the wrong
 *  side of a shed, so showing what you scanned catches a wrong report in one second. */
async function getPhotoUrl(attachmentId: string | null): Promise<string | null> {
  if (!attachmentId) return null;
  try {
    const svc = createServiceClient();
    // The photo is a check, not the page: without it the machine's name still shows, so
    // a failure is reported and the placeholder stands in.
    const att = soft(
      await svc
        .from("attachments")
        .select("storage_path")
        .eq("id", attachmentId)
        .is("deleted_at", null)
        .maybeSingle(),
      "public-qr:photo-row",
    );
    const path = (att as { storage_path: string | null } | null)?.storage_path;
    if (!path) return null;
    const signed = soft(await svc.storage.from("machine-photos").createSignedUrl(path, 3600), "public-qr:photo-url");
    return signed?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/** Who is signed in. A failed read is reported and answers nobody; Next's own signals go on. */
async function signedIn(): Promise<Profile | null> {
  try {
    return await getProfile();
  } catch (error) {
    unstable_rethrow(error);
    captureError(error, { where: "public-qr:profile" });
    return null;
  }
}

type Drive = { id: string; machine_id: string; started_at: string };

/** What a member may do with it. Each part decides only whether a row shows; the form behind it checks again. */
async function whatMayBeDone(vehicle: ScannedVehicle, profile: Profile | null) {
  const db = await createClient();
  const settings = vehicle.farms?.settings ?? null;
  const plan = vehicle.farms?.plan;
  const driveOn = moduleOn(settings, "driver_activity") && !!profile;
  const [visibleRes, cost, role, mapOn, vehiclesRes, driveRes, listsRes] = await Promise.all([
    db.from("machines").select("id").eq("id", vehicle.id).maybeSingle(),
    canViewFarmCosts(db, vehicle.farm_id),
    profile ? effectiveFarmRole(vehicle.farm_id, profile) : null,
    profile ? mapsAvailable(vehicle.farm_id, profile) : false,
    driveOn ? db.rpc("driving_vehicles", { p_farm: vehicle.farm_id }) : null,
    driveOn
      ? db.from("driving_sessions").select("id, machine_id, started_at").eq("farm_id", vehicle.farm_id).eq("driver_id", profile.id)
          .is("ended_at", null).order("started_at", { ascending: false }).limit(1)
      : null,
    moduleOn(settings, "checklists")
      ? db.from("checklist_templates").select("farm_id, workshop_id, accepted_at, machine_type").is("deleted_at", null)
          .or(`machine_type.eq.${vehicle.type},machine_type.is.null`).limit(500)
      : null,
  ]);
  const open = !!soft(visibleRes, "public-qr:machine-visible");
  const vehicles = (vehiclesRes ? (soft(vehiclesRes, "public-qr:driving-vehicles") as { id: string; name: string }[] | null) : null) ?? [];
  const drive = driveRes ? (((soft(driveRes, "public-qr:drive") as Drive[] | null) ?? [])[0] ?? null) : null;
  const lists = ((listsRes ? (soft(listsRes, "public-qr:checklists") as { farm_id: string | null; workshop_id: string | null; accepted_at: string | null }[] | null) : null) ?? [])
    .filter((r) => r.farm_id == null || r.farm_id === vehicle.farm_id);
  return {
    role,
    mapOn,
    drive: drive ? { vehicle: vehicles.find((v) => v.id === drive.machine_id)?.name ?? "", since: drive.started_at } : null,
    can: {
      // The server refuses it too; support equipment keeps no fuel records whatever the plan (20261114090200).
      fuel: !!plan && isPlan(plan) && planAllows(plan, "fuel") && !profileRefuses(vehicle.profile, "fuel") && moduleOn(settings, "fuel"),
      cost,
      open,
      checklist: open && usableBy(lists, null).length > 0,
      drive: driveOn && !drive && vehicles.some((v) => v.id === vehicle.id),
    },
  };
}

/** Somebody the sticker does not belong to, or nobody. */
async function NotAMember({ token }: { token: string }) {
  const profile = await signedIn();
  if (!profile) {
    const locale = await deviceLocale();
    return (
      <PublicShell locale={locale}>
        <div className="flex flex-col gap-5 pt-10">
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink">{t("qr.visitorTitle", locale)}</h1>
          <p className="text-base leading-relaxed text-ink-muted">{t("qr.visitorBody", locale)}</p>
          <div className="flex flex-col gap-2.5">
            <Link className={PRIMARY} href={`/login?next=${encodeURIComponent(`/m/${token}`)}`}>{t("notFound.signIn", locale)}</Link>
            <Link className={SECONDARY} href="/">{t("qr.visitorWhat", locale)}</Link>
          </div>
          <p className="text-sm leading-relaxed text-ink-muted">{t("qr.visitorNoAccount", locale)}</p>
        </div>
      </PublicShell>
    );
  }
  const locale = profile.lang;
  // A contractor who works for this business, or Rapid Rise, reads the vehicle through their own access, so its
  // sticker opens its page. Until 29 Dec 2026 a contractor beside a client's vehicle was told to sign up.
  if (UUID_PATTERN.test(token)) {
    const db = await createClient();
    const theirs = soft(await db.from("machines").select("id").eq("public_token", token).is("deleted_at", null).maybeSingle(), "public-qr:own-access");
    if (theirs) redirect(`/machines/${(theirs as { id: string }).id}`);
  }
  return (
    <QrFrame locale={locale} centre>
      <QrMessage
        icon={<KeyIcon />}
        tone="warn"
        title={t("qr.outsiderTitle", locale)}
        body={t("qr.outsiderBody", locale).replace("{name}", profile.name)}
      >
        <Link className={PRIMARY} href={homePathFor(profile.role)}>{t("notFound.home", locale)}</Link>
        <Link className={SECONDARY} href="/account">{t("account.title", locale)}</Link>
      </QrMessage>
    </QrFrame>
  );
}

export default async function VehicleStickerPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ sent?: string; at?: string; error?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const member = await memberQr(token);
  if (!member) return <NotAMember token={token} />;

  const [lookup, profile] = await Promise.all([getVehicle(token), signedIn()]);
  // Their own language, not the phone's: a shared phone set to English greeted an Afrikaans driver in English.
  const locale = profile?.lang ?? (await deviceLocale());

  if (lookup.status !== "found") {
    const missing = lookup.status === "not_found";
    return (
      <QrFrame locale={locale} centre>
        <QrMessage
          icon={<WarningIcon />}
          tone="warn"
          title={t(missing ? "qr.notFoundTitle" : "qr.unavailableTitle", locale)}
          body={t(missing ? "qr.notFoundBody" : "qr.unavailableBody", locale)}
        >
          {/* A plain address, so that trying again loads the page again. */}
          {missing ? null : <a className={PRIMARY} href={`/m/${encodeURIComponent(token)}`}>{t("qr.tryAgain", locale)}</a>}
          <Link className={missing ? PRIMARY : SECONDARY} href="/home">{t("notFound.home", locale)}</Link>
        </QrMessage>
      </QrFrame>
    );
  }

  const vehicle = lookup.vehicle;
  const actionError = sp.error ? t(QR_ERROR_KEYS[sp.error] ?? "qr.errorUnavailable", locale) : null;
  // A capture that just went through gets a screen of its own, not a notice over the
  // same list: beside a vehicle, "was it sent?" is the only question. A stale or missing
  // stamp falls back to the list.
  const sent = actionError ? null : freshSent(sp.sent, sp.at);
  if (sent) {
    return (
      <QrFrame locale={locale} centre>
        <QrMessage live icon={<CheckIcon />} title={t(SENT_COPY[sent].title, locale)} body={t(SENT_COPY[sent].body, locale)} note={vehicle.name}>
          {/* A plain link to the bare URL: it drops ?sent, so nothing re-shows or resends. */}
          <Link href={`/m/${encodeURIComponent(token)}`} className={PRIMARY}>{t("qr.sentAnother", locale)}</Link>
          <Link href="/home" className={SECONDARY}>{t("nav.driverHome", locale)}</Link>
        </QrMessage>
      </QrFrame>
    );
  }

  const [photo, may] = await Promise.all([getPhotoUrl(vehicle.primary_attachment_id), whatMayBeDone(vehicle, profile)]);
  return (
    <QrFrame locale={locale}>
      <QrMember
        token={token}
        vehicle={vehicle}
        photo={photo}
        can={may.can}
        driving={may.drive ? {
          vehicle: may.drive.vehicle,
          since: sinceTime(may.drive.since, locale),
        } : null}
        driveHref={may.role === "operator" ? "/driver" : "/driver/activity"}
        mapOn={may.mapOn}
        person={profile ? { id: profile.id, name: profile.name } : null}
        locale={locale}
        error={actionError}
      />
    </QrFrame>
  );
}
