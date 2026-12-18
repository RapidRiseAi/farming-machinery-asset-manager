# FleetWise as an installable app that works offline, options and a plan

**Date:** 19 September 2026. **Status:** research and recommendation. Nothing here is built.

**The ask:** a downloadable app with an installation wizard, that works better offline and
syncs reliably when the connection comes back.

**This is a scope change.** `SCOPE.md` §7 says "no app-store builds in v1" and "full offline
mode is explicitly out of scope", and §13 lists store apps and full offline sync as a hard
no. The founder can change that. The decision should be recorded in
`FLEETWISE_FOUNDER_DECISIONS.md` and `SCOPE.md` before a build starts, or the next session
will refuse the work on the scope document's authority. `FLEETWISE_FOUNDER_DECISIONS.md`
#3 already anticipates "Native/Capacitor + on-device models" as a later phase.

---

## 1. What exists today

FleetWise is already an installable PWA with real offline capture. The foundation is sound
and should be extended, not replaced.

| Piece | Where | What it does |
|---|---|---|
| Manifest | `public/manifest.webmanifest` | Standalone display, icons including maskable. Installs to the home screen on Android and iOS, and as a desktop app from Chrome or Edge. |
| Service worker | `public/sw.js` (`fleetwise-v3`) | Network-first navigation with a cached fallback. The role's own pages are pre-warmed (`warm-routes.tsx`), and the cache is dropped when the user or farm changes. Also carries web push. |
| Offline write queue | `src/lib/offline/` | IndexedDB queue, bound to the account, for `log_reading`, `report_fault`, `add_job_line` and `complete_job`. |
| Sync endpoint | `src/app/api/sync/route.ts` | Replays each capture atomically and idempotently, with statuses `applied / duplicate / conflict`. A decreasing meter or a locked job card becomes a conflict, never a silent overwrite. |
| Recovery | `/queue` | Review, download or remove retained rejections and conflicts. |

**What does not work offline:**
- Anything not in those four mutation types, including fuel and pre-start checklists
  (`FEATURE_GAP_REVIEW_2026-09-19.md` §1.3).
- Any page not already cached. Cached pages are HTML snapshots from the last visit, not
  live data.
- Any form that posts a server action.

**Release gate 2** of the 11 September audit, a real Android and iPhone offline trial, has
still not been run.

---

## 2. The constraint that decides everything

The app is **server-rendered**: React Server Components read Supabase on the server, and
forms post server actions. A native app bundle is static files, and Next.js refuses to
export server actions statically ("Server Actions are not supported with static export").
So there are really **two separate projects**:

- **Distribution**: an installer or store listing. It can wrap the existing hosted app
  almost unchanged. It is cheap, but by itself it adds no offline ability. A wrapped app is
  exactly as offline-capable as the PWA inside it.
- **Offline-first**: the screens that must work without signal need their data on the
  device and must render from it. That is a client-side data layer. It is the expensive
  part, and it is the same work whichever wrapper is chosen.

Rebuilding every screen natively would double maintenance for no gain. Billing, reports,
accounting and settings are office work done with signal. Only the **field surfaces** need
offline: driver home, the machine page, QR capture, readings, faults, fuel, pre-start
checks, and a mechanic working a job card.

---

## 3. Options

### 3.1 Distribution: getting an installer or store listing

| Target | How | What the user gets | Notes |
|---|---|---|---|
| **Android, Play Store** | Trusted Web Activity via Bubblewrap / PWABuilder → `.aab` | A real Play Store app. It runs the PWA full-screen in Chrome, with offline exactly as the PWA. | The cheapest real "app". Needs Digital Asset Links on the domain. PWABuilder packages only from its web UI and its service had outages in 2026, so use Bubblewrap from CI instead. |
| **Windows, installer** | (a) **MSIX** via PWABuilder, through the Microsoft Store or sideloaded with App Installer. (b) **Tauri 2**, which bundles a classic **NSIS `setup.exe` wizard** or a **WiX `.msi`**, with an auto-updater plugin. | (a) A modern signed install. (b) The "Next → Next → Install" wizard asked for. | (b) is the literal wizard, but around the hosted web app it is mostly cosmetic unless paired with §3.2. Either way, buy a code-signing certificate or SmartScreen will warn every farmer. |
| **iPhone** | Safari → Add to Home Screen. Web push works for home-screen apps since iOS 16.4. | Near-app behaviour. | An App Store listing that only wraps the website risks rejection under Apple's minimum-functionality rule (4.2). Only pursue iOS native with Phase 3. |
| **macOS** | Chrome/Safari "install", or Tauri. |, | Low demand for a farm fleet tool. |

### 3.2 Offline-first: keeping field data on the device

| Approach | How reads work | How writes work | Fit for FleetWise |
|---|---|---|---|
| **A. Extend F2 with a "field pack"** (custom) | The device pulls the signed-in user's field data **through PostgREST with their own session**, so **RLS stays the only authorisation layer**, including the cost-masked projections. It is stored in IndexedDB (or SQLite under Capacitor). Delta sync uses `updated_at` cursors; soft delete (`deleted_at`) is already everywhere, so deletions sync for free. | The existing idempotent `/api/sync`, extended with more event types. | **Best fit.** It reuses proven code and keeps one source of authorisation (CLAUDE.md: "RLS is the *sole* guarantor"). The cost is building delta pulls per table. |
| **B. PowerSync** | Postgres logical replication → SQLite on the device, partitioned by **Sync Rules**. | The app uploads through its own backend, which can call the existing RPCs as the user. | Mature: JS Web, React Native, Flutter, Kotlin and Swift SDKs are GA. **Capacitor is beta and Tauri alpha.** The catch is that Sync Rules are a **second authorisation layer** to keep in step with RLS, role visibility and cost masking. That is exactly the "screen and engine disagree" risk CLAUDE.md warns about. A hosted service with its own pricing and data-residency questions (POPIA). |
| **C. Electric** | Read-path "shapes" streamed from Postgres. Authorisation is added by proxying shape requests through our own route. | None built in; our own API. | Workable, but still a second authorisation path. Electric announced it is joining Databricks (August 2026), so its roadmap is less certain. |
| **D. Wrapper only** | Whatever the PWA caches. | F2 as today. | Satisfies "downloadable", not "works offline". |

---

## 4. Recommendation

**Phase 0, decide and measure (a few days).**
Record the scope change. Run the audit's release-gate-2 trial on a mid-range Android and an
iPhone to find what actually fails in the field today. Agree the exact list of field
screens that must work offline.

**Phase 1, finish offline in the web app (≈ 2-3 weeks).**
This is where the reliability gain is, and every later phase reuses it.
- Add `log_fuel` and `submit_checklist` (and any other field capture) to the queue.
- Build the **field pack** (option A): a local read model of the user's machines, service
  lines, open faults, checklist templates and job cards. The field screens render from it
  when offline, and it stays fresh through `updated_at` delta pulls.
- Request persistent storage (`navigator.storage.persist()`) so Android does not evict
  it, and use Background Sync where the browser supports it.
- Keep offline writes as **events** (readings, draws, faults, checklist results), not edits
  of shared rows. Events do not conflict, and that is why F2's conflict rules are simple;
  keep it that way.
- Sync status visible on every field screen, as it is for the queue today.

**Phase 2, distribution (≈ 1 week plus store review).**
- **Play Store** listing via Bubblewrap (TWA), built in CI.
- **Windows**: MSIX through the Microsoft Store. If a classic setup wizard matters to the
  buyer, use a **Tauri 2 NSIS installer** with the updater plugin instead. Either way needs
  a code-signing certificate.
- **iPhone**: keep home-screen install, with the existing `/install` page as the guide.

**Phase 3, native field app, only if Phase 1 device tests show the browser is not enough.**
Triggers: storage eviction, no reliable background sync, or camera/voice limits. Then build
a **Capacitor** app of the field screens only, bundling the Phase-1 client and moving the
local store to SQLite. Adopt PowerSync's Capacitor SDK at that point **only if** it has
reached GA and its Sync Rules can be generated from, or tested against, the same visibility
rules as RLS. Otherwise keep option A. **≈ 4-8 weeks.** It brings native push, background
work and an App Store listing that passes review.

---

## 5. Things that must hold on every path

- **POPIA on the device.** The field pack is personal and farm data held on a phone.
  Clear it on sign-out, account switch and farm switch, as the service worker already does
  for cached pages. Never include cost columns a role cannot see: pull through the masked
  projections, not the raw tables.
- **One authorisation source.** Every read runs as the signed-in user, so RLS decides.
  Any sync engine that needs its own rules needs a test that pins them to RLS, on the model
  of `billedUnits` ↔ `billing_billable_units`.
- **Money is never last-writer-wins.** Costs, job-card totals and billing stay online-only
  or go through the locked, audited paths that already exist.
- **Idempotency on every write.** The existing retry key and `duplicate` status are what
  make an automatic retry safe on a dropped connection. Every new mutation type gets them.

---

## 6. Accounts and costs to set up (check current prices at purchase)

- Google Play developer account (one-off fee).
- Windows code-signing certificate (annual), and a Microsoft Store listing if MSIX goes
  through the Store.
- Apple Developer Program (annual). Only needed in Phase 3.
- PowerSync, only if chosen in Phase 3: hosted-plan pricing and data region.

---

## Sources

- Next.js static export limits: <https://nextjs.org/docs/app/guides/static-exports>,
  <https://github.com/vercel/next.js/discussions/67503>
- PowerSync + Supabase: <https://docs.powersync.com/integrations/supabase/guide>;
  SDK maturity: <https://docs.powersync.com/client-sdks/overview>
- Electric writes model: <https://electric-sql.com/docs/guides/writes>;
  comparison and the Databricks news:
  <https://kanopylabs.com/blog/electric-sql-vs-powersync-vs-livestore-local-first>
- PWABuilder Android packaging (TWA via Bubblewrap):
  <https://github.com/pwa-builder/pwabuilder-google-play>; 2026 packaging outage:
  <https://github.com/pwa-builder/PWABuilder/issues/5303>; CLI limits:
  <https://github.com/pwa-builder/pwabuilder/issues/5470>
- Tauri Windows installers and updater: <https://v2.tauri.app/distribute/windows-installer/>,
  <https://v2.tauri.app/plugin/updater/>

---

## Offline-first, the founder's decision (16 December 2026)

"Make sure everything works offline; this should technically be an offline app but also work online
in case they want to use a different device and to keep things synced" (open request 28). AI,
email and WhatsApp need signal by nature; everything else is to work offline: seeing, entering and
saving, office work included. Built in phases, each released when it works:

1. **See everything offline (released 16 Dec).** Besides the menu pages, the service worker keeps a
   copy of every detail screen the person can open: each vehicle, the job cards and problems still
   open or from the last 45 days, a partner's recent documents and clients
   (`/api/offline/routes`, read as the person, so row security decides; at most 600). Warm order:
   the first six menu pages (the phone's tabs), then the detail screens (each re-fetched only when
   its copy is older than 6 hours, at most 80 a warm, oldest first), then the rest of the menu. A
   screen shown from the phone says so, with when it was saved (`OfflineSnapshot`). A copy older
   than 14 days is not shown offline (a lost phone kept away from signal); the sign-in page wipes
   the copies (a phone reported stolen lands there at its next signal).
2. **Save everything offline (released 16 Dec).** `lib/offline/forms.ts` wraps the page's fetch: a
   server action request ("Next-Action" header) that cannot be sent is kept in the IndexedDB queue
   exactly as React encoded it, under the action's stable name from the build manifest
   (`/api/offline/actions`: "src/app/(app)/account/actions.ts#setStartPage", never the per-build
   id), and the page is answered with an empty action result (`KEPT_ANSWER`), so the form settles
   and its dialog closes. The sync loop posts it again as a fetch action with the CURRENT id for that
   name; a `?error=` redirect, a returned `{ error }` or a failure is kept on `/queue` in words. A
   first design read the action id from a `$ACTION_ID_` field, which React writes only when the
   SERVER renders the form: forms in dialogs (most of them) have none.
3. **See your own offline entries (built 17 Dec).** `WaitingHere` lists the person's own saves still on
   the phone on the screens they belong to: the page a save was made on, any page whose address names a
   record the save names (a vehicle, a job card: the uuid is in both), and a field capture's list
   (`belongsHere`). Each shows what was filled in as the screen showed it: when a save is kept, the form
   that sent it is read for its labels and shown values (a select's chosen option, never its id;
   `describeForm`, form-summary.ts). Once sent, the screen reloads and the service worker keeps a fresh
   copy of the pages the save changed (`refresh` message), so offline they no longer show the old values.
   Which saves need signal now is decided by the page and the form too (`data-needs-signal` on signing
   out; the payment, two-step, admin and support pages), because on Vercel the build's action names are
   empty.
4. **Office work offline (built 17 Dec).** Quotes and invoices still in play (draft, sent, accepted,
   part paid, or from the last 45 days) and work requests are kept on the phone, for the business too.
   "New document" takes its lines, so a whole quote or invoice is ONE save, which is what makes one
   possible offline (its draft does not exist until the save arrives, so its page cannot take lines one
   by one). Numbers are given when a document is SENT (20261209170000), so two phones never take one
   number. Every create, send and payment that can run twice runs once per request (`runOnce`; new
   clients and client vehicles added 17 Dec), so a save that reached the server before the signal went
   and is then sent again is applied once. A replay that meets "still saving" waits and tries again; one
   that finds the work already done (already sent, voided, settled) counts as done. Anything else
   FLEETWISE refuses waits on /queue with the reason in words. Not done: a record created offline cannot
   be opened before it syncs (its screen comes from the server), and edits are last-writer-wins.
   Server action ids are stable across releases since `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` was fixed in
   Vercel production (17 Dec), so a save kept before a release is still sent after it.
5. **Two people change the same record (built 17 Dec, afternoon; supersedes "edits are last-writer-wins"
   above).** Every save says when the screen it came from was drawn (`x-fleetwise-seen`: middleware stamps
   each answer, the root layout writes `<meta name="fw-drawn-at">`, a form keeps the time it had when first
   touched, a kept save keeps its own; lib/offline/seen.ts), and the server client passes it to PostgREST.
   A BEFORE UPDATE trigger on 20 tables (`app.edit_review_columns`, 20261217090000) reads the record's
   audit history from that moment, per column: nobody else moved it, the save stands; someone else moved it
   and this form carried back the value its screen showed, theirs stays (this was a silent loss before,
   online too, because every edit form posts every field); both changed it to different values, the first
   stays and the clash waits in `edit_conflicts` for the owner or a manager (a partner's records: its own
   people). A delete over someone else's newer edit is held the same way. /conflicts lists and decides
   (`resolve_edit_conflict`), the record's screen says so (ConflictHere), notices go to the deciders and
   both people. Workflow columns (status, approvals, totals) are not reviewed; a save with no screen time
   (an old page, WhatsApp, the sync route) behaves as before. Job card edits no longer refuse "changed
   meanwhile" when the save carries its time. Not covered: an edit that arrives after someone DELETED the
   record is refused and waits on /queue (the row is gone from the person's view, so nothing can hold it).
6. **Records made offline open and work before they are sent (built 17 Dec, afternoon; supersedes "a record
   created offline cannot be opened" above).** A vehicle, job card, work request, client, client vehicle or
   quote/invoice made with no signal takes the id the phone gave it (the form's request id, the machine
   form's `new_machine_id`, or the intake id: 20261217100000 makes the job card and work request intake
   functions keep it), so it opens at its own address: the service worker serves the kept `/on-phone`
   page there and `LocalRecord` draws it from the queue (what was entered, what was added on the phone).
   On it: change what was typed (same place in the queue), delete it with everything added, add a part or
   labour (job card), add a vehicle (client). New clients, vehicles and client vehicles are offered in other
   forms' pickers marked "not sent yet" (OfflineChoices). Create forms say what they make with
   `data-offline-create` (and `data-offline-id` when the id field is not the request id). The queue is sent
   in order; what was added to a record FLEETWISE refuses waits with it ("waits-for-record"); a problem
   reported offline keeps its capture id until it arrives, then leads to FLEETWISE's id. Only the person who
   made it sees it until it is sent. Not done: a quote made offline cannot take more lines one by one before
   it is sent (its lines go in with it, and "change it" edits the typed fields), and a record made offline
   cannot be edited through its full FLEETWISE screen until it arrives.
   Superseded the same evening: a quote or invoice made offline shows its lines and takes one more or one fewer
   before it is sent (`withLines` rewrites the kept save's own line fields, inserted before React's root row so
   the server reads them). Still true: a record made offline is not edited through its full FLEETWISE screen.

**Weak signal (17 Dec 2026, the founder: "it almost seems like the offline functionality doesnt quite work").**
Airplane mode worked; weak signal did not. On a farm the usual case is a request that goes out and never comes
back, and nothing had a time limit: a tap sat on the grey placeholders for ever, and a fresh load waited for ever
in the service worker. Worse, a Next.js tap waits on the router's fetch-ahead (prefetch) of that link if one is
still under way, so a stuck fetch-ahead made the tap do nothing at all. Now every router request, fetches ahead
included, gives up after 6 s (`lib/offline/screen-wait.ts`; Next.js then loads the screen in full), and the worker
gives a full load 8 s before it hands over the kept copy (1.5 s for a minute once one has missed; the server's late
answer still replaces the copy). A kept copy is marked `<!--fw-kept-->`, so the banner shows even when the phone
says it is online; it asks the server again every 15 s and, when it answers, the copy loads itself afresh (once a
minute at most, never over an open dialog) or offers "Load the latest". Test it with requests HELD, not only
aborted: `ctx.route("**/*", () => {})` (Playwright 1.65 also holds the worker's own fetches).
