import type { Metadata, Viewport } from "next";
import { DM_Sans } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/offline/service-worker-register";
import { NativeBack, NativeLinks, NativeSystemBars } from "@/components/native/native-shell";
import { NativeUpdateGate } from "@/components/native/update-gate";
import { DeployWatch } from "@/components/ui/deploy-watch";
import { deploymentId } from "@/lib/deployment";
import { BOOT_GUARD } from "@/components/ui/boot-guard";
import { BootReady } from "@/components/ui/boot-ready";
import { RouteProgress } from "@/components/ui/route-progress";
import { NoticeHost } from "@/components/ui/notice-host";
import { ClientErrorReporter } from "@/components/ui/client-error-reporter";
import { APP_NAME } from "@/lib/env";
import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { TEXT_SIZE_BOOTSTRAP } from "@/components/preferences/text-size";
import { NONCE_HEADER } from "@/lib/security/csp";
import { DRAWN_HEADER, DRAWN_META } from "@/lib/offline/seen";
import { UiWordsProvider } from "@/components/ui/ui-words";
import { FieldChecks } from "@/components/ui/field-checks";
import { CHECK_WORDS, type CheckWords } from "@/components/ui/check-words";


// The brand's typeface, as on fleet-wise.co.za. next/font downloads it at build time and
// serves it from this app (no request to Google from a farmer's phone), with a metric-
// matched fallback so text does not jump when it arrives.
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Farm machinery & vehicle manager for South African farms.",
  manifest: "/manifest.webmanifest",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  // FLEETWISE Green (Official Colour Palette). Was #166534, while the manifest
  // said #16a34a, stock Tailwind green, a colour in no token file anywhere, so
  // the address bar, the PWA splash and the app were three different greens.
  themeColor: "#00572c",
  width: "device-width",
  initialScale: 1,
  // NO `maximumScale`. It was set to 1, which caps magnification at 1x and stops
  // a farmer spreading to read a serial number in the sun. That is a WCAG 2.1
  // SC 1.4.4 (Level AA) failure, and it applied to every screen in the product.
  // It is usually added to stop iOS zooming on a focused input; the real cure for
  // that is a >=16px font size on inputs, which the kit's `controlBase` already has.

  // Without this, every `env(safe-area-inset-*)` in globals.css resolves to 0px -
  // so `.pb-safe` did nothing in its three call sites and `.h-safe-tabbar` was
  // written and never used. On a phone with gesture navigation the fixed bottom
  // tab bar was sitting under the system gesture strip.
  viewportFit: "cover",
};

/**
 * Applies the stored theme before first paint.
 *
 * Without this a dark-theme user gets a flash of the cream ground on every cold
 * load, because the class can only be set once React has hydrated. Kept to one
 * statement, wrapped so a browser with storage blocked (private mode, or a
 * locked-down farm-office machine) falls through to the OS preference rather
 * than throwing before the app has rendered anything.
 */
const THEME_BOOTSTRAP = `try{var t=localStorage.getItem('fleetwise:theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // `lang` drove screen readers and hyphenation to English on every page of a
  // bilingual product. The device locale (cookie → Accept-Language) is the one signal
  // available this high in the tree; `setLanguage` mirrors a signed-in user's profile
  // choice into the same cookie, so the two agree. Audit bug 2.
  const locale = await deviceLocale();
  // This request's nonce, set by the middleware with the enforced content security policy
  // (lib/security/csp.ts). An inline script without it does not run.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  // When the server drew this page (middleware). A save says which screen it came from, so a value
  // the person never touched cannot undo someone else's newer change (lib/offline/seen.ts).
  const drawnAt = (await headers()).get(DRAWN_HEADER) ?? undefined;
  return (
    <html lang={locale} className={dmSans.variable} suppressHydrationWarning>
      <head>
        {drawnAt ? <meta name={DRAWN_META} content={drawnAt} /> : null}
        {/* Buttons load until they work: marks the page as starting before first paint
            and holds taps on controls until <BootReady/> sees them attached. First, so
            nothing paints or listens before it. See boot-guard.ts. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: BOOT_GUARD }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
        {/* Text size on this device (Your account and preferences), same no-flash
            treatment as the theme: stamped before paint, read by globals.css. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: TEXT_SIZE_BOOTSTRAP }} />
      </head>
      {/* Surfaces come from the semantic tokens so the whole app follows the
          theme without a single component knowing which theme it is in. */}
      <body className="min-h-dvh bg-surface-raised font-sans text-ink antialiased">
        {/* Acknowledges a tap immediately, on every screen including the public QR
            pages, every route here is dynamic, so there is always a wait to cover. */}
        <RouteProgress />
        <UiWordsProvider words={{ kept: t("ui.kept", locale), startOver: t("ui.startOver", locale) }}>{children}</UiWordsProvider>
        <ServiceWorkerRegister />
        <NativeLinks />
        <NativeBack />
        <NativeSystemBars />
        {/* Versions (28 Nov 2026): an open page follows a new release of the site, and the
            Android app asks, or makes, the person update to the app Rapid Rise has published. */}
        <DeployWatch build={deploymentId()} />
        <NativeUpdateGate />
        <BootReady />
        {/* What a failed download or button says (showNotice), on every screen, and a
            report of every uncaught browser error, not only the ones that crash a page. */}
        <NoticeHost closeLabel={t("ui.dismiss", locale)} />
        {/* What a form still needs, under the field itself and in the person's language. */}
        <FieldChecks words={Object.fromEntries(CHECK_WORDS.map((word) => [word, t(`ui.check.${word}`, locale)])) as CheckWords} />
        <ClientErrorReporter />
      </body>
    </html>
  );
}
