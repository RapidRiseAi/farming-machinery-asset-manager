# The FLEETWISE Android app

Task B6, 19 November 2026. A Capacitor 8 app (`android/`, `capacitor.config.ts`) that opens the
hosted FLEETWISE app and adds what a web page cannot do: record a drive with the screen locked.
Everything else is the same app as in the browser, with the same sign-in and the same
permissions.

## What it does

| Area | In the app | Where |
|---|---|---|
| Opening FLEETWISE | The WebView opens `https://app.fleet-wise.co.za` (`server.url`). With no connection on first open it shows a local "needs a connection" page (`native/www/offline.html`). | `capacitor.config.ts` |
| Recording a drive | "Record my route" on a running drive (Driver activity, the trip's route card) starts the background-geolocation plugin's foreground service of type `location`. A notification shows the whole time. Recording continues with the screen locked or another app in front. It stops when the person taps Stop, when the server answers that the drive ended, the map is off or the business is stopped (409, 404, 402, 403, 400), and on sign-out. | `src/lib/native/recorder.ts`, `src/components/map/route-recorder.tsx` |
| Offline positions | Each drive has its own queue on the phone (localStorage, the person's id on it). Positions are sent every 30 seconds in batches of up to 200, through native HTTP (Android throttles a backgrounded WebView's requests after about five minutes). With no signal they wait, with backoff from 5 seconds up to 5 minutes. A day's worth at most is kept, the same limit the server uses. Signed out (401): the positions are kept until the same person signs in again. | `src/lib/native/position-queue.ts` |
| Gaps | A route is drawn and measured only where positions were recorded. A gap longer than 10 minutes, or a jump over 2 km needing more than 250 km/h, splits it. The distance across a gap is not counted, and a recording with gaps is not used to judge a trip over or under its plan. | `src/lib/map-data.ts` `routeSegments`, `src/lib/limits.ts` |
| Sign-out and another person | Signing out stops recording and deletes every queued position on the phone. When a different person signs in, whatever the last person left is deleted before anything is sent. | `src/components/assistant/sign-out-form.tsx`, `NativeSession` |
| Emailed links | Links to the app's own address (sign-in, invite, password reset) open inside the app once App Links are verified (below). Until then they open in the browser, as now. | `NativeLinks`, `android:autoVerify` |
| Other links | Links to any other site (Google Maps, Waze, Paystack, a supplier) open in the phone's browser or app. This is Capacitor's default. | `server.allowNavigation` left empty |
| Camera and files | File inputs open Android's own picker, which offers the camera. The app holds no camera permission. | Capacitor's WebView |
| Voice notes and spoken commands | The microphone works inside the app (`RECORD_AUDIO`), asked the first time it is used. | manifest |
| Push notifications | Not available in the app. Web push does not reach a WebView, and native push needs a Firebase project, which does not exist. The notification setting says so in the app; email and the in-app bell still work. | `src/components/push/push-toggle.tsx` |
| Back button, rotation | Capacitor's defaults: back goes back in the app's history, and rotation keeps the page. | |
| Permissions (app 1.4.0, 26 Dec 2026) | On the first start after signing in, one screen asks for notifications, location and the microphone at once ("Allow all", or "Choose later" to be asked when a feature needs one, as before). Your account, Phone permissions shows each one's state; "Allow" asks Android while it still asks, and "Turn off/on in phone settings" opens this app's page in the phone's settings (Android never lets an app switch a permission off itself). The camera needs none. The plugin is `FleetwisePermissions`; an older app (1.3.0) is asked through the WebView and the push plugin instead and cannot open the settings page. | `PermissionsPlugin.java`, `src/lib/native/permissions.ts`, `PermissionsIntro`, `PhonePermissions` |

## Decisions and trade-offs

- **The hosted address, not a bundled copy.** Capacitor's documentation says `server.url` is "intended for use with live-reload servers" and "not intended for use in production". FLEETWISE is server-rendered, and its forms post server actions, which cannot be exported as static files (docs/NATIVE_APP_AND_OFFLINE_PLAN.md section 2). So a bundled copy would be a second app. Consequences:
  - The app needs a connection to open.
  - An app update is needed only for native changes. Web changes reach the app on the next open.
  - Google Play may still review the app as a website wrapper. Its native purpose is drive recording.
- **The content security policy stays enforced.** On a WebView that supports document-start scripts, Capacitor adds its bridge outside the page, so the nonce-based policy is untouched and the WebView loads every request itself. On an older WebView, Capacitor would fetch pages itself, insert an inline script and drop the policy header. `android.minWebViewVersion: 100` sends those phones to the error page; the person updates "Android System WebView" from Play.
- **The legacy bridge.** The plugin's README says `android.useLegacyBridge: true` "prevents location updates halting after 5 minutes in the background". The cost is that the bridge is reachable from any frame in the page, not only the main one. The policy's `frame-src` decides which frames can load (today the captcha and the payment pages), and native requests still go only to the app's own address. Revisit if a frame from a new third party is added.
- **No background-location permission.** Recording runs in a foreground service the person starts while the app is open, with only "while in use" location, so `ACCESS_BACKGROUND_LOCATION` is removed from the merged manifest. A locked screen is fine; a drive that was never started is never recorded.
- **Backups off.** `allowBackup="false"` and data extraction rules exclude everything, so a session and queued positions never reach Google's backup or a new phone (POPIA).
- **The package name** `za.co.fleetwise.app` is permanent once published. Founder to confirm before the first upload.

## Build a debug app (local)

Needs Node 22 or later (the repo uses 24), the JDK that ships with Android Studio (`C:\Program Files\Android\Android Studio\jbr`), and the Android SDK (Android Studio installs it; or the command-line tools: platform `android-36`, platform-tools, build-tools 36).

```powershell
pnpm install
pnpm exec cap sync android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew.bat assembleDebug
# android\app\build\outputs\apk\debug\app-debug.apk
```

`CAP_SERVER_URL=https://<preview address> pnpm exec cap sync android` points a test build at a preview deployment (sign-in cookies are per address). `-PappLinkHost=<host>` changes the App Links host for that build.

## Release build and Google Play

Everything here needs the founder: the Google Play developer account (in the business's name, with D-U-N-S number 588248857), the signing key, and a phone.

1. **Upload key.** `keytool -genkeypair -v -keystore fleetwise-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`. Keep the file and both passwords in the password manager, never in the repository. Create `android/keystore.properties` (git-ignored) with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`.
2. **Build the bundle.** `cd android; .\gradlew.bat bundleRelease` gives `app/build/outputs/bundle/release/app-release.aab`. Raise `versionCode` for every upload; `versionName` is what people see.
3. **Play Console, new app.** FLEETWISE; app; free; then upload the bundle to Internal testing first. Turn on Play App Signing (Google keeps the app signing key; yours is the upload key).
4. **App Links.** In Play Console, App integrity, copy the SHA-256 of the **app signing** certificate. Also copy the upload certificate's, for internal builds installed directly. Set both, comma-separated, as `ANDROID_CERT_SHA256` in Vercel Production, then redeploy. Check that `https://app.fleet-wise.co.za/.well-known/assetlinks.json` shows them. On the phone: `adb shell pm verify-app-links --re-verify za.co.fleetwise.app`, wait, then `adb shell pm get-app-links za.co.fleetwise.app` must say `verified`. On Android 15 and later, changes can take up to seven days to reach phones.
5. **Declarations** (Policy, App content):
   - **Foreground service** (`FOREGROUND_SERVICE_LOCATION`, for apps targeting Android 14 and later):
     - Description: "Records the route of a drive the driver starts, while the screen is locked, until they stop it or the drive ends."
     - Impact if deferred or interrupted: the drive's route has a gap; nothing is invented across it.
     - Use case: navigation or ride tracking.
     - A video showing the steps: sign in, open a drive, tap Record my route, see the notification, lock the screen, drive, unlock, tap Stop.
   - **Location permissions:** precise location while in use, for recording drives. Not background location.
   - **Data safety:**
     - Location (precise), collected, linked to the person, for app functionality; shared with nobody.
     - Name, email and phone, for the account.
     - Photos and audio only when the person attaches them.
     - Data is encrypted in transit, and people can ask for deletion (the app's account deletion and the Privacy notice).
   - **Privacy policy:** the app's Privacy page.
   - Content rating questionnaire; target audience adults; no ads.
6. **Prominent disclosure.** The words under "Record my route" (`map.nativeDisclosure`) say what is recorded, that it continues with the screen locked, that a notification shows, and how it stops. They are shown before the tap that brings up Android's location prompt.
7. **Store listing.** Short and full description, icon 512 x 512 (`public/icon-512.png`), feature graphic 1024 x 500, and at least two phone screenshots.

## Updates and versions

Added 28 November 2026. The app has two kinds of update, and they work differently.

**The website (every screen).** The app opens the live site, so a web release reaches every phone by itself. Moving to another screen after a release already loads the new one, because Next.js reloads the page when it sees a newer build. A page left open across a release would otherwise fail on its next form, because every build gives the form actions new ids. `DeployWatch` (`src/components/ui/deploy-watch.tsx`) handles that:
- coming back after a minute or more away, with a newer release live and nothing typed or saving, the page reloads itself;
- otherwise a small bar says FLEETWISE was updated and offers Reload;
- a form that is still sent from an old page gets "FLEETWISE was updated while this screen was open" with a Reload button (`ErrorScreen`), not "something went wrong".

**The app itself (the shell).** Its plugins and Android settings change only with a new build.
- **One source.** The version is in `native/version.json` and nowhere else. `android/app/build.gradle` makes the build number from it: major x 10000 + minor x 100 + patch, so 1.1.0 is build 10100. The Android workflow fails if the built app says anything else. Every app built before 28 November 2026 is 1.0.0, build 1.
- **Rapid Rise sets two versions** at `/admin/app-version` (table `app.native_app_releases`, migration `20261128100000`):
  - **Newest.** An older app is asked to update each time it is opened, with "Update now" and "Not now". "Not now" lasts until the app is next opened: closed and started again, or back in front after 15 minutes away.
  - **Oldest allowed.** An older app shows the same screen with no "Not now", over everything, until it is updated. Raise it only when the site needs something older apps do not have. A drive that is recording keeps recording behind it.
- **The update link.** "Update now" opens it outside the app: the Play Store listing (`https://play.google.com/store/apps/details?id=za.co.fleetwise.app`), or a download page for a test build.
- **Never locked out by a failed check.** With no signal, an unreadable answer or an unreadable version, nobody is asked or blocked. It checks again when the signal returns. The check is `/api/public/app-version` (public, no cookies, the database asked at most every 30 seconds per server). The gate (`src/components/native/update-gate.tsx`) uses only `@capacitor/app`, which every app ever built has, so it works on the oldest one too.

**Releasing a new app build:**
1. Raise `version` in `native/version.json`, for example 1.1.0 to 1.2.0.
2. Build it. The Android workflow's debug build is the test build; the release bundle comes from the founder's machine (above).
3. Publish it: upload it to Play (and wait until the release reaches everyone), or put the test build where the update link points.
4. Then set **Newest** to it at `/admin/app-version`. Raise **Oldest allowed** only if older apps must stop.

**Older apps keep working.** Web code that uses a plugin added after 1.0.0 must check `Capacitor.isPluginAvailable(...)` first and do without it when it is missing, or raise Oldest allowed to the first version that has it.

**Test builds install over each other.** The workflow signs debug builds with a fixed test key (repository secret `ANDROID_TEST_KEYSTORE`, set 28 November 2026). Builds made before then each had their own random key, so a phone with one must uninstall it once before installing a newer test build. A build from Google Play is signed with another key again: going from a test build to the Play build also needs one uninstall.

**The status bar.** From Android 15 an app always draws under the status bar and gesture strip. Capacitor's SystemBars plugin hands their sizes to the page (`insetsHandling: "css"`, `initialViewportFitValueHint: "cover"` in `capacitor.config.ts`), and `globals.css` (`--safe-top`, `--safe-bottom`) keeps every screen, sticky header and dialog clear of them. `NativeSystemBars` keeps the clock and battery icons readable when the app's own theme differs from the phone's.

## Tests on a real phone (not done: needs the founder's phone and the Play account)

Install the debug app (`adb install -r app-debug.apk`), or later the Internal testing build. Then, with a test business on Complete and the map flag on, record each of these:

| Test | Expected |
|---|---|
| Start a drive, tap Record my route, allow location while in use | The notification "Recording your drive" appears; positions arrive (trip route card). |
| Lock the screen, drive 15 minutes, unlock | The route covers the locked time with no gap. |
| Put another app in front for 10 minutes | Same. |
| Deny location at the prompt | "Location is not allowed..." and the Open settings button; nothing recorded. |
| Revoke location in Settings while recording | Recording stops; the page says so on return. |
| Airplane mode for 5 minutes while recording, then back | Positions from the dead zone arrive afterwards; the count of waiting positions goes down. |
| Battery saver on, and the app's battery setting on Restricted | Record whether recording continues. Phone makers differ: some stop foreground services under aggressive saving. Write down make, model and Android version. |
| Stop the drive in the browser while the phone records | The phone stops on its next send ("this drive has ended"). |
| Sign out while recording | The notification goes; signing in as someone else sends nothing of the last person's. |
| Tap a password reset email link (after App Links are verified) | It opens in the app at the reset page. |
| Attach a photo with the camera, record a voice note | Both work. |
| Turn off "Android System WebView" updates on an old phone | Below version 100: the "needs a connection" page. Update the WebView. |

## iPhone

There is no iPhone app. On an iPhone FLEETWISE is the website, or the website added to the home screen (`/install`). Safari stops a page's location when the screen locks or the page is in the background, so a drive is recorded only while the page stays open and in front, and the recorder says so. Web push works for a home-screen app on iOS 16.4 or later. An App Store app that records in the background would be a separate project, with an Apple developer account, and is not promised.

## Not built

- Native push (Firebase Cloud Messaging): needs a Firebase project and the founder's decision.
- (Superseded 5 and 7 December 2026: downloads and printing in the app go through the app's own plugin, `FilesPlugin.java` with `src/lib/native/files.ts`, from app 1.2.0; an older app is told to update. The first version failed every download on the plugin-proxy `then` trap, fixed 7 December.)

## Audit of what the WebView needs (10 December 2026)

The pre-launch audit's second item, read against the app as built: camera and files (Android's picker, no camera permission), microphone (`RECORD_AUDIO`), location (a foreground service the person starts, while-in-use only), downloads and printing (the app's own plugin), links (the app's own address opens inside once App Links are verified, every other site in the browser), the online flag (`ACCESS_NETWORK_STATE` since 1.2.1). Still open, none of them code that can be written alone: **native push** (a Firebase project and the founder's decision; until then email and the in-app bell), **App Links** (`/.well-known/assetlinks.json` needs the Play app signing key's fingerprint, so after the Play account exists), and the **real-phone tests** above.
- A full offline mode for the field screens (docs/NATIVE_APP_AND_OFFLINE_PLAN.md phase 1) is separate from this app.
