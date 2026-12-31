import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import {
  currentAssurance,
  currentPlan,
  accessibleFarms,
  currentFarmId,
  effectiveFarmRole,
  getFarmPlan,
  supportFarm,
  checkWorkshopEntitlement,
} from "@/lib/auth";
import { planAllows } from "@/lib/entitlements";
import { mapsAvailable, featureOn } from "@/lib/features";
import { hiddenMenuHrefs } from "@/lib/modules";
import { farmBillingGate } from "@/lib/billing/service";
import { createClient } from "@/lib/supabase/server";
import { mfaGate } from "@/lib/mfa";
import { safePath } from "@/lib/safe-path";
import { countInboxUnread } from "@/lib/inbox";
import { countInboxDecisions } from "@/lib/inbox-decisions";
import { t } from "@/lib/i18n";
import { roleLabel } from "@/lib/format";
import { signOut } from "./actions";
import { AssistantSafeSignOutForm } from "@/components/assistant/sign-out-form";
// Direct module imports keep every (app) route's client bundle to just the nav
// interactivity, the barrel would pull the kit's full client chunk (see
// src/components/ui/README.md).
import { NavLink, NavGroups, MoreMenu, type NavItemData } from "@/components/ui/nav";
import {
  BellIcon,
  SignOutIcon,
  FaultsIcon,
  ChevronUpIcon,
  SettingsIcon,
  GlobeIcon,
  ContrastIcon,
  TextSizeIcon,
  UserIcon,
} from "@/components/ui/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { BrandMark, Wordmark } from "@/components/ui/brand-mark";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass, MENU_CONTROL_ROW } from "@/components/ui/menu-item";
// Direct, not the barrel: see the note above. The palette is the only new
// client code this shell pulls, and it is one list plus two arrow keys.
import { CommandPalette, SearchButton, type CommandAction } from "@/components/ui/command-palette";
import { WarmRoutes } from "@/components/offline/warm-routes";
import { OfflineSnapshot } from "@/components/offline/offline-snapshot";
import { OfflineForms } from "@/components/offline/offline-forms";
import { WaitingHere } from "@/components/offline/waiting-here";
import { ConflictHere } from "@/components/offline/conflict-here";
import { OfflineChoices } from "@/components/offline/offline-choices";
import { ChatDelivered } from "@/components/chat/chat-delivered";
import { NativePushTaps, NativeSession } from "@/components/native/native-shell";
import { PushPrompt } from "@/components/push/push-prompt";
import { PermissionsIntro } from "@/components/native/permissions-intro";
import { nativePushConfigured } from "@/lib/push/fcm";
import { SupportBanner } from "@/components/support-banner";
import { TemporaryLoginBanner } from "@/components/partners/temporary-login-banner";
import { isApprovedPartner } from "@/lib/partner-standing";
import { SiteSwitcher, SiteSwitcherChip } from "@/components/ui/site-switcher";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { TextSizeControl } from "@/components/preferences/text-size-control";
import { SyncStatus } from "@/components/offline/sync-status";
import { Tour } from "@/components/tour";
import { tourFor } from "@/lib/tour";
import { farmPermissionState } from "@/lib/permissions";
import { assistantNavigationVisible } from "@/lib/assistant/navigation";
import {
  START_COOKIE,
  TABS_COOKIE,
  destinationsFor,
  maxTabsFor,
  parseTabs,
  pinnableDestinations,
  resolveStartPath,
  standardHomeFor,
} from "@/lib/preferences";
import { SubmitButton } from "@/components/ui/submit-button";
import { AppVersion } from "@/components/app-version";
import { CheckoutNotice } from "@/components/billing/checkout-notice";
import { PageTransition } from "@/components/ui/page-transition";
import { UiWordsProvider } from "@/components/ui/ui-words";
import { cn } from "@/components/ui/cn";

/**
 * Two-letter initials from a display name, for the avatar chip. A bracketed part is
 * not a name ("Johan (Werkswinkel)" rendered "J("), and neither is punctuation, so
 * both are dropped before taking letters.
 */
function initials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile, plan } = await currentPlan();

  // Two-step sign-in (B9): someone who has set up a code gives it once per session, and
  // Rapid Rise staff, whose account reaches every farm, set one up before anything else.
  // Both pages sit outside this layout, so this cannot loop.
  const twoStep = mfaGate(profile.role, await currentAssurance());
  if (twoStep) {
    const here = safePath((await headers()).get("x-fw-path") ?? "", "/home");
    redirect(`/mfa/${twoStep === "verify" ? "verify" : "setup"}?next=${encodeURIComponent(here)}`);
  }

  // A farm that signed up and has not paid gets no app at all, just the screen that takes
  // the payment. This is the only place the check lives, because this layout wraps every
  // authenticated farm screen and nothing else: /login, the public QR page, the API routes
  // and /activate itself all sit outside it, so /activate cannot bounce to itself.
  //
  // `farmBillingGate` answers "pending" ONLY when a subscription row exists and has not
  // been paid. No subscription row at all is "ok", that is Weltevrede and every farm
  // onboarded before billing existed, and the inverse reading would lock out the whole
  // customer base. It is role-independent by construction too: an operator cannot read the
  // subscription row itself, so a layout that queried the table directly would fail OPEN
  // for exactly the people who never look at billing.
  //
  // 'closed' is the other end of the same story (20260911180000): a farm that cancelled,
  // or that walked the whole dunning ladder and then sat past the lapsed window, or that
  // Rapid Rise suspended. Until that migration the gate had no such state and NOTHING ever
  // took access away, a farm that stopped paying kept the product on the downgrade plan
  // for ever, and a farm that cancelled kept all of it.
  //
  // 'suspended' (20261029090100): an invoice more than seven days overdue. Only the farm's
  // own pay-and-download page. The farm being LOOKED AT is checked as well as the home
  // farm: a member who switches to another site must not use it while it is suspended.
  //
  // The farm checked is the one being USED (the site switcher's choice, the home farm by
  // default): a member whose home farm is paused can still work on another farm that is
  // paid up, and one looking at a paused farm cannot use it. The stopped page is told which
  // farm (?farm=) when it is not the home one, and offers the way back to the others.
  if (profile.role !== "rr_admin" && profile.role !== "workshop") {
    const viewing = (await currentFarmId(profile)) ?? profile.farm_id;
    if (viewing) {
      const gate = await farmBillingGate(await createClient(), viewing);
      const which = viewing !== profile.farm_id ? `?farm=${viewing}` : "";
      if (gate === "pending") redirect(`/activate${which}`);
      if (gate === "suspended") redirect(`/suspended${which}`);
      if (gate === "closed") redirect(`/closed${which}`);
    }
  }

  const locale = profile.lang;
  // The EN/AF control shows the LANGUAGE choice, which is independent of tone, a
  // professional-tone Afrikaans user must still see AF selected, not "af-pro".
  const languageChoice = profile.language;
  const isAdmin = profile.role === "rr_admin";
  // Contractors (workshop role) get a tailored, contractor-first shell (F12c): their
  // aggregated dashboard is home, and farm-only surfaces are dropped.
  const isWorkshop = profile.role === "workshop";
  // Multi-site switcher (F7): only for farm roles that can reach more than one farm.
  // Contractors (workshop) and rr_admin get [] from accessibleFarms and no switcher.
  const farms = await accessibleFarms(profile);
  const currentFarm = isAdmin
    ? (await currentFarmId(profile)) ?? ""
    : farms.length > 1
      ? (await currentFarmId(profile)) ?? ""
      : profile.farm_id ?? "";
  const currentRole = currentFarm ? await effectiveFarmRole(currentFarm, profile) : null;
  // The menu, the first screen and the shortcuts follow the role held on the farm IN USE: a
  // manager of one farm who owns another had the first one's menu on both (31 Dec 2026).
  const role = currentRole ?? profile.role;
  const isManagerPlus = role === "owner" || role === "manager";
  const isOwner = role === "owner";
  const isOperator = role === "operator";
  // Parts catalogue & service kits (F9), maintained by farm crew + RR admin (global lib).
  // Partners directory (F12a), farmer-facing (browse/add/connect contractors) + RR admin
  // (curates the global suggested catalogue). Workshop users have their own views (F12c).
  const canPartners = profile.role !== "workshop";

  // Entitlement-aware nav (F5): hide surfaces the farm's plan does not unlock.
  // plan == null → rr_admin/workshop bypass (everything visible).
  const has = (f: Parameters<typeof planAllows>[1]) => plan == null || planAllows(plan, f);
  const dashAllowed = has("dashboard");
  const reportsAllowed = has("advanced_reports");
  const fuelAllowed = has("fuel");
  // AARTO fine workflow (G2), Complete+ (aarto), farm roles only (not the contractor shell).
  const finesAllowed = !isWorkshop && has("aarto");
  // The role's standard home, somewhere the role/plan can actually open. A contractor's
  // home is their aggregated dashboard (F12c). It is the phone bar's first tab and the
  // tour's page; the logo honours a chosen start page on top of it (below).
  const homeHref = standardHomeFor(role, plan);
  // Device preferences written by /account (src/lib/preferences.ts): the start page and
  // the pinned phone shortcuts. Both are read through the same helpers and the same
  // role/plan lists the account page offers and its actions validate, so the shell can
  // never show a choice the page did not make, or miss one it did.
  const prefCookies = await cookies();
  const logoHref = resolveStartPath(
    prefCookies.get(START_COOKIE)?.value,
    destinationsFor(role, plan),
    homeHref,
  );

  // The partner's own product ladder (0492), which is a different axis from the farm plan
  // above: `books` unlocks running the business here, the purchase and accounting half
  // (P&L, cash flow, VAT, expenses, suppliers, orders, bank reconciliation). The SALES
  // half (documents, statements, standing invoices, corrections) stays where 0382 put it,
  // so no partner loses a screen they already use. Hiding here is courtesy; the refusal
  // that matters is on each page and action.
  const booksAllowed = isWorkshop
    ? (await checkWorkshopEntitlement("financials", profile)).allowed
    : false;
  // A contractor let in by a farm, not (yet) an approved FLEETWISE partner: every page they
  // open says so and offers the way in (20261208150000).
  const temporaryContractor = isWorkshop && !(await isApprovedPartner(profile));

  // Support mode (S10): when an RR admin has pinned a farm, say so on every screen.
  const supporting = await supportFarm(profile);
  // Look-only or helping (20261209250000), for the banner; help if it cannot be read.
  const supportMode: "look" | "help" = supporting
    ? await createClient().then((c) => c.rpc("support_visit_mode", { p_farm: supporting.id }))
        .then(({ data }) => (data === "look" ? "look" : "help"), () => "help" as const)
    : "help";
  // The inbox page authorizes the selected farm. Its navigation and decision count
  // must use that same context rather than the profile's primary-farm role and ID.
  const canUseInbox = currentRole === "owner" || currentRole === "manager";
  const countsClient = await createClient();
  // The selected farm's module switches and simple mode for drivers (H9,
  // src/lib/modules.ts). A failed read trims nothing: the full menu is the safe direction.
  const farmSettings = currentFarm && !isWorkshop && !isAdmin
    ? (((await countsClient.from("farms").select("settings").eq("id", currentFarm).maybeSingle()).data
        ?.settings as Record<string, unknown> | null | undefined) ?? null)
    : null;
  // A feature in testing appears only where Rapid Rise has turned it on (/admin/features).
  const mapOn = !isWorkshop && !isAdmin && (await mapsAvailable(currentFarm, profile));
  const [alertsUnread, inboxDecisions, supportWaiting, ideasWaiting] = await Promise.all([
    countInboxUnread(countsClient, profile.id),
    canUseInbox ? countInboxDecisions(countsClient, currentFarm) : Promise.resolve(0),
    // Real support cases waiting on Rapid Rise, for the Support row's badge. Zero for
    // anyone else, and zero rather than a broken shell if the count cannot be read.
    isAdmin
      ? countsClient.rpc("support_badge").then(({ data }) => Number(data ?? 0), () => 0)
      : Promise.resolve(0),
    // Real ideas and app problems nobody has answered yet, for the Ideas row's badge.
    isAdmin
      ? Promise.resolve(
          countsClient
            .from("feedback_items")
            .select("id", { count: "exact", head: true })
            .eq("status", "received")
            .eq("is_test", false)
            .is("deleted_at", null),
        ).then(({ count }) => Number(count ?? 0), () => 0)
      : Promise.resolve(0),
  ]);
  const permissionState = await farmPermissionState(profile, currentFarm || null);
  // A named stock keeper must be able to reach the screen containing the controls the
  // grant opens. Baseline catalogue roles and RR's global catalogue stay unchanged.
  const canParts = Boolean(
    profile.role === "rr_admin" ||
      (currentRole && ["owner", "manager", "mechanic"].includes(currentRole)) ||
      permissionState.allows("manage_stock"),
  );
  const selectedFarmPlan = currentFarm && currentRole !== "rr_admin" ? await getFarmPlan(currentFarm) : null;
  // Unlike the gated content itself, the navigation entry stays discoverable. A farm on
  // a lower plan reaches the page's server-rendered upgrade notice, while every API still
  // rechecks the selected farm, role and Voice AI entitlement before doing any work.
  const assistantNavVisible = assistantNavigationVisible({
    isWorkshop,
    isAdmin,
    currentFarmId: currentFarm || null,
    hasCurrentFarmRole: currentRole !== null,
  });
  const apiTokensAllowed = Boolean(
    !isWorkshop &&
      currentFarm &&
      currentRole &&
      (currentRole === "rr_admin"
        ? supporting !== null
        : ["owner", "manager"].includes(currentRole) &&
          selectedFarmPlan &&
          planAllows(selectedFarmPlan, "api_access")),
  );
  const showSwitcher = farms.length > 1 && currentFarm !== "";
  const switcherLabel = t("nav.switchFarm", locale);

  // Nav catalogue (translated once, reused across shells).
  const contractor: NavItemData = { href: "/contractor", label: t("nav.contractor", locale), short: t("nav.driverHome", locale), icon: "dashboard" };
  const driverHome: NavItemData = { href: "/driver", label: t("nav.driverHome", locale), icon: "dashboard" };
  const dashboard: NavItemData = { href: "/dashboard", label: t("nav.dashboard", locale), icon: "dashboard" };
  const machines: NavItemData = { href: "/machines", label: t("nav.machines", locale), icon: "machines" };
  const jobcards: NavItemData = { href: "/jobcards", label: t("nav.jobcards", locale), icon: "jobcards" };
  const faults: NavItemData = { href: "/faults", label: t("nav.faults", locale), icon: "faults" };
  const assistant: NavItemData = { href: "/assistant", label: t("nav.assistant", locale), icon: "mic" };
  const fuel: NavItemData = { href: "/fuel", label: t("nav.fuel", locale), icon: "fuel" };
  const parts: NavItemData = { href: "/parts", label: t("nav.parts", locale), icon: "parts" };
  const partners: NavItemData = { href: "/partners", label: t("nav.partners", locale), icon: "partners" };
  const checklists: NavItemData = { href: "/checklists", label: t("nav.checklists", locale), icon: "checklists" };
  // Import readings sat only behind Machines > More and the founder could not find it (16 Dec 2026).
  const imports: NavItemData = { href: "/imports", label: t("imports.title", locale), icon: "intray" };
  const work: NavItemData = { href: "/work", label: t("nav.work", locale), icon: "work" };
  // Quotes & invoices (F14). Both sides of the same route: what a partner has issued,
  // what a farm has been sent. Never shown to operators, the RLS policy excludes them.
  const documents: NavItemData = { href: "/documents", label: t("nav.documents", locale), short: t("nav.documentsShort", locale), icon: "documents" };
  // A customer's account: what they owe and how it got there (G2). Partner-only, a farm
  // reads the same ledger from the other side, on the documents they were sent.
  const statements: NavItemData = { href: "/statements", label: t("nav.statements", locale), icon: "reports" };
  // Every change made to a document after it went out. Its own section, because "has
  // anyone been quietly moving numbers" is a question you ask without a document in mind.
  const corrections: NavItemData = { href: "/documents/corrections", label: t("nav.corrections", locale), icon: "correction" };
  // The books' other half (G6): what the partner BOUGHT, and what that means at filing
  // time. Partner-only, a farm never sees its contractor's purchases.
  // What the partner has ON ORDER but not yet been invoiced for. Sits immediately before
  // expenses because an order becomes one, and that is the order the two are used in.
  const orders: NavItemData = { href: "/orders", label: t("po.nav", locale), icon: "inbox" };
  // The bank statement queue. `download` rather than `inbox`: orders took the tray, and
  // two adjacent items sharing a glyph is how a nav stops being scannable.
  const banking: NavItemData = { href: "/banking", label: t("bank.nav", locale), icon: "bank" };
  // The supplier book (G18). `partners` is the handshake glyph and reads as "businesses
  // we deal with"; the farm-side partners screen that also uses it is invisible to a
  // workshop, so the two never share a nav.
  const suppliers: NavItemData = { href: "/suppliers", label: t("supplier.navLabel", locale), icon: "partners" };
  // Costs that repeat (G19) - rent, insurance, the monthly parts account. Sits beside
  // expenses because it IS expenses, just the ones you should not have to remember.
  const recurringExpenses: NavItemData = { href: "/recurring-expenses", label: t("recexp.navLabel", locale), icon: "cart" };
  // What is ABOUT to happen (G20). /money says what did.
  const cashflow: NavItemData = { href: "/cashflow", label: t("cash.nav", locale), icon: "trending" };
  const expenses: NavItemData = { href: "/expenses", label: t("nav.expenses", locale), icon: "receipt" };
  const vat: NavItemData = { href: "/vat", label: t("nav.vat", locale), icon: "percent" };
  // Hand the books over (FR-17.2). Last among the money screens on both sides, because it
  // is the end of the month rather than part of running it, and the only one of them a
  // FARM ever sees, which is why it is declared outside `booksItems`. `download` is the
  // banking glyph, which no farm-side nav shows, so the two never appear side by side.
  const accounting: NavItemData = { href: "/accounting", label: t("nav.accounting", locale), icon: "calculator" };
  // Did this month make money, who owes me, who do I owe (0460). Sits FIRST among the
  // money screens because it is the one you open without a document in mind.
  const money: NavItemData = { href: "/money", label: t("nav.money", locale), icon: "cash" };
  // Bills that go out on their own (G8). The failure it prevents is forgetting, so it
  // sits with the other money screens rather than in a settings corner.
  const recurring: NavItemData = { href: "/recurring", label: t("nav.recurring", locale), icon: "repeat" };
  const partnerSettings: NavItemData = { href: "/contractor/settings", label: t("nav.partnerSettings", locale), icon: "settings" };
  // A partner's own client book (F15), their whole customer list, not only the farms
  // that happened to find them.
  const clients: NavItemData = { href: "/contractor/clients", label: t("nav.clients", locale), icon: "team" };
  const fines: NavItemData = { href: "/fines", label: t("nav.fines", locale), icon: "fines" };
  // Accidents and the claim that follows (2.4). Beside fines rather than beside faults: a
  // collision and a speeding ticket are both paperwork with a deadline on them, and a
  // breakdown is not.
  const incidents: NavItemData = { href: "/incidents", label: t("nav.incidents", locale), icon: "warning" };
  // Everything with a date on it, in one month. Beside the work screens rather than the
  // reports, because it is a planning tool and not a look back.
  const calendar: NavItemData = { href: "/calendar", label: t("nav.calendar", locale), icon: "calendar" };
  // Finance agreements, leases and contracts (2026-10-28). Owners and managers only, the
  // founder default `app.can_view_farm_finance` enforces; the page re-checks it.
  const finance: NavItemData = { href: "/finance", label: t("assetFinance.nav", locale), icon: "cash" };
  // A question straight to us, with the context already attached. Beside settings, which
  // is where somebody goes when they are looking for a way out of a problem.
  const help: NavItemData = { href: "/help", label: t("nav.help", locale), icon: "info" };
  // Ideas and app problems for Rapid Rise (20261209200000), beside help: everyone, drivers too.
  const ideas: NavItemData = { href: "/ideas", label: t("nav.ideas", locale), icon: "chat" };
  // Every announcement Rapid Rise sent (20261209230000), for anyone who missed the notice.
  const whatsNew: NavItemData = { href: "/whats-new", label: t("nav.whatsNew", locale), icon: "bell" };
  // A business's own referral link (20261210100000): owners and managers, and partners.
  const refer: NavItemData = { href: "/refer", label: t("nav.refer", locale), icon: "percent" };
  // Tyres sit with parts: both are consumables bought, fitted and worn out, and a farm
  // looking for one is in the same frame of mind as a farm looking for the other.
  const tyres: NavItemData = { href: "/tyres", label: t("nav.tyres", locale), icon: "tyre" };
  const inbox: NavItemData = { href: "/inbox", label: t("nav.inbox", locale), icon: "inbox", badge: inboxDecisions || undefined };
  const reports: NavItemData = { href: "/reports", label: t("nav.reports", locale), icon: "reports" };
  // The combined view of a multi-farm person's farms (Complete). Shown to anyone who
  // belongs to more than one farm, like the switcher: on a lower plan the page explains
  // what Complete adds rather than the entry disappearing.
  const sites: NavItemData = { href: "/sites", label: t("nav.sites", locale), icon: "pin" };
  const sitesVisible = !isWorkshop && !isAdmin && farms.length > 1;
  const alerts: NavItemData = { href: "/notifications", label: t("nav.notifications", locale), icon: "bell" };
  const team: NavItemData = { href: "/team", label: t("nav.team", locale), icon: "team" };
  // Two people changed the same record: an owner or a manager decides (20261217090000).
  const conflicts: NavItemData = { href: "/conflicts", label: t("conflicts.title", locale), icon: "check" };
  const settings: NavItemData = { href: "/settings", label: t("nav.settings", locale), icon: "settings" };
  const apiTokens: NavItemData = { href: "/settings/api", label: t("nav.apiTokens", locale), icon: "key" };
  // Every role, including drivers and contractors: putting it on the phone is the
  // point of an offline-first product, and it was reachable from nowhere.
  const install: NavItemData = { href: "/install", label: t("nav.install", locale), icon: "download" };
  // What the farm pays Rapid Rise for the software. The OWNER's business and nobody
  // else's on the farm side, a manager runs the fleet, they do not hold the card, so
  // this is gated on the role rather than on a plan entitlement. The route re-checks it
  // server-side; hiding a nav item is not access control.
  const billing: NavItemData = { href: "/billing", label: t("nav.billing", locale), icon: "card" };
  const adminBilling: NavItemData = { href: "/admin/billing", label: t("nav.adminBilling", locale), icon: "repeat" };
  const adminQuotes: NavItemData = { href: "/admin/quotes", label: t("dfy.title", locale), icon: "documents" };
  // What voice and AI cost against what farms were billed, and what needs a person (docs/AI_USAGE.md).
  const adminAi: NavItemData = { href: "/admin/ai", label: t("nav.adminAi", locale), icon: "mic" };
  // The owner's AI and voice page: this month's use and cost by person, and the limits at
  // which voice and AI pause (docs/AI_USAGE.md). Beside billing, because it is money; it
  // was reachable only from a line at the bottom of Settings, where nobody found it.
  const aiUsage: NavItemData = { href: "/settings/ai", label: t("nav.aiUsage", locale), icon: "mic" };
  // Driver activity (docs/DRIVER_ACTIVITY.md): start a drive, the stops, finish, and a
  // manager recording it for someone. Every farm role it admits, from the nav, not only
  // from links inside other pages.
  const driverActivity: NavItemData = { href: "/driver/activity", label: t("nav.driverActivity", locale), icon: "pin" };
  const map: NavItemData = { href: "/map", label: t("nav.map", locale), icon: "pin" };
  const trips: NavItemData = { href: "/trips", label: t("nav.trips", locale), icon: "work" };
  // The Rapid Rise console's own sections. They used to be one "Admin" row filed under
  // Account plus an English-only text subnav inside the page; now they are one group.
  // Rapid Rise's own dashboard (/admin, 2026-10-28): the overview first, then the support
  // queue with what is waiting on Rapid Rise as its badge, then the clients.
  const adminOverview: NavItemData = { href: "/admin", label: t("adminHome.navOverview", locale), icon: "dashboard" };
  const adminSupport: NavItemData = { href: "/admin/support", label: t("adminHome.navSupport", locale), icon: "inbox", badge: supportWaiting || undefined };
  const admin: NavItemData = { href: "/admin/farms", label: t("adminHome.navClients", locale), icon: "admin" };
  const adminDriverIntegrations: NavItemData = { href: "/admin/driver-integrations", label: t("driving.integrations", locale), icon: "pin" };
  const adminPartners: NavItemData = { href: "/admin/partners", label: t("nav.adminPartners", locale), icon: "partners" };
  const adminSecurity: NavItemData = { href: "/admin/security", label: t("adminSecurity.title", locale), icon: "lock" };
  const adminAnnouncements: NavItemData = { href: "/admin/announcements", label: t("adminAnnounce.title", locale), icon: "send" };
  const adminEconomics: NavItemData = { href: "/admin/economics", label: t("nav.adminEconomics", locale), icon: "trending" };
  const adminReferrals: NavItemData = { href: "/admin/referrals", label: t("nav.adminReferrals", locale), icon: "percent" };
  const adminNudges: NavItemData = { href: "/admin/nudges", label: t("nav.adminNudges", locale), icon: "send" };
  const adminIdeas: NavItemData = { href: "/admin/ideas", label: t("adminIdeas.title", locale), icon: "chat", badge: ideasWaiting || undefined };
  const adminFeatures: NavItemData = { href: "/admin/features", label: t("nav.adminFeatures", locale), icon: "settings" };
  const adminEquipmentReviews: NavItemData = { href: "/admin/equipment-reviews", label: t("nav.adminEquipmentReviews", locale), icon: "settings" };
  const adminRetention: NavItemData = { href: "/admin/retention", label: t("nav.adminRetention", locale), icon: "settings" };
  const adminUsage: NavItemData = { href: "/admin/usage", label: t("nav.adminUsage", locale), icon: "receipt" };
  const adminTemplates: NavItemData = { href: "/admin/templates", label: t("nav.adminTemplates", locale), icon: "documents" };
  const adminAppVersion: NavItemData = { href: "/admin/app-version", label: t("nav.adminAppVersion", locale), icon: "settings" };
  const rapidRiseItems: NavItemData[] = [adminOverview, adminSupport, adminIdeas, adminAnnouncements, adminNudges, adminReferrals, admin, adminQuotes, adminBilling, adminEconomics, adminAi, adminPartners, adminFeatures, adminEquipmentReviews, adminRetention, adminUsage, adminTemplates, adminDriverIntegrations, adminAppVersion, adminSecurity];
  // Reached from the account menu and the palette, not listed in the sidebar: the menu
  // on the row that names you is where people look for their own account.
  const yourAccount: NavItemData = { href: "/account", label: t("nav.account", locale), icon: "settings" };

  // Mobile: primary tabs + a "More" sheet holding the rest (gated items dropped).
  // Contractors get a contractor-first tab set; everyone else the farm set.
  //
  // Drivers: Faults is NOT a tab. The permanent green Report button beside the tabs goes
  // to the same page, so two of five slots opened /faults. Fuel takes the slot when the
  // plan has it; otherwise the bar has one fewer, wider tab. Faults stays in More.
  const allDefaultTabs: NavItemData[] = isWorkshop
    ? [contractor, clients, work, documents]
    : isOperator
      ? [driverHome, machines, ...(fuelAllowed ? [fuel] : [])]
      : isAdmin
        ? [adminOverview, admin, adminSupport, adminBilling]
        : [...(dashAllowed ? [dashboard] : []), machines, jobcards];
  // The eight screens that make up running the books here (0492). Listed once and reused
  // by both shells, so the phone and the desktop can never disagree about what a
  // partner's product includes.
  const booksItems: NavItemData[] = booksAllowed
    ? [money, cashflow, orders, expenses, recurringExpenses, suppliers, banking, vat, accounting]
    : [];
  /*
    The sidebar's groups, by what a person is doing (gated items dropped). The same list
    feeds the phone's More sheet, the command palette and the service worker's warm list,
    so no two shells can describe the product differently.

    Six groups for a farm or company, each named for the work: Home (the day's picture),
    The fleet (the vehicles and what is done to them), On the road (trips, drivers, the
    map, fines and accidents), Money, the company itself (team, partners, settings,
    billing) and Help. The old "Everything else" bucket of seven unrelated rows is gone:
    each of those rows now sits with its kind. Contractors keep their own four groups.
    The sidebar folds each group (NavGroups), so a new owner meets two open groups and
    four headings, not a wall of 28 rows.

    "Alerts" is not a nav row. The bell is permanent in both top bars and carries the
    unread count; the row stays reachable from the command palette.
  */
  // Contractors too since 20261028100900: they ask about their own business or a linked farm.
  const helpGroup = { key: "help", label: t("nav.groupHelp", locale), items: [help, ideas, whatsNew, install] };
  const chatItems: NavItemData[] = !isWorkshop && currentFarm && await featureOn("general_chat",currentFarm)
    ? [{href:"/chat",label:t("chat.title",locale),icon:"chat"}] : [];
  const allGroups: { key: string; label: string; items: NavItemData[] }[] = (isOperator
    ? [
        { key: "home", label: t("nav.groupHome", locale), items: [driverHome, ...chatItems, ...(assistantNavVisible ? [assistant] : []), calendar] },
        { key: "fleet", label: t("nav.theFleet", locale), items: [machines, faults, checklists, ...(fuelAllowed ? [fuel] : []), tyres, ...(canParts ? [parts] : [])] },
        // One Map with buttons for everything on the road where the map is on (27 Dec 2026, open
        // request 45: "instead of 3 different pages in the menu maybe only have one page"); Trips and
        // Driver activity as their own rows only without it.
        { key: "road", label: t("nav.groupRoad", locale), items: [...(mapOn ? [map] : [trips, driverActivity]), ...(finesAllowed ? [fines] : []), incidents] },
        { key: "company", label: t("nav.groupFarm", locale), items: [...(canPartners ? [partners] : []), ...(apiTokensAllowed ? [apiTokens] : [])] },
        helpGroup,
      ]
    : isWorkshop
      ? [
          { key: "sales", label: t("nav.groupSales", locale), items: [contractor, clients, work, documents, statements, recurring, corrections] },
          { key: "books", label: t("nav.groupBooks", locale), items: booksItems },
          { key: "workshop", label: t("nav.groupWorkshop", locale), items: [machines, jobcards, faults, checklists, parts] },
          { key: "business", label: t("nav.groupBusiness", locale), items: [partnerSettings, conflicts, refer] },
          helpGroup,
        ]
      : [
          ...(isAdmin ? [{ key: "rapidrise", label: t("nav.groupRapidRise", locale), items: rapidRiseItems }] : []),
          {
            key: "home",
            label: t("nav.groupHome", locale),
            items: [
              ...(dashAllowed ? [dashboard] : []),
              ...(canUseInbox ? [inbox] : []),
              ...chatItems,
              ...(assistantNavVisible ? [assistant] : []),
              ...(sitesVisible ? [sites] : []),
              calendar,
              ...(reportsAllowed ? [reports] : []),
            ],
          },
          {
            key: "fleet",
            label: t("nav.theFleet", locale),
            items: [machines, faults, jobcards, work, checklists, ...(fuelAllowed ? [fuel] : []), tyres, ...(canParts ? [parts] : []), ...(isManagerPlus ? [imports] : [])],
          },
          {
            key: "road",
            label: t("nav.groupRoad", locale),
            // The map's one page holds Plan a route, Trips, Vehicles now and History (open request 45).
            items: [...(mapOn ? [map] : isAdmin ? [] : [trips, driverActivity]), ...(finesAllowed ? [fines] : []), incidents],
          },
          {
            key: "money",
            label: t("nav.groupMoney", locale),
            items: isManagerPlus ? [documents, corrections, finance, ...(reportsAllowed ? [accounting] : [])] : [],
          },
          {
            key: "company",
            label: t("nav.groupFarm", locale),
            items: [
              ...(isManagerPlus ? [team, conflicts] : []),
              ...(canPartners ? [partners] : []),
              ...(isManagerPlus ? [settings] : []),
              ...(isOwner || isAdmin ? [billing, aiUsage] : []),
              ...(isManagerPlus ? [refer] : []),
              ...(apiTokensAllowed ? [apiTokens] : []),
            ],
          },
          helpGroup,
        ]
  ).filter((g) => g.items.length > 0);

  // What this farm chose to leave out of its menus (H9): switched-off modules, and for a
  // driver in simple mode everything but home, help and install. The pages still open
  // from a link; this is a simpler menu, not a permission.
  const menuHrefs = allGroups.flatMap((g) => g.items.map((i) => i.href));
  const hiddenHrefs = hiddenMenuHrefs(farmSettings, { isOperator, isWorkshop, isAdmin, company: profile.company }, menuHrefs);
  const shown = (i: NavItemData) => !hiddenHrefs.has(i.href);
  const trim = (gs: typeof allGroups) =>
    gs.map((g) => ({ ...g, items: g.items.filter(shown) })).filter((g) => g.items.length > 0);
  const groups = trim(allGroups);
  // The first tab is home and is never a module; the rest follow the switches.
  const defaultTabs = allDefaultTabs.filter((i, n) => n === 0 || shown(i));

  // Everything this role may open in the nav, the catalogue both the pinned tabs and the
  // active-state exclusions are checked against.
  const navItems = [...groups.flatMap((g) => g.items), ...defaultTabs];
  const navByHref = new Map(navItems.map((i) => [i.href, i]));

  /*
    Pinned phone tabs (cookie `fw_tabs`, written from /account): the hrefs a person chose
    for the slots after the first tab. `parseTabs` keeps only `pinnableDestinations`
    (the role/plan list the account page offers, minus the first tab) and at most
    `maxTabsFor(role)`, which keeps the bar at five slots: first tab, pins, Report (farm
    roles) and More. Each href is then mapped to this role's own nav item (plus Alerts,
    which every role has), so a cookie can never add a destination the nav would not
    show. No valid pin keeps today's defaults.
  */
  const homeTab = defaultTabs[0];
  const pinnable = new Map([...navByHref, [alerts.href, alerts]]);
  const pinned = parseTabs(
    prefCookies.get(TABS_COOKIE)?.value,
    pinnableDestinations(role, plan),
    maxTabsFor(role),
  )
    .filter((h) => h !== homeTab.href)
    .map((h) => pinnable.get(h))
    .filter((i): i is NavItemData => Boolean(i));
  const tabItems: NavItemData[] = pinned.length > 0 ? [homeTab, ...pinned] : defaultTabs;

  /*
    Active state: the most specific item wins. Each item learns which other nav hrefs sit
    under it, so "Quotes & invoices" (/documents) is not lit beside "Corrections"
    (/documents/corrections), nor "Settings" beside "API access", nor "My dashboard"
    (/contractor) beside "My clients" on a contractor's tab bar.
  */
  const navHrefs = [...navByHref.keys()];
  for (const item of new Set(navItems)) {
    const below = navHrefs.filter((h) => h !== item.href && h.startsWith(item.href + "/"));
    if (below.length > 0) item.excludes = below;
  }

  /*
    The "More" sheet used to be a FLAT, ungrouped list built by hand, for a
    books-tier partner that was 21 undifferentiated rows, while the SAME person's
    desktop sidebar was organised into three named groups. The phone and the
    desktop disagreed about what the product is.

    It is now DERIVED from the sidebar's own `groups`, so the two shells cannot drift
    again, minus whatever already has a permanent tab at the bottom of the screen (no
    point listing it twice).
  */
  const tabHrefs = new Set(tabItems.map((i) => i.href));
  const moreGroups = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !tabHrefs.has(i.href)) }))
    .filter((g) => g.items.length > 0);

  /**
   * What Ctrl/⌘+K can reach. Built from the same server-computed `groups` as the
   * sidebar, so the palette cannot offer a destination this role may not open, but
   * WITHOUT `moreGroups`' tab filter, because a tab being on screen is no reason you
   * should not be able to type its name.
   */
  const personalItems: NavItemData[] = [yourAccount, alerts];
  const paletteBase = groups;
  const paletteGroups = (
    paletteBase.some((g) => g.key === "account")
      ? paletteBase.map((g) => (g.key === "account" ? { ...g, items: [...personalItems, ...g.items] } : g))
      : [...paletteBase, { key: "account", label: t("nav.groupAccount", locale), items: personalItems }]
  ).filter((g) => g.items.length > 0);

  /*
    Quick verbs for the palette, only for roles that can do them. Each links to the
    screen that holds the action ("?report=1" asks /faults to open its report dialog).
  */
  const paletteActions: CommandAction[] = [
    ...(!isWorkshop ? [{ href: "/faults?report=1", label: t("faults.report", locale), icon: "faults" as const }] : []),
    ...(!isWorkshop && fuelAllowed ? [{ href: "/fuel", label: t("command.logDiesel", locale), icon: "fuel" as const }] : []),
    ...(isManagerPlus ? [{ href: "/machines/new", label: t("onboarding.step1Cta", locale), icon: "plus" as const }] : []),
  ];

  const appName = t("app.name", locale);
  const signOutLabel = t("nav.signOut", locale);
  const languageLabel = t("nav.language", locale);
  const versionLabels = { web: t("nav.versionWeb", locale), android: t("nav.versionAndroid", locale) };
  const themeLabel = t("nav.appearance", locale);
  const textSizeLabels = {
    small: t("account.textSmall", locale),
    normal: t("account.textNormal", locale),
    large: t("account.textLarge", locale),
    larger: t("account.textLarger", locale),
  };
  const themeLabels = {
    system: t("nav.themeSystem", locale),
    light: t("nav.themeLight", locale),
    dark: t("nav.themeDark", locale),
  };

  // The founder's logo (green F, gold W on black), the same file as the website's.
  const brandMark = <BrandMark priority />;
  const phoneMark = <BrandMark priority size="sm" />;

  // On the green sidebar: white initials on a lighter green, not the cream chip.
  const navAvatar = (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand-ink"
    >
      {initials(profile.name)}
    </span>
  );

  // Decorative inside whichever button carries it; the button has the name.
  const avatar = (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand-ink"
    >
      {initials(profile.name)}
    </span>
  );

  const accountLabel = t("nav.account", locale);
  const alertsWord = t("nav.notifications", locale);
  const bellLabel =
    alertsUnread > 0 ? t("nav.alertsUnread", locale).replace("{count}", String(alertsUnread)) : alertsWord;

  /*
    The bell: icon plus unread count on phones, icon plus word from `sm:` up.

    It used to show the word at every width. In Afrikaans that is "Kennisgewings", and
    with the "Aanlyn" pill beside it the phone header was 394px wide in a 360px viewport,
    so Chrome zoomed EVERY page out for every Afrikaans phone user. On a phone the bell
    now has its name for screen readers and a count badge that sits over the icon (no
    width), which also puts the unread number where people look for news.

    Width budget of the phone header at 360px (328px inside px-4), Afrikaans, worst case:
    search 48 + sync pill at most 116 ("Vanlyn · 3", "Sinkroniseer…", label capped at
    5rem) + bell 48 + avatar 48 + three 4px gaps = 272, leaving 56 for the 36px brand mark
    and an 8px gap. The farm chip and the wordmark are the only things that shrink, and
    they truncate. Online (the normal case) the pill is a 16px dot, so 156px is left.
  */
  const bellLink = (
    <Link
      href="/notifications"
      aria-label={bellLabel}
      // The count stands over the corner of the bell, so the word beside it starts further along.
      className={cn(
        "focus-ring inline-flex h-12 min-w-[48px] shrink-0 items-center justify-center rounded-lg px-2 text-xl text-sand-600 hover:bg-sand-100 sm:h-11 sm:justify-start",
        alertsUnread > 9 ? "gap-5" : alertsUnread > 0 ? "gap-3.5" : "gap-1.5",
      )}
    >
      <span className="relative inline-flex">
        <BellIcon aria-hidden />
        {alertsUnread > 0 ? (
          <span className="absolute -top-2 left-[55%] inline-flex min-w-[1.05rem] items-center justify-center rounded-full bg-brand-600 px-1 text-2xs font-bold leading-4 text-white ring-2 ring-surface">
            {alertsUnread > 9 ? "9+" : alertsUnread}
          </span>
        ) : null}
      </span>
      <span className="hidden text-sm font-medium sm:inline">{alertsWord}</span>
    </Link>
  );

  /*
    The account menu, one set of rows reached from three places: the sidebar's account
    row, the phone header avatar and the desktop top-bar avatar. The avatars used to be
    dead chips, and /account (name, email, password, preferences) was linked from nowhere
    in the app.
  */
  // Settings one tap from the account picture, where people look for it (16 Dec 2026, the
  // founder): the business's settings for an owner or manager, the partner's for a partner, and
  // the person's own settings for everyone else (then the account row would say the same thing).
  const settingsHref = isManagerPlus ? "/settings" : isWorkshop ? "/contractor/settings" : "/account";
  // One line, whole: "Teksgrootte" beside its four buttons is wider than a narrow phone, and then the buttons go under it.
  const controlLabel = "flex-1 whitespace-nowrap text-base font-medium text-ink sm:text-sm";
  const accountMenuRows = (
    <>
      {settingsHref === "/account" ? null : (
        <Link href="/account" className={menuItemClass()}>
          <UserIcon className="text-xl text-sand-500" aria-hidden />
          {accountLabel}
        </Link>
      )}
      <Link href={settingsHref} className={menuItemClass()}>
        <SettingsIcon className="text-xl text-sand-500" aria-hidden />
        {t("nav.settings", locale)}
      </Link>
      {/* The same box, padding and icon column as the link rows above and below (8 Dec 2026):
          these three had no icon and less padding, so their labels sat a column to the left. */}
      <div className={MENU_CONTROL_ROW}>
        <GlobeIcon className="shrink-0 text-xl text-sand-500" aria-hidden />
        <span className={controlLabel}>{languageLabel}</span>
        <LanguageSwitcher current={languageChoice} label={languageLabel} />
      </div>
      <div className={MENU_CONTROL_ROW}>
        <ContrastIcon className="shrink-0 text-xl text-sand-500" aria-hidden />
        <span className={controlLabel}>{themeLabel}</span>
        <ThemeToggle label={themeLabel} labels={themeLabels} />
      </div>
      {/* Text size one tap from anywhere (3 Dec 2026), not only on /account. */}
      <div className={MENU_CONTROL_ROW}>
        <TextSizeIcon className="shrink-0 text-xl text-sand-500" aria-hidden />
        <span className={controlLabel}>{t("account.textSize", locale)}</span>
        <TextSizeControl compact className="ml-auto" label={t("account.textSize", locale)} labels={textSizeLabels} />
      </div>
      <AssistantSafeSignOutForm action={signOut} locale={locale}>
        <SubmitButton look="menuItem" leftIcon={<SignOutIcon />}>
          {signOutLabel}
        </SubmitButton>
      </AssistantSafeSignOutForm>
    </>
  );

  const avatarMenu = (
    <ActionMenu
      title={profile.name}
      label={`${accountLabel}: ${profile.name}`}
      closeLabel={t("ui.close", locale)}
      triggerLook="bare"
      triggerClassName="focus-ring inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full hover:bg-sand-100 sm:h-11 sm:w-11"
      trigger={avatar}
    >
      {accountMenuRows}
    </ActionMenu>
  );

  // Footer slot for the "More" sheet: the account page, language, theme and sign-out
  // (the server action stays server-side).
  // Every row the same height, padding and icon column (8 Dec 2026): Text size had less
  // padding and smaller type, and the three switcher rows had no icon, so the labels did not
  // start on one line.
  // The colours are the nav rows' above them (text-ink, muted icon), so the footer reads as
  // the same list.
  // The menu's own rows (28 Dec 2026, open request 47): one card like the screens' groups above it, a row per line,
  // each icon in a soft grey square (the screens' are green: these are settings, not places).
  const sheetRow = "flex min-h-[56px] w-full items-center gap-3 px-3";
  const sheetLabel = "flex-1 text-left text-base font-medium text-ink";
  const sheetIcon = "shrink-0";
  const sheetIconBox = (icon: ReactNode) => (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-sunken text-lg text-ink-muted">{icon}</span>
  );
  const signOutSlot = (
    <div className="flex flex-col">
      <div className="divide-y divide-edge-soft overflow-hidden rounded-2xl border border-edge-soft bg-surface shadow-xs">
      <Link href="/account" className={`focus-ring ${sheetRow} hover:bg-surface-sunken focus-visible:ring-inset`}>
        {sheetIconBox(<SettingsIcon className={sheetIcon} />)}
        <span className={sheetLabel}>{accountLabel}</span>
      </Link>
      <div className={sheetRow}>
        {sheetIconBox(<GlobeIcon className={sheetIcon} />)}
        <span className={sheetLabel}>{languageLabel}</span>
        <LanguageSwitcher current={languageChoice} label={languageLabel} />
      </div>
      <div className={sheetRow}>
        {sheetIconBox(<ContrastIcon className={sheetIcon} />)}
        <span className={sheetLabel}>{themeLabel}</span>
        <ThemeToggle label={themeLabel} labels={themeLabels} />
      </div>
      {/* Text size one tap from anywhere (3 Dec 2026), not only on /account. */}
      {/* Two lines on purpose: the four sizes need ~190px, and beside the label on a 360px
          phone "Text size" broke over two lines (measured live, 8 Dec 2026). The label keeps
          the shared icon column; the control sits under it (ml-12 = icon box 36 + gap 12). */}
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex items-center gap-3">
          {sheetIconBox(<TextSizeIcon className={sheetIcon} />)}
          <span className={sheetLabel}>{t("account.textSize", locale)}</span>
        </div>
        <TextSizeControl
          compact
          label={t("account.textSize", locale)}
          labels={textSizeLabels}
          className="ml-12 w-[calc(100%-3rem)] [&>button]:flex-1"
        />
      </div>
      <AssistantSafeSignOutForm action={signOut} locale={locale}>
        <SubmitButton look="plain" className={`focus-ring ${sheetRow} hover:bg-surface-sunken focus-visible:ring-inset`}>
          {sheetIconBox(<SignOutIcon className={sheetIcon} />)}
          <span className={sheetLabel}>{signOutLabel}</span>
        </SubmitButton>
      </AssistantSafeSignOutForm>
      </div>
      {/* The very bottom, in small print: which release this is (8 Dec 2026). */}
      <AppVersion label={versionLabels} className="px-3 pb-1 pt-3 text-ink-muted" />
    </div>
  );

  // Everything this role can reach, deduped, handed to the service worker so those
  // screens are there when the signal is not (see WarmRoutes / sw.js).
  const warmPaths = [
    ...new Set(
      // The tabs first: the worker keeps the first few, then the detail screens, then the rest.
      [
        ...tabItems,
        ...navItems,
        ...personalItems,
      ].map((i) => i.href),
    ),
  ];

  return (
    <UiWordsProvider words={{ kept: t("ui.kept", locale), startOver: t("ui.startOver", locale) }}>
    <div className="min-h-dvh">
      {/*
        Skip link. There was none, so a keyboard or switch user landed at the top
        of a sidebar carrying up to 24 links and had to traverse every one of them
        before reaching the content, on every single navigation. Off-screen until
        focused (see `.skip-link` in globals.css), then a real, visible control.
        It is first in the DOM so it is the first thing Tab reaches.
      */}
      <a href="#main" className="skip-link">
        {t("nav.skipToContent", locale)}
      </a>
      {/* Chats reaching this person, for the senders' two grey ticks (20261216160000). */}
      {chatItems.length ? <ChatDelivered /> : null}
      <WarmRoutes paths={warmPaths} contextKey={`${profile.id}:${currentFarm || profile.farm_id || ""}`} />
      <NativeSession ownerId={profile.id} />
      <NativePushTaps />
      {supporting ? <SupportBanner farmName={supporting.name} locale={locale} mode={supportMode} /> : null}

      {/* ---- Desktop sidebar (>=1024px) ---- */}
      {/* `pt-safe pb-safe`: an Android tablet wide enough for the sidebar draws under its
          status bar and gesture strip too (globals.css, --safe-top). 0px in a browser. */}
      {/* A quiet light column since 5 Dec 2026 (globals.css, --nav): the page leads. */}
      <aside aria-label={t("nav.menu", locale)} className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-sand-200 bg-nav pb-safe pt-safe text-nav-muted lg:flex">
        <div className="flex h-16 items-center px-3">
          <Link href={logoHref} className="focus-ring flex min-h-[48px] items-center gap-2.5 rounded-lg px-1">
            {brandMark}
            <Wordmark name={appName} />
          </Link>
        </div>
        {showSwitcher && (
          <div className="px-3 pb-2">
            <SiteSwitcher farms={farms} current={currentFarm} label={switcherLabel} />
          </div>
        )}
        {/*
          `rememberKey`/`revealActive`: this nav is up to 26 destinations and 909px of
          scroll on a 720px laptop. A client-side navigation keeps the offset for free
          because React never unmounts the panel; a HARD load does not, and this is a
          PWA relaunched from a home screen with a service worker serving the document.
          Measured before the fix: scrollTop 909 -> 0 on a full load. `revealActive`
          covers the other half, arriving on /billing from an email link with the
          active row 600px below the fold.

          The vertical padding sits on the `<nav>` and not on the scroller, because a
          sticky child is constrained by the scroll container's PADDING box: `py-2`
          here pinned every group heading 8px down and left a strip above it that rows
          scrolled through in the open. Measured: heading top 8, wanted 0.
        */}
        <ScrollArea
          label={t("nav.menu", locale)}
          className="px-3"
          fadeClassName="from-nav"
          thumb="sand"
          rememberKey="nav-sidebar"
          revealActive
        >
          <nav aria-label={t("nav.menu", locale)} className="space-y-4 py-2">
            {/* Each group folds and remembers; the first two stand open on a new device. */}
            <NavGroups
              groups={groups}
              defaultOpen={groups.slice(0, 2).map((g) => g.key)}
              labels={{ show: t("nav.showGroup", locale), hide: t("nav.hideGroup", locale) }}
            />
          </nav>
        </ScrollArea>
        {/*
          One account row, not four stacked blocks.

          This footer used to be a Language row, an Appearance row, the person's name
          and a Sign out button, all permanently on screen: ~160px of a 720px sidebar
          spent on two switchers that are pressed roughly never, taken off the nav,
          which is the part with 909px of content and nowhere to put it. They now live
          behind the row that names you, which is where every other product keeps them,
          and the nav gets the height back.
        */}
        <div className="border-t border-sand-200 p-2">
          <ActionMenu
            title={profile.name}
            label={`${accountLabel}: ${profile.name}`}
            closeLabel={t("ui.close", locale)}
            triggerLook="bare"
            triggerClassName="focus-ring flex min-h-[48px] w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-ink/[0.05]"
            trigger={
              <>
                {navAvatar}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-nav-ink">
                    {profile.name}
                  </span>
                  {/* The role in words, at the selected farm. It printed the raw enum
                      ("Rr_admin", "Workshop"), in English for an Afrikaans user. */}
                  <span className="block truncate text-xs text-nav-muted">
                    {roleLabel(role, locale)}
                  </span>
                </span>
                <ChevronUpIcon className="shrink-0 text-lg text-nav-heading" />
              </>
            }
          >
            {accountMenuRows}
          </ActionMenu>
          {/* The very bottom of the sidebar, in small print: which release this is (8 Dec 2026). */}
          <AppVersion label={versionLabels} className="px-2 pt-1 text-nav-muted" />
        </div>
      </aside>

      {/* ---- Content column ---- */}
      <div className="flex min-h-dvh flex-col lg:pl-64">
        {/*
          Mobile header. ONE sticky row: the multi-farm switcher used to be a second
          sticky row under it at a hard-coded `top-[57px]` (stale once the controls grew
          to 48px, so it tucked under the header on scroll), taking about 65px of every
          phone screen. It is now the farm chip beside the brand mark. See the width
          budget above `bellLink`: nothing here can push the page past 360px.
          `top-safe`: in the Android app it sticks below the status bar, not under the clock.
        */}
        <header className="top-safe sticky z-20 flex items-center gap-2 border-b border-sand-200/80 bg-surface/80 px-4 py-1 backdrop-blur-xl backdrop-saturate-150 lg:hidden">
          <Link
            href={logoHref}
            aria-label={appName}
            className={`focus-ring flex min-h-[48px] items-center gap-2 rounded-lg ${showSwitcher ? "shrink-0" : "min-w-0"}`}
          >
            {phoneMark}
            {showSwitcher ? null : (
              // The wordmark only where there is room for it; the mark is the home link.
              <Wordmark name={appName} className="hidden min-w-0 truncate min-[400px]:inline" />
            )}
          </Link>
          {showSwitcher ? (
            <SiteSwitcherChip
              farms={farms}
              current={currentFarm}
              label={switcherLabel}
              closeLabel={t("ui.close", locale)}
              className="max-w-[45vw]"
            />
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <SearchButton label={t("command.trigger", locale)} />
            <SyncStatus locale={locale} />
            {bellLink}
            {avatarMenu}
          </div>
          {/* A page that is a conversation (staff chat, the assistant) puts its own bar here, over
              the whole row, as WhatsApp and ChatGPT do: back, the chat's name, its tools
              (16 Dec 2026). Empty everywhere else. See components/ui/top-bar-slot.tsx. */}
          <div id="fw-topbar-slot" />
        </header>

        {/*
          Desktop slim top bar. The palette is mounted here ONCE for every width (its
          dialog is portalled, so the phone header's search button opens this instance).
        */}
        <header className="top-safe sticky z-20 hidden items-center justify-between gap-3 border-b border-sand-200/80 bg-surface-raised/80 px-8 py-2 backdrop-blur-xl backdrop-saturate-150 lg:flex">
          <CommandPalette
            groups={paletteGroups}
            actions={paletteActions}
            userId={profile.id}
            labels={{
              trigger: t("command.trigger", locale),
              placeholder: t("command.placeholder", locale),
              title: t("command.title", locale),
              empty: t("command.empty", locale),
              hintSelect: t("command.hintSelect", locale),
              hintClose: t("command.hintClose", locale),
              results: t("command.results", locale),
              pages: t("command.pages", locale),
              machines: t("command.machines", locale),
              searching: t("command.searching", locale),
              recent: t("command.recent", locale),
              actions: t("command.actions", locale),
            }}
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <SyncStatus locale={locale} />
            {bellLink}
            {avatarMenu}
          </div>
        </header>

        {/* `tabIndex={-1}` so the skip link can actually move focus here; without
            it the browser scrolls but leaves focus back in the nav. */}
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-screen-2xl flex-1 px-4 pb-28 pt-6 focus:outline-none sm:px-6 lg:px-10 lg:pb-12 lg:pt-8"
        >
          {/* Every form works offline: kept on the phone, sent by itself with signal (offline-first, phase 2). */}
          <OfflineForms build={process.env.NEXT_PUBLIC_BUILD_COMMIT ?? process.env.NEXT_PUBLIC_BUILD_DATE ?? "dev"} kept={t("offline.formKept", locale)} closeLabel={t("ui.close", locale)} />
          {/* A screen shown from the copy kept on this phone says when it was made (offline-first). */}
          <OfflineSnapshot renderedAt={new Date().toISOString()} label={t("offline.snapshot", locale)} backLabel={t("offline.snapshotBack", locale)} loadLabel={t("offline.loadLatest", locale)} lang={locale.startsWith("af") ? "af-ZA" : "en-ZA"} />
          {/* Your own saves still on the phone, on the screens they belong to (offline-first, phase 3). */}
          <WaitingHere locale={locale} />
          <ConflictHere locale={locale} />
          {/* Records made offline can be chosen in other forms before they are sent. */}
          <OfflineChoices locale={locale} />
          <Tour steps={tourFor(role)} locale={locale} homePath={homeHref} userId={profile.id} />
          {temporaryContractor ? <TemporaryLoginBanner home={homeHref} locale={locale} /> : null}
          {/* Not while Rapid Rise looks at a customer: the device would be the admin's own. */}
          {supporting ? null : <PushPrompt locale={locale} userId={profile.id} nativeReady={nativePushConfigured()} />}
          {/* The app's first start on a phone: every permission asked at once (26 Dec 2026). */}
          {supporting ? null : <PermissionsIntro locale={locale} userId={profile.id} nativeReady={nativePushConfigured()} />}
        <CheckoutNotice words={{ paid: t("billing.checkoutPaid", locale), pending: t("billing.checkoutPending", locale), failed: t("billing.checkoutFailed", locale) }} />
        <PageTransition>{children}</PageTransition>
        </main>
      </div>

      {/* ---- Mobile bottom tab bar ---- */}
      <nav
        aria-label={appName}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-sand-200/80 bg-surface/85 pb-safe backdrop-blur-xl backdrop-saturate-150 lg:hidden"
      >
        <div className="mx-auto flex h-16 max-w-lg items-stretch gap-0.5 px-1.5">
          {tabItems.map((item) => (
            <NavLink key={item.href} item={item} variant="tab" />
          ))}
          {/* The daily action, report a problem, was nowhere in the chrome. It is
              now a permanent target, not an item buried in "More".
              `?report=1` asks /faults to open its report dialog on arrival.
              5 Dec 2026: a green disc the size of the other tabs pill, not a solid green
              block filling a whole slot; still the one filled shape in the bar. */}
          {!isWorkshop && !isAdmin ? (
            <Link
              href="/faults?report=1"
              className="focus-ring group flex min-h-[56px] min-w-[60px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-2xs font-semibold text-ink"
              aria-label={t("nav.reportProblemLong", locale)}
            >
              <span className="flex h-8 w-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-btn transition-colors group-hover:bg-brand-700 group-active:bg-brand-800">
                <FaultsIcon className="text-lg" />
              </span>
              <span className="w-full truncate text-center leading-none tracking-tight">{t("nav.reportProblem", locale)}</span>
            </Link>
          ) : null}
          <MoreMenu
            label={t("nav.more", locale)}
            title={t("nav.menu", locale)}
            closeLabel={t("ui.close", locale)}
            groups={moreGroups}
            signOutSlot={signOutSlot}
            newLabel={t("nav.moreHasNew", locale)}
          />
        </div>
      </nav>
    </div>
    </UiWordsProvider>
  );
}
