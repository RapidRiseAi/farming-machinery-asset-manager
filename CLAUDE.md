# FarmGear, Farm Machinery & Vehicle Manager

Multi-tenant PWA for South African farms to manage machinery: registry, QR codes,
service scheduling, job cards, faults, costs, dashboards, WhatsApp alerts.
**Read [`docs/SCOPE.md`](docs/SCOPE.md) in full before planning any feature**, it is the source of truth.

## Stack
- **Next.js (App Router) PWA** + TypeScript + Tailwind, mobile-first (mid-range Android).
- **Supabase** (Postgres + Auth + Storage) with **row-level security** for multi-tenancy.
- Migrations = plain SQL files in `supabase/migrations/` (Supabase-compatible; also run against a local Postgres for tests).
- Deploy target: Vercel (app) + Supabase cloud. **Functions run in `cdg1` (Paris), beside
  the database in `eu-west-3` (Paris)**, set by `regions` in `vercel.json` (2026-10-10).
  They ran in Vercel's default `iad1` (Washington) until then, so every query crossed the
  Atlantic and a turn of the assistant spent seconds on round trips alone. Keep the two
  together: moving one without the other brings that back.

## Commands
```bash
pnpm install            # install deps
pnpm dev                # run app (needs .env.local, see .env.example)
pnpm build              # production build
pnpm typecheck          # tsc --noEmit
pnpm lint               # next lint
pnpm db:test            # apply migrations + run RLS isolation tests on local Postgres
pnpm db:check           # the same on PGlite when there is no psql; --suite runs them all
pnpm ui:check           # drive Chrome over CDP: do the screens' dialogs actually work?
pnpm voice:check        # hands-free voice mode end to end, with Azure stood in at the websocket
pnpm ready:check        # throttled phone: pages arrive marked as starting, hold taps, let go once they work
```
`pnpm db:test` runs `supabase/tests/run.sh`: it (re)creates a local test DB, loads the
Supabase auth shim, applies every migration in order, then runs the RLS isolation suite.

## Key conventions & decisions
- **Tenancy first.** Every business table carries `farm_id` (denormalized, enforced by composite FKs).
  RLS is the *sole* guarantor of cross-tenant + external-workshop isolation and is proven by tests
  (`supabase/tests/rls_isolation.sql`) before any feature is built on top.
- **RLS model:** app role/farm live in `public.users` (PK = `auth.users.id`). Helper fns in schema `app`
  (`is_rr_admin()`, `accessible_farm_ids()`, `has_farm_access(farm_id)`) drive every policy.
  Workshop staff reach farms via `workshop_links` (status=active). RR admin = cross-tenant (logged).
- **Money** stored as **integer cents, ex-VAT**; `vat_rate` captured. No floats near money.
- **A tap does its work once.** Server-action forms submit through `SubmitButton` (never a raw
  `<button type="submit">`); links to files are `DownloadLink`; async `onClick` work is
  `ActionButton`/`useSingleFlight`; a form that `fetch`es reports its busy state
  (`ReportPending`). Dialogs and menus lock while anything in them saves
  (`pending-guard.tsx`: refs and the DOM, never React state, see its note).
  `interaction-guards.test.ts` fails on a new raw submit or plain file link.
- **A repeatable create, send or payment runs once per request.** Wrap the action in
  `runOnce` and put `<RequestIdInput action="same-name" />` in its form (the guard test
  pairs them). Once the record exists, `work` RETURNS its destination, even a warning one;
  a redirect there releases the claim and a retry creates the record again.
- **A failure is reported and never looks like success.** `?error=${errorCode(error, where)}`,
  never `error.message`; a read whose failure would show as "nothing" goes through
  `must`/`mustAll`; a write before a success message is checked.
- **History is structural:** soft delete (`deleted_at`/`deleted_by`), append-only `audit_log` (trigger),
  job cards lock after approval (trigger blocks edits; history via audit diffs).
- **Public QR flow has ZERO anon DB access.** QR encodes an unguessable per-machine `public_token`;
  the new member QR flow checks active farm membership for reads and inside capture transactions.
  Guests see only a Fleetwise login/signup/marketing gate. See `docs/DRIVER_ACTIVITY.md` for release status.
- **Auth:** email (password + magic-link) + email invites; the new QR workflow requires driver accounts.
  Phone/WhatsApp/SMS auth deferred (WhatsApp Stage 2).
- **i18n from day one:** all UI strings in `src/lib/i18n/en.json` (filled) + `af.json` (keys ready for
  the Week 3 Afrikaans pass). Minimal `t()` helper, no heavy i18n lib (bundle size).
- **A screen shows what IS; a button asks for what is NEW.** Capture forms live in dialogs,
  not on the page. Three choices, and there is no fourth: fields to fill in go in a
  `DialogForm` (with `DialogSection` for a long form's optional groups); the actions for one
  row go in an `ActionMenu`, titled with the row; more detail to READ goes in a
  `Disclosure`. Values are stated with `Fact`/`FactList` rather than rendered inside an
  input box. Do not add a new `<details>` or a hand-rolled dropdown; `pnpm ui:check` puts a
  ceiling on how many form controls a converted screen may show at rest.
- **Out of scope for v1** (Scope §13) is a hard NO: GPS/telemetry, anomaly ML, parts inventory,
  invoicing/accounting, crop/livestock/labour, store apps, full offline sync, >2 languages.
  Founder amendments supersede that original boundary: driver activity and staff-activated,
  separately quoted tracking integrations are approved in `docs/DRIVER_ACTIVITY.md`.

## Current state

**Release update, 2026-12-31:** production is `ed6f0325` (CI green), `20261228130000` to `20261231120000` applied (seventeen):
every screen gone over in shared pieces (`LinkRow`/`RowList`, `NextSteps`, `Standing`, `DialogForm` folds, `KeepWords`), the
calendar by day, saves that never blank or spin (the pnpm patch on Next: its RedirectBoundary and its own React), typed text kept
after a refusal, Excel in and out, and the figures behind them put right (fuel without VAT, commas, tank levels, readings from
checks). Details: `docs/BUILD_LOG.md`, "28 to 31 December 2026".

**Release update, 2026-12-28 (evening):** production was `1de48af5` (CI green), `20261228090000` to `20261228120000` applied: saves
that did nothing within 8 s of a ping fixed (`resubmit`), the phone menu a list again, a km due-soon window, Mark done as a
job card (`record_service_done`), job card parts off the shelf (`job_card_lines.stock_item_id`), a part's page, tasks and
reminders on the calendar (`calendar_tasks`). Details: `docs/BUILD_LOG.md`, "28 December 2026 (evening)".

**Release update, 2026-12-28:** production was `19d1f002` (CI green), no new migration: buttons, not text buttons (the quiet
button a soft grey key, pill tabs, a round Back beside titles, `PageTransition`, the More menu as tiles), parts added several at
once (`createPartsMany`), Plan a route uncluttered, each vehicle's position age on the map (`shortAge`), Fuel and Settings in tabs.
Details: `docs/BUILD_LOG.md`, "28 December 2026".

**Release update, 2026-12-27 (evening):** production was `3ed07e60` (CI green), no new migration: the map is ONE page with buttons
(`map/layout.tsx` holds the map, `MapStage`; panels under /map: Trips, a trip, Vehicles now, History, a drive; `ShowOnMap`/`SheetAt`),
one Map in the menu, Start driving starts Record my route (`track-after-start.ts`), location pages use buttons, not text links.
Details: `docs/BUILD_LOG.md`, "27 December 2026 (evening)".

**Release update, 2026-12-27:** production was `79273b0d` (CI green), no new migration: the map and Plan a route laid out
like a phone's maps app (`MapScreen`: the map fills a phone's screen, a sheet at the bottom holds the rest, `sheetCoverPx` keeps
what is fitted above it; on a laptop a panel), trips read A to B (`RouteLine`), one segmented switch (`components/ui/segmented.ts`).
Details: `docs/BUILD_LOG.md`, "27 December 2026".

**Release update, 2026-12-26 (afternoon):** production was `bb676330` (CI green), no new migration: the map holds everything on
the road (`MapHub`: vehicles named where last heard from, routes, Plan a route) and one "Your driving" card (`DriveHub`) on the
map, the driver home and Driver activity. Details: `docs/BUILD_LOG.md`, "26 December 2026 (afternoon)".

**Release update, 2026-12-26:** production was `0ceb7797` (CI green), no new migration: app 1.4.0 asks for every permission on
the first start (`FleetwisePermissions`, Your account, Phone permissions), Plan a route (`/routes`) laid out like a navigation
app, a phone's original photo read to its picture and checked on the phone before a fault is saved. Details:
`docs/BUILD_LOG.md`, "26 December 2026".

**Release update, 2026-12-18 (evening):** production was `a9833262` (CI green; the checks shipped in `c7d96159`; a refused live checkout now reaches Sentry), `20261218130000` applied: records that
are right alone but wrong together are FLAGGED, never refused (`record_flags`: a tank crossing zero or capacity, the same
thing recorded twice by made time, a meter jump, a draw over the vehicle's tank, a dip off the book; /conflicts "Flagged
for a look"), and "See every vehicle" lets a driver log on every vehicle online and offline. Details: `docs/BUILD_LOG.md`,
"18 December 2026 (evening)".

**Release update, 2026-12-18 (morning):** production was `006e36a3` (CI green), no new migration: the whole release's
code kept on the phone (`/api/public/offline-assets`, `keepBuild`), the person's own screen before background keeping,
no fetch-ahead from the menus, saves that give up only when FLEETWISE cannot be reached. The local-first rebuild on
PowerSync is on branch `offline/powersync` (`docs/OFFLINE_POWERSYNC.md`), NOT for release until it works perfectly.
Details: `docs/BUILD_LOG.md`, "18 December 2026".

**Release update, 2026-12-18:** production was `ae573427` (CI green), no new migration: offline on weak signal
(every screen request gives up in time and the kept copy shows; proven live with requests held), a dropped connection
no longer reported as a fault (Sentry FLEET-WISE-M). Details: `docs/BUILD_LOG.md`, "17 December 2026 (late night, 2)".

**Release update, 2026-12-17 (late night):** production was `8c61bb60` (CI green), `20261217120000` applied: Done-For-You
has NO minimums (custom packages: any price above R0, from one space; the floor functions are dropped). Details:
`docs/BUILD_LOG.md`, "17 December 2026 (late night)".

**Release update, 2026-12-17 (night):** production was `c85f3fe2` (CI green), `20261217110000` applied: Done-For-You
is quoted from R100 a space a month (was R170), matching the website. Details: `docs/BUILD_LOG.md`, "17 December 2026 (night)".

**Release update, 2026-12-17 (evening):** production was `43231b57` (CI green), no new migration: Sentry is
connected (the Sentry MCP) and every open issue was fixed or resolved with its cause; "ask the manual" released
(text PDFs read free with `unpdf`, scans by the AI reader in the hold); `ANDROID_CERT_SHA256` set (test key);
lines on a quote made offline. Details: `docs/BUILD_LOG.md`, "17 December 2026 (evening)".

**Release update, 2026-12-17 (afternoon):** production was `52358c87` (CI green), migrations `20261217090000` and
`20261217100000` applied: two people changing the same record never silently undo each other (a clash waits
on /conflicts for the owner or a manager; new editable tables go in `app.edit_review_columns`), and records made
offline open and work on the phone before they are sent (`/on-phone`). Details: `docs/BUILD_LOG.md`, "17 December 2026 (afternoon)".

**Release update, 2026-12-17:** production is `2525584b` (CI green), no new migration: offline-first phases 3
and 4 (your waiting saves shown on their screens, `WaitingHere`; quotes and invoices with their lines in one save,
office records kept offline) and server action ids stable across releases (`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`
fixed in Vercel production). Details: `docs/BUILD_LOG.md`, "17 December 2026".

**Release update, 2026-12-16 (night):** production is `73c546ca` (CI green), every migration through
`20261216160000` applied: offline-first phase 2, every save works offline (`lib/offline/forms.ts`;
Vercel trims each function's action manifest, so saves replay with the id they were made with), staff chat
delivered ticks. CI pulls Postgres from `public.ecr.aws` (Docker Hub refused anonymous pulls).

**Release update, 2026-12-16 (late):** production is `31aa856f` (CI green), every migration through
`20261216150000` applied: owners decide WhatsApp's length (any, or no end at their own risk) and the
team's longest; offline-first phase 1, every screen a person can open kept on the phone
(docs/NATIVE_APP_AND_OFFLINE_PLAN.md, "Offline-first"). Details: `docs/BUILD_LOG.md`, "16 December 2026 (late)".

**Release update, 2026-12-16 (evening):** production is `00f0645a` (CI green), every migration
through `20261216140000` applied (people choose how long WhatsApp may answer; conversations own the
phone's top bar, `TopBarSlot`): partners write checklists a business accepts (`20261216110000`), the
WhatsApp assistant a month per OK on real accounts and 12 hours on test ones, with "report my phone lost or
stolen" (`20261216120000`), a reading below the meter named even with a future date (`20261216130000`), the
chat and assistant bars fixed. EstiaanTTG and Social Sprint Studios are now test businesses (Paystack test
lane). Details: `docs/BUILD_LOG.md`, "16 December 2026 (evening)".

**Release update, 2026-12-16 (afternoon):** production is `5979b196` (CI green), every migration
through `20261216100000` applied: WhatsApp photos readable (`20261216090000`: the RESTRICTIVE storage
rule `app.storage_cost_visible` refused a `whatsapp/` folder; prove storage fixes by reading the object
as the person), fault pages `/faults/[id]`, WhatsApp lists of all machines, the assistant and staff chat
laid out as ChatGPT and WhatsApp (read ticks), fuel and parts as action tiles. Details: `docs/BUILD_LOG.md`,
"16 December 2026 (afternoon)".

**Release update, 2026-12-16:** production is `6f856f50` (CI green), every migration through
`20261214090000` applied: Codex's Paystack test signup with the review fixes (Admin, Billing, Paystack
test signup; only enrolled test businesses use the test key, real ones only the live key). **Production's
`PAYSTACK_SECRET_KEY` is a TEST key** (every webhook event so far is test), so real businesses cannot
start a checkout until it holds the live key; put the test key in `PAYSTACK_TEST_SECRET_KEY` FIRST.
EstiaanTTG (renews 27 Dec) and Social Sprint Studios paid only with test cards.

**Release update, 2026-12-15:** production is `a84f2e1e` (CI green), every migration through
`20261215091000` applied. It carries the founder's 12 Dec requests (open request 24):
assistant chats (`20261212100000`), document reading (flag released), parts and fuel by kind of
action, WhatsApp buttons, read ticks and typing, push that wakes a sleeping phone, WhatsApp photos on
job cards (`20261212090000`); every flag released except `manual_questions`. Main also carries
Codex's Done-for-You quotes (13 Dec, `20261213192940`). Details: `docs/BUILD_LOG.md`, "12 to 15 December 2026".

**Release update, 2026-12-11:** production is `adba0fee` (CI green), every migration through
`20261211130000` applied: phone notifications that work (Web Push card and test, Android app push
ready for Firebase: `FCM_SERVICE_ACCOUNT_JSON` in Vercel and `GOOGLE_SERVICES_JSON` in GitHub, app
1.3.0), In use or Available, kit ready, diesel moved between tanks, a failed check that opens a job
card. Details: `docs/BUILD_LOG.md`, "11 December 2026".

**Release update, 2026-12-10 (evening):** production is `c5e20113` (CI `48596914566` green), every
migration through `20261210130000` applied: Tips from FLEETWISE (customer nudges, four kinds, each a
feature flag `nudge_<kind>` still in testing; `/admin/nudges`) and alerts delivered every minute
(pg_cron `fleetwise-notify-minute`, on). Details: `docs/BUILD_LOG.md`, "10 December 2026 (evening)".

**Release update, 2026-12-10:** production was `f7007387` (CI `48501592674` green), every
migration through `20261210100000` applied: view as a customer (look-only support visits, a
read-only partner view, the privacy notice says so), filling in a checklist from Checklists and
the driver home, a screenshot with an idea, and referrals (`/r/<code>`, `/refer`, 10% off one
bill, `TERMS_VERSION` 2026-12-10). Details: `docs/BUILD_LOG.md`, "10 December 2026".

**Release update, 2026-12-09 (night):** production was `9d39505` (CI `48352234655` green), every
migration through `20261209240000` applied: ideas and problems (`/ideas`, `/admin/ideas`), truthful
admin activity and sign-in figures, the business and system health on the admin home,
announcements (`/admin/announcements`, `/whats-new`), `/admin/security`; workers run only when the
founder asks (`docs/ops/WORKERS.md`). Details: `docs/BUILD_LOG.md`, "9 December 2026 (evening)".

**Release update, 2026-12-09 (evening):** production was `884305c` (CI `48289630095` green), every
migration through `20261209190000` applied: documents numbered when sent (no gaps), payments and
credit notes settle an invoice, trading names on client lists, schedules name a client vehicle,
test partners left out of the partner admin totals. Details: `docs/BUILD_LOG.md`, "9 December 2026
(late morning)".

**Release update, 2026-12-09 (afternoon):** production was `b978d59` (CI `48280754549` green),
every migration through `20261209160000` applied: a stale screen reloads itself after a release,
a work request's job card starts with the accepted quote's lines and its contractor can read
them (`app.own_job_card`), an invoice says what is owed after credit and debit notes, and
reminders count notes. Details: `docs/BUILD_LOG.md`, "9 December 2026 (late morning)".

**Release update, 2026-12-09 (morning):** production was `e63e4ee` (CI `48243881623` green), every
migration through `20261209130000` applied: partner documents for customers not on FLEETWISE,
the partner's client book as a CRM (money, documents, jobs, search, vehicles on documents, a
client belongs to one partner), partner notices, draft lines editable. A populated test partner
(Agri Trek Malmesbury, `therandomneon+demo-partner`) stays beside the Rivierplaas test farm.
Details: `docs/BUILD_LOG.md`, "9 December 2026".

**Release update, 2026-12-08:** production was `de35645` (CI `48139453912` green), every
migration through `20261208230000` applied: partner access that ends, client view pages,
suggested FLEETWISE partners, the partner notices and "Ask for more time". Details and what
was measured live: `docs/BUILD_LOG.md`, "8 December 2026 (afternoon)". The paragraphs below
are older snapshots.

**Release update, 2026-10-16:** production runtime is `c9e4fe4`, including the WhatsApp
text pilot and dedicated scheduler authentication; CI `38875082906` passed and Vercel
reported Ready. The minute scheduler is active and HTTP-verified. The production flag
is set to 1 for the next deployment and founder linking/live delivery remain untested.
See `docs/WHATSAPP.md`. The older October 5 validation snapshot below is historical.

**Phase: live in production on Vercel (`main`).** The app code in production is `240578d`
(2026-10-05): AI and voice usage release A (`f3ddce2`: every paid AI call and stretch of
voice held and settled into a per-farm, per-person ledger; owner limits; AI on by default
behind a notice; a farm's own OpenAI key called at OpenAI directly; failure detection;
`docs/AI_USAGE.md`), Codex's driver activity, member QR and quoted hardware activation
(`849725c`, `docs/DRIVER_ACTIVITY.md`), and release fixes (`240578d`: Enter on /login signs
in instead of sending a reset email; the driver migration's probe), on top of "buttons load
until they work" (`d9f701f`). Vercel Production reported Ready for that SHA and CI passed.
Against the live URL: `ready:check` passes on every page (taps held until React is attached,
/login included), `voice:check` 43/43 (Azure faked), `ui:check` passes (12 dialog screens
including /settings/ai; 55 routes at 360px and 1024px including /driver/activity),
`scripts/check_driver_http.mjs` passes, Enter on /login signs in, and the real speech-token
path behaves (no app version: 409 and no hold; the current app: a token with its voice
session; a zero final report settles it at R0, a second report gets 410). NOT exercised on
the live site: a real AI hearing or AI answer (Gateway credit), a farm linking its own key
(`AI_KEY_SECRET` unset), invoicing (release B), hands-free on a phone, driver activity that
writes (start, arrive, depart, finish) and member QR capture on a phone, and saving through
forms end to end.

**Schema and app are level.** All 191 migrations are applied to the live database; the
three of this release (`20261003142805`, `20261004095000`, `20261004100000`) went in on
2026-10-05 immediately before the push, and every probe answers true
(`node scripts/apply_pending.mjs --dry` reports nothing pending).
Billing is live and has taken a real payment; email sends via Resend.
`supabase/tests/deploy_compatibility.sql` pins every call shape the DEPLOYED build makes,
so a migration that drops a function signature is caught before it breaks the live site.
Run `node scripts/migrate_check.mjs --suite` (plain `db:check` does not run the SQL
suites) before applying anything ahead of a deploy.

**The product has been clicked through.** `node scripts/click_through.mjs` signs in as a
throwaway owner, walks twenty-two screens and writes through RLS. It needs the app running
(`npx next start -p 3111`) and a `.env.local`.

The full build history, ~55 session entries, oldest first, is in
[`docs/BUILD_LOG.md`](docs/BUILD_LOG.md). **Read it on demand, not by default**; grep it by
migration number (`0481`), commit (`bcbd39c`) or feature code (`F14`). Per-feature status
lives in [`docs/FLEETWISE_STATUS_CHECKLIST.md`](docs/FLEETWISE_STATUS_CHECKLIST.md).

### Open, founder only
- **AI help is on by default, metered, and invoiced since 2026-10-09** on each farm's own
  billing date (`20261010090000`, `20261011090000`; start date on `/admin/ai`;
  docs/AI_USAGE.md). Before real users join: sign the data agreements with Vercel, Microsoft
  and OpenAI (the basis is service necessity, so the transfer rests on them); set `AI_KEY_SECRET` (32 random bytes, base64, Sensitive) before any farm
  links a key, the SAME value on every deployment that shares the database (a Preview with
  its own refuses every farm's key); optionally `AI_ALERT_EMAIL`. The AI Gateway is on the
  free tier (5 requests a minute per model, $4.85 of free credit on 2026-10-05): add credits.
  Production's `LLM_MODEL` is `openai/gpt-5.4-mini`, which the free tier REFUSES ("Free tier
  users do not have access to this model"), so AI answers run on the fallback
  (`openai/gpt-4.1-mini`) until credit is added or `LLM_MODEL` names a free-tier model; an
  open `gateway_auth` event on /admin/ai says so. Vercel Hobby refuses
  zero-data-retention routing and is for non-commercial use; after an upgrade set
  `ASSISTANT_TRANSCRIBE_ZDR=1`. A rollback past `240578d` is not clean once people have
  seen the AI notice: roll forward (docs/AI_USAGE.md, "Releasing and rolling back").
- **Since `058ce7e` (2026-10-08) the assistant's AI reads the farm** (`src/lib/assistant/agent.ts`,
  docs/AI_USAGE.md "The assistant reads the farm"). Every question that reaches it first
  pays a refused `gpt-5.4-mini` call (about a second, R0) before the fallback answers: set
  `LLM_MODEL=openai/gpt-4.1-mini` until Gateway credit is added. The notice now names farm
  records, evidence `ai-on-default-v2` (`20261008090000` reset v1 acknowledgements): do not
  roll the code back past it, roll forward. The click-through farm holds labelled
  "Assistant eval" fuel, cost, fault and service rows for testing it.
- **WhatsApp** text pilot activation is in progress with production `WHATSAPP_ENABLED=1`.
  It reuses `runAssistantTurn`. Meta publishing, templates and webhook field setup are
  confirmed by screenshots; the minute scheduler is active. The WABA subscription toggle
  and real-phone linking/messages still need verification (`docs/WHATSAPP.md`).
  Use `C:/projects/.fleetwise-whatsapp-launch` for follow-up work; the original checkout
  still holds the preserved older uncommitted WhatsApp work and must not be deployed.
- **Production configuration still missing (read from Vercel on 2026-10-05):** `SENTRY_DSN`
  (no error monitoring: `captureError` only logs), `AI_KEY_SECRET`, `AI_ALERT_EMAIL`,
  `SUPPORT_WEBHOOK_URL` and `SUPPORT_WEBHOOK_SECRET`. Push and notification email need an
  external scheduler calling `/api/push/send` every minute with the cron bearer secret
  (docs/CRON.md): none is set up, so they go out only in the nightly pass (at most 25).
  Superseded 2026-12-10: the database calls it every minute (pg_cron `fleetwise-notify-minute`,
  `20261210130000`); `SENTRY_DSN` has been set since November.
- **Drivers now need accounts** (Codex's release, `docs/DRIVER_ACTIVITY.md`): a QR scan by
  a guest shows a login gate, not anonymous capture. Invite anyone who used anonymous QR
  capture. Hardware tracking is a quoted, staff-activated service; no provider is connected.
- **The Azure Speech resource refuses parallel recognitions**, so two people talking at
  once collide (seen as "number of parallel requests exceeded"). Move it to S0.
- **Decided 2026-10-26, built 2026-10-29:** seven days' grace after a missed payment, then the farm is suspended (pay and download only) until paid (`access_grace_days`, docs/BILLING.md §11). `lapsed_grace_days` is no longer read by the gate (a cancelled subscription closes when its paid period ends).
- **`src/lib/legal.ts` needs a lawyer's read**, then bump `TERMS_VERSION`.
- **Confirm `NEXT_PUBLIC_SITE_URL` is set in Vercel Production.** Every checkout callback is
  built from it and it cannot be read from outside. (`RESEND_API_KEY`/`EMAIL_FROM` are
  confirmed set, email has sent.)
- **Decide what a part-refund means for a period already supplied.** This blocks the SaaS
  negative-payment model; the partner side already has one at `0422`.
- **Superseded 2026-12-12:** SCOPE §12 and §13 now record the real boundary (founder decision 6).
  ~~**`SCOPE.md` §13 no longer matches the product.**~~ Parts and accounting shipped, and store
  apps plus offline sync are now requested. Record the real boundary before building
  `docs/NATIVE_APP_AND_OFFLINE_PLAN.md` or the gaps in
  `docs/FEATURE_GAP_REVIEW_2026-09-19.md`.

### Open, needs a browser or a throwaway farm
- **Hands-free voice mode has never run on a real phone.** `pnpm voice:check` proves the
  loop in Chrome against a stand-in Azure. Whether iOS Safari plays the replies (the audio
  unlock) and returns sound to the speaker after the mic closes, and how well Azure really
  hears mixed Afrikaans and English, need a person on the live site.
- **The service worker used to slow pages down more with every load (B12, fixed 2026-10-15).**
  Every load asked it to "warm" every screen in the menu and it refetched all of them each
  time; it also cached and re-served Next's own page data (RSC) for every menu link. A few
  reloads stacked those up: twelve loads in one tab went from 26 s to 57 s before the page
  came alive, flat with the worker bypassed. Warming is now one run at a time, at most every
  30 minutes (in the worker and in the page), at low priority, and RSC requests skip the
  worker: twelve loads stay at 2 to 3 s, alive within 0.4 s of arriving, the same as
  bypassed. `node scripts/sw_check.mjs` measures it (sign-in as the click-through owner,
  worker in control, `--bypass` for the baseline; a route that redirects shows as "?").
  `ui:check` still bypasses the worker, as it measures the app. A real phone relaunching the
  installed app is still worth one look.
- A real Paystack **decline** has never happened (test mode accepts every valid stored authorization).
- `changeOwnPlan` / `changeVehicleSlots` are rendered and verified wired but **never
  pressed**, they write to the demo farm's ledger, and an upgrade raises a proration
  invoice that cannot then be cleanly removed. Their arithmetic is proven in SQL inside
  rolled-back transactions. Both now go through a priced review step first, so the number
  is on screen before anything commits.
- **A throwaway farm sits on the live database.** `f0000000-...-fa01`, "Click-through Test
  Farm", with an owner, two machines and a job card, created by `scripts/seed_test_farm.mjs`
  so the screens could be walked. `node scripts/seed_test_farm.mjs --remove` deletes exactly
  what it made, by id.
- **Decided 2026-12-12:** no Founding Farmer offer at launch; deals are per business (Rapid Rise
  sets the subscription discount). ~~**`billing_promo_codes` ships empty and no Founding Farmer code exists.**~~ The engine can
  give the rate `SCOPE.md` §12 promises; how many places and at what rate is a decision
  nobody has made. Inventing one would be inventing a price.

### By design, not gaps
- A refund or dispute **opens a support case and moves nothing in the ledger.** Money goes
  back only when a person decides, case by case (`docs/BILLING.md` §11b). A mid-cycle
  downgrade and a cancellation are not refunds and already work unaided.
- **Support cases are worked in the Fleet Wise admin** (`/admin/support`, 2026-10-28), the
  system of record by founder default. `SUPPORT_WEBHOOK_URL` is an optional copy and stays unset.
- **Paystack has no collections cap for this account.** Rapid Rise AI is a Registered
  Business, approved, live, ZAR payouts to a Capitec Business account. Every cap figure in
  the build log (R80 000, ZAR 1 000 000) is wrong for this account.

## Hard-won rules

Each of these cost a debugging session. They are here rather than in the log because they
will bite again.

**Verification**
- **Count objects, not migrations** (`docs/SCHEMA_DRIFT.md`), and inventory the *calling*
  side too. Check every `.rpc("…")` name in the app against `pg_proc` on the live database.
- **A screen and the engine can disagree about the same number.** `/billing` estimated from
  the COUNTED fleet while the generator billed `coalesce(asset_quota, counted)`, and quoted
  a production farm R0,00 against a real R750,00 invoice. When a figure exists in SQL and in
  TypeScript, the TS one mirrors the SQL by name (`billedUnits` ↔ `billing_billable_units`)
  and a test pins them together. Check the *arithmetic inputs*, not just the formula.
- **A paged API default is a bug that waits for growth.** `listUsers()` returns fifty rows;
  the sign-up duplicate check would have begun turning real customers away at the 51st user
  and never failed a test. Any list call without an explicit page size is a latent ceiling.
- **A suite that fails early HIDES every assertion after it.** `atomic_offline_capture.sql`
  fails on PGlite on the stubbed `digest()`, so `db:check` reported that and nothing else,
  while four validations dropped from the offline reading path sat unasserted behind it
  until CI ran the suite on real Postgres. When a suite is known-red locally, the
  assertions past the failure point are NOT covered: give them a suite that runs.
- **`pnpm db:check`** applies every migration and suite to PGlite (fresh database per suite)
  when there is no psql. Four non-billing suites fail there on a stubbed `digest()`, run it
  on a clean checkout before blaming your change for a failure.
- **CI runs every suite in ONE database, one after another; `db:check` gives each its own.**
  A check over the whole table (`exists (... where template = 'x')`) passes on PGlite and fails
  on CI on rows an earlier suite left behind, and the CI run then stops, so every suite after
  it goes unrun. Scope every assertion to the suite's own fixture ids, and give each suite its
  own id prefix (8 Dec 2026, `work_request_partner_notice.sql`).
- **Three test layers all miss reachability.** The TS tests mock the Supabase client, so they
  assert *arguments* and never whether a function exists; `db:test` does not call the
  database the way the app does; the build only compiles a string. **`pnpm ui:check` is the
  fourth layer**: it drives real Chrome, so it can see what a harness that reads HTML
  cannot. Every capture form now lives behind a dialog, and a dialog is client state, so
  the trigger is all the HTML shows. It caught both bugs below. It now walks 53 routes at
  360px and 1024px, the full owner-reachable inventory.
- **A plain function re-exported from a `"use client"` module is a CLIENT REFERENCE**, not a
  function. A Server Component may render it or pass it as a prop; calling it throws
  "Attempted to call X() from the server". `tsc` and `next build` both pass, because the
  types are right. `menuItemClass` lives in `menu-item.ts` with no `"use client"` for this
  reason and must never be re-exported from `action-menu.tsx` again. The nasty part: the
  same bad import on `/incidents` passed every gate, because its one call sits behind
  `r.job_card_id` and the test farm's incident has no job card.
- **An enabled button is not a working button until the page has started.** The server
  renders every control looking ready and React attaches seconds later on a phone; a tap in
  between used to vanish. `src/components/ui/boot-guard.ts` puts `data-booting` on `<html>`
  before paint, which pulses every JS-dependent control and holds taps on the ones React has
  not attached yet, plus native submits of forms it does not own yet (GET forms and links go
  through); `<BootReady/>` takes it off once the document has fully arrived AND every control
  the server sent is attached (then a 4 s cap, 12 s overall, active time only), and the guard
  lets go by itself if React never starts. Browser checks wait for the mark to clear before
  tapping, and `pnpm ready:check` proves the whole thing on a throttled phone. A native
  control whose real behaviour is JavaScript (a select that acts in onChange, a link whose
  onClick must run) opts in with `data-needs-js`. A new kind of clickable control (a new
  `role`) goes into `BOOT_CONTROL_SELECTORS` AND its copy in `globals.css`; a test keeps the
  two equal.
- **`app.effective_farm_role(user, farm)` answers only for the signed-in caller.** It returns
  null unless `auth.uid()` is that user, and the service role may not execute it, so a
  server acting for someone, or an owner asking about an employee, always gets null. The AI
  ledger has its own `app.ai_member_role` for that reason; do the same rather than loosening it.
- **Any function that touches a billing table must be declared in `billing_subscription.sql`'s
  lockdown sweep** (`v_app_fns`), with the grants it checks: none to PUBLIC, anon or
  `authenticated`, none directly to the service role. The sweep finds undeclared ones by
  source text, which is how the AI ledger's reads of `billing_settings` were caught.
- **Never send a farm's own provider key through the AI Gateway's request-scoped BYOK.** The
  Gateway documents that a request whose own credentials fail "may still fall back to use
  system credentials" (and zero data retention skips such keys): the farm's use then runs on
  our account with no hold, no bill and no limit while the ledger says the farm paid. Call
  the provider directly with its own AI SDK package (`lib/ai-usage/openai-direct.ts`).
- **An Azure Speech token works on the whole Speech resource, so none is issued without a
  held voice session.** The speech-token route opens one per token; an app that never
  reports (an installed copy of an older build) is billed each token's whole session. A
  check-only gate ("may this farm have voice?") let any client that skipped the meter use
  Azure unmetered.
- **OpenAI answers an exhausted account with 429 `insufficient_quota`.** Classify quota
  (the error body's `type`/`code`) before rate limits, or a farm's dead key reads as a burst.
- **A dialog that saves and closes needs `DialogActions`.** Server actions here end in
  `redirect()`, which is a soft navigation: the client component keeps its state, so a
  hand-rolled dialog stays open over the row it just wrote. `DialogActions` watches
  `useFormStatus()` for the pending edge.
- **Save-and-restore of one global is a race as soon as there are two of anything.**
  `Overlay` snapshotted `document.body.style.overflow` per overlay; with a menu and a
  dialog open, the last restore won and left the page unscrollable. Count instead: first
  to open locks, last to close restores.
- **A phone can be too narrow WITHOUT anything overflowing.** When content cannot fit,
  Chrome widens the layout viewport to the content's minimum instead of scrolling, and
  the page renders zoomed out: no scrollbar, nothing to notice, just smaller text.
  `/reports/assets` sat at 442px because three money tiles shared a hard `grid-cols-3`
  and `rands` joins thousands with U+00A0, so "R1 500 000,00" is one unbreakable ~200px
  token. `ui:check` asserts BOTH `scrollWidth > innerWidth` and `innerWidth > 360`.
- **Check 1024px as well as 360px.** It is the narrowest width at which `lg:` applies, so
  it is where a layout only ever seen at 1280 shows its seams. A `<Table stacked>` is
  cards below `lg` and a real table above it, and shipping it without the scroll wrapper
  pushed `/team` to 1112px on a 13-inch laptop.
- **Speech cannot start from this machine, and `vercel env pull` will not fix it.**
  `AZURE_SPEECH_*` and `LLM_MODEL` are Vercel *Sensitive* variables: a pull writes
  `[SENSITIVE]`, which is where `.env.local`'s placeholders came from. Do not chase a local
  voice failure as a code bug. `pnpm voice:check` stands in for Azure; for REAL
  recognition, sign in as the click-through owner and take a token from the live
  `/api/assistant/speech-token`, and use a pulled development `VERCEL_OIDC_TOKEN` (12 hours)
  for the AI Gateway, from a scratch folder, never the repo.
- **A migration without a probe in `scripts/apply_pending.mjs` is skipped as "assumed
  applied".** The three job-card migrations had none, so the dry run said "Nothing pending"
  against a live database that had none of their objects, and the release would have shipped
  a build reading columns that did not exist. Every new migration gets a probe naming an
  object only it creates; confirm `--dry` lists it before applying or pushing.
- **A gate run on one English, near-empty fixture is a claim about that fixture.** `ui:check`
  passed all 53 routes at 360px while six pages rendered zoomed out for the demo personas:
  every Afrikaans page (the bell label "Kennisgewings" could not shrink), `/incidents` with
  real money values, and a contractor's DRAFT document. Long translations and real data are
  where width breaks; measure with an Afrikaans persona and a populated farm before calling a
  screen phone-safe.
- **A lint rule dies in one of two ways, and both happened to `kit-button` in one hour.**
  It matched the element and the class on ONE line, so it missed every real case (JSX puts
  `<Link` on 61 and its class on 63); then, broadened, it cried wolf at a brand-filled
  `<span>` badge. A rule over markup must walk to the element that owns the attribute, and
  needs a second discriminator (here, horizontal padding) to tell a button from a tile.
  Mutation-test every rule against the defect it exists for before shipping it.
- **A hand-picked route list in a gate is a coverage CLAIM, not coverage.** `ui:check`
  measured 28 routes at 360px against 82 `page.tsx` files, and the other 54 were not
  covered elsewhere, they were unmeasured, while "the gate is green" stood in for "the
  product fits a phone". Sweeping the rest found `/machines/[id]`, one of the most-used
  screens, rendering zoomed out on every phone. A gate's list is now the INVENTORY minus
  what the credential genuinely cannot open, and what is excluded is named with a reason.
- **To find what forces a too-wide layout, force the document narrow FIRST.** At the
  widened viewport nothing measures over-wide, because everything fits inside the width
  Chrome just granted; the first walk returned zero offenders and said the page was fine.
  Set `documentElement` and `body` to 360px, then walk for elements whose `right` exceeds
  it, leaves before branches.
- **A DETACHED element reports `scrollTop` 0**, and React tears a portal down before the
  effect's destroy runs. So the obvious cleanup, `write(key, el.scrollTop)`, faithfully
  stores 0 every time and the feature looks unimplemented with the code plainly in place.
  Read such a value synchronously in the listener, while the node is still in the
  document. Same family: focusing an element scrolls it into view, so a focus call that
  runs after a scroll restore silently undoes it (`preventScroll`), and a `sticky` child
  is bounded by the scroll container's PADDING box, so `py-2` on the scroller pins every
  heading 8px down. All three were found by instrumenting the browser, not by reading.
- **A client-side navigation preserves component state for free**, so a bug that only
  appears when the DOM is actually remounted cannot be reproduced by clicking around.
  Test the HARD load and the reopened portal too: the sidebar's scroll reset was
  `909 -> 0` on a full document load and `943 -> 0` on every single open of the mobile
  nav sheet, while three probes of ordinary clicking all reported it KEPT.
- **The mutation harness reports false survivors**, it reads migrations from the repo, not
  the copy you just edited. This has happened three times. Confirm a mutation changed what
  actually ran.
- **Prove it by running it**, against production inside a rolled-back transaction, rather
  than asserting it from the code.
- **A health check is blind to whatever its own credential skips.** `/api/health` and the
  watchdog's ping use the service key, issued long ago, so on 7 Dec 2026 they said ok while
  Supabase's API refused every NEW sign-in token (PGRST303). `/api/health/live` signs in as the
  fenced monitor account each time, as a person does; point monitors at that one too.
- **Headless Chrome on Windows will not lay a window out narrower than ~500px.** A "360px"
  measurement taken with `--window-size=360,…` is really 504px. Render inside a fixed-width
  `srcdoc` iframe and read the frame's own `innerWidth`.
- **Render the component and measure it; do not reason about it.** The appearance switch
  changed width by 54px in English and 56px in Afrikaans every time it was pressed, and the
  fix was only provable by rendering old and new markup side by side in a 360px iframe with
  the BUILT css. Rebuild first: a stale `.next/static/css` bundle lacks any Tailwind class
  your change just introduced, and the measurement silently reports the unstyled layout.
- **React strips `name` from a submit button that has a function `formAction`.** It encodes
  the action into that attribute itself and warns "It will get overridden". Any scheme that
  identifies a button by its posted name therefore fails on exactly those buttons, silently.
  Use `useFormStatus().action` for them instead. Found by reading the rendered DOM, not the
  source.
- **CI job logs need repository admin rights.** `git credential fill` supplies the token git
  already uses for pushes, that is how a week of red CI was finally read.

**Postgres and Supabase**
- **PostgREST exposes `public` ONLY.** Every function in schema `app` is unreachable via
  `supabase.rpc()` and resolves to nothing. Public wrappers are required, and suite section
  **(m)** asserts function names *and parameter names*, PostgREST resolves overloads by
  named arguments, so a renamed parameter breaks the call as completely as a deletion.
- **A policy governs what you ask BACK, not only what you write.** `select *` on `machines`
  is `permission denied` for `authenticated`, the cost columns are withheld at the COLUMN
  level (`20260903074350`), so a test or a page that reads `*` fails even where a targeted
  read succeeds. Same family: `.update({deleted_at}).select()` on a soft delete asks
  PostgREST to return the one row the SELECT policy has just been told to hide, so it
  reports zero rows and the action says "not found" about a write that worked. Check
  existence before the write, or do not ask for the row back.
- **`create function` grants EXECUTE to PUBLIC, and `anon` inherits it.** A `grant ... to
  authenticated` does not replace that; every `app.*` helper needs an explicit
  `revoke execute ... from public, anon`. Eight shipped without one on 21/09/2026 and only
  CI caught them: the G11 sweep lives in `rls_isolation.sql`, which runs on real Postgres
  only, so every local gate was green. The same assertion is now in
  `deploy_compatibility.sql`, which `pnpm db:check` runs.
- **`app.require_open_farm` is the payment gate, NOT an access check.** For a caller with no
  access to the business it returns true and leaves membership to the function, and
  `app.whatsapp_scope` answers true for any call that is not from WhatsApp. A SECURITY DEFINER
  function bypasses row security, so its body must check the caller itself; `definer_guard_sweep.sql`
  fails on a callable one that names no recognised check (audit, `docs/audits/2026-12-10-*`).
- **An enum value cannot be added and used in one transaction.** Postgres answers "unsafe
  use of new value", and the migration runner applies one file per transaction. The value
  goes in a file of its own and the code that uses it in the next one (`20260921140000` and
  `141000`).
- **Check the DEPLOYED app before applying a migration that drops a function signature.**
  Vercel serves `origin/main`, which is behind this repo, and PostgREST resolves by
  argument NAME: dropping a signature the live build calls breaks that call for every
  customer until the next deploy. `supabase/tests/deploy_compatibility.sql` pins those call
  shapes, and a defaulted new parameter is what keeps an older call working.
- **A `language sql` function is parsed at CREATE**, so a helper must appear before its
  caller in the same migration file. `check_function_bodies` is on; the failure is at
  `db:check` time and reads like a typo.
- **A date decided in SAST cannot be bounded by `current_date`.** `current_date` is the
  SERVER’s date and Supabase runs UTC, so between 00:00 and 02:00 SAST the two are
  different days. `apply_offline_capture` refused a reading taken at one in the morning as
  being in the future for exactly that reason. Bound a value against today in the SAME
  timezone it was decided in. A behavioural test for it passes at every hour and FAILS only
  during those two, so pair it with one that reads the rule rather than the clock.
- **`min()`/`max()` on text sort by the database's collation.** `C` yields `Agri Diesel`,
  `en_US.UTF-8` yields `agri diesel`. Production and CI are `en_US.UTF-8`. Run the suites
  under both; "deterministic pick" in a comment is not one.

**Environment and deploys**
- **Every build renamed the site's form actions** (Next.js 15) until 2026-12-17, when a fixed
  `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` went into Vercel production (the ids are salted with it; never
  rotate or remove it lightly: every page open and every save kept on a phone would then fail as
  "form changed"). Before that a page left open across a release failed on its next form. `DeployWatch` reloads such a page on return or offers
  Reload; keep it mounted in the root layout. The Android app's own version is
  `native/version.json` only, enforced through `/admin/app-version` (docs/ANDROID.md).
- **React 19 names a server action's form fields `_1_name`** (React 18: `1_name`). Anything that reads a kept
  save's body by field name goes through `fieldName` (lib/offline/waiting-text.ts); a `^\d+_` strip found nothing
  and every test passed, because the tests were written with the old shape (17 Dec 2026). And ORDER matters:
  Next decodes an action body as it streams and builds the form from the fields BEFORE React's root row
  ("0"); a field added to a kept save after that row is silently dropped (`withLines` inserts before it).
- **Weak signal HANGS; it does not fail.** Nothing had a time limit, so on the founder's phone taps sat on
  placeholders for ever, and a Next.js tap WAITS on the router's fetch-ahead of that link, so a stuck prefetch made
  the tap do nothing. Every router request, prefetches included, gives up after 6 s (`lib/offline/screen-wait.ts`)
  and the worker gives a full load 8 s before the kept copy. Test with requests HELD (`ctx.route("**/*", () => {})`),
  not only aborted or `setOffline`. In the worker, take the cache's copy of an answer before the page can read it
  (a reaction registered first): a later `clone()` fails and nothing is kept (17 Dec 2026).
- **Offline needs ALL of the release's code, not the files a screen names.** The app loads code when it is needed (a
  dialog's form, the next screen's own file); kept screens named only their first files, so on weak signal the Log km
  dialog waited for ever on a file never kept and the reading was lost (18 Dec 2026). `/api/public/offline-assets`
  lists the whole release (built with it) and the worker keeps it (`keepBuild`). Test offline by replaying a person's
  real steps with requests held (open a vehicle, signal gone, Log km, tap a tab), not only by loading pages.
- **`requestSubmit()` inside a submit that is still dispatching does nothing.** The standard ignores it on a form
  that is firing its submit: no event, no error. A held submit resubmitted from a promise that resolves at once (a
  cached "can we reach FLEETWISE" answer) ran there, and every offline-capable save made within 8 s of a ping was
  lost for ten days (`lib/offline/capture.ts`, `resubmit`, 28 Dec 2026). Resubmit in a task of its own. And a test
  file under an `[id]` folder is a glob to `node --test`: it is skipped silently, so put it under `src/lib`.
- **Never resolve a promise to a Capacitor plugin.** Its proxy answers every property as a
  native method, `then` included, so `await` throws "X.then() is not implemented on android"
  and only the installed app fails (every download and print, 7 Dec 2026). Box it: `{ plugin }`.
- **The Android app's online flag lies.** Without `ACCESS_NETWORK_STATE` (app 1.2.0) the WebView
  always says online and fires no online/offline events. Send-or-keep asks the server
  (`canReachServer`, `/api/public/ping`); test offline with `setOffline` AND with every request
  failing while `navigator.onLine` stays true.
- **Prove an APK's signing key from the APK** (`scripts/apk_cert_sha256.mjs`), never from
  the step that placed the key: Gradle on the runner ignored `~/.android/debug.keystore`
  and signed with its own key while the workflow said "ok".
- **`vercel pull` cannot decrypt secrets**, it writes the literal string `[SENSITIVE]`,
  which is perfectly truthy. Never presence-check a secret from a pulled env file. That bug
  reported email as configured for weeks while Resend rejected every call.
- **The branch must build on a CLEAN CHECKOUT**, which is what Vercel builds. `pnpm
  typecheck` passing in a working tree that holds another workstream's uncommitted files
  proves nothing.
- **Windows checks files out CRLF**, and that changes migration hashes. Strip CRs before
  comparing against production.
- **A test uuid must be hex.** `m`, `w`, `j` and the rest are not, and Postgres answers
  "invalid input syntax for type uuid", which reads like the row is wrong rather than the
  literal. This has cost three debugging rounds; pick prefixes from `abcdef0-9`.
- **Never commit a credential-shaped literal**, even a deliberately fake one in a test -
  GitHub push protection blocks the push. Assemble it by concatenation; same runtime value,
  no secret-shaped string in the source.
- **Account passwords live in `.env.local` only**: `DEMO_PASSWORD` (the demo personas) and
  `CLICKTHROUGH_PASSWORD` (the click-through owner the check scripts sign in as). Until
  2026-10-14 both were written in scripts, the demo seed and docs of this public repo while
  the accounts existed on production, Rapid Rise's admin among them.
  `src/lib/committed-passwords.test.ts` fails on a password literal in any committed file.
- **Test accounts are fenced off from real ones (20261014120000).** `farms`, `workshops` and
  `users` carry `is_test`. A test account is never Rapid Rise whatever its role says (the
  service-role functions check the mark too), never in a real farm or workshop. Every table
  with both `farm_id` and `workshop_id`, and the person-to-farm rows (accounts, memberships,
  grants, driver credentials, AI limits, report recipients, a job card's mechanic), must be
  test on both sides or real on both (triggers, so every write path); server-written records
  (audit, AI usage, notifications) are exempt by name in the test. Test farms keep to the
  trial AI amount, and the app's mail for them goes only to one bare test address each
  (`sendEmail` requires a `scope`; a refusal is `refused: true`, which callers finish as
  skipped, never retry or alert on). Test inboxes are `app.test_email_inboxes`, not anything a
  test account can type. The real admin is team@rapidriseai.com, with two-step. A NEW table
  with `farm_id` and `workshop_id`, or `farm_id` and `user_id`, must be fenced or exempted on
  purpose: `test_account_fence.sql` fails until it is.
- **"Is this Rapid Rise?" has one answer: the database's.** `getProfile`/`requireProfile`
  never hand the app an `rr_admin` profile that `public.session_is_rapid_rise()` refuses (no
  second factor this session, or a test account); such a session is sent to two-step or to
  /test-account instead. Never decide it from `users.role` read some other way before using
  the service key: that is exactly how a password alone got past B9 until 2026-10-14.

**What people type, and what a page is told**
- **Read a number a person typed with `typedNumber`, `typedQty`, `parseRandsToCents` or `centsOrNothing`, never `Number` or
  `parseFloat`.** People here type "45,5" and "1 250,50": one gives NaN, the other 45. What cannot be read is refused with a
  sentence, never saved as 0 (`line-price`, `discount-unclear`).
- **Never cut a timestamp to its day** (`.slice(0, 10)` is the day in UTC): `localDay`, `todayLocal`. A guard test looks.
- **Read a table that grows with `readAll` or `readByIds`.** `read-all.test.ts` fails on an uncapped read.
- **A form whose first state comes from its props needs a `key` when the same page can hand it another record** (`?draft=`, a
  customer picker). Next keeps the component when only the address changes: "Carry on filling it in" showed an empty checklist.
- **A page is also fetched with nobody looking.** Mark something seen with `<SeenMark>`; "the customer opened it" only through
  `openedByCustomer`, which leaves out link previews and the contractor's own look.
- **Diesel and petrol carry no VAT** (zero-rated): what was paid is what is stored (`20261230100000`).

**Judgement**
- **For anything that lives in someone else's dashboard, check the dashboard.** A note
  records what was true when it was written; a published pricing page describes the default
  tier, not this account. This was wrong twice about the Paystack cap.
- **Never present a fallback as an identification.** The dispute path reports `source` as
  `charged` only when that attempt genuinely used the card, `farm_default` otherwise -
  because the case may end with a person being told their card was used without permission.
- **A checker that cries wolf stops being read.** The first `i18n:keys` gate flagged nine
  legitimate call sites; that gets fixed before the gate ships.
- **A codemod that rewrites punctuation will rewrite a punctuation LITERAL used as data.**
  `dash_sweep.mjs --apply` turned the click-through's own em-dash detector from
  `html.includes("EM")` into `html.includes("-")`, which matches every page. The gate
  cannot see this: the dash is gone, so the file is clean. Build such a literal from its
  code point (`String.fromCharCode(0x2014)`) and read the sweep's non-comment diff before
  trusting it.
- **Runtime-built keys evade static sweeps.** `PageInfoButton` composes its key at runtime
  from an `infoKey` prop, so three pages rendered raw keys to users while parity passed.
  `pnpm i18n:keys` now covers static keys, dynamic stems and page-info keys. **`enumLabel`
  is worse**: on a miss it prints the raw enum value, which looks plausible. The four
  billing status groups never existed and both screens showed Postgres enums from day one. A
  new group needs a test that walks its values in both languages (`view.test.ts`).
- **Do not patch another session's in-flight files.** Adding a key for someone else's
  unfinished feature is how fragments collide.
- **Do not rewrite a superseded log entry.** Add a line that supersedes it, editing hides
  that it was ever wrong.

## Where things are written down

`docs/` is the long-form record. The ones worth knowing by name:

| Need | Read |
|---|---|
| What the product must do (**source of truth**) | `SCOPE.md` |
| How it was built, session by session | `BUILD_LOG.md` |
| Per-feature status | `FLEETWISE_STATUS_CHECKLIST.md` |
| Billing, plans, refund policy (§11b) | `BILLING.md` |
| Paystack go-live steps | `PAYSTACK_GO_LIVE.md` |
| Repo-vs-production schema truth | `SCHEMA_DRIFT.md` |
| Security posture and POPIA | `SECURITY.md`, `POPIA.md` |
| Decisions already taken | `FLEETWISE_FOUNDER_DECISIONS.md` |
| Onboarding another person | `HANDOVER.md` |
| Scheduled jobs | `CRON.md` |

## Session-end protocol

At the end of a working session, **append one entry to
[`docs/BUILD_LOG.md`](docs/BUILD_LOG.md)**, not to this file. Keep the existing entry
shape: what was *measured*, migrations applied, gates run, and explicitly what was left
undone and why.

Then update **this** file only where it has become wrong:
- the commit and CI line under **Current state**, if they moved;
- an item under **Open**, if it opened or closed;
- a rule under **Hard-won rules**, if the session learned one that will bite again.

Most sessions should change one to three lines here. **If this file grows every session,
the content belonged in the build log.**
