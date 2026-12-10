# FleetWise launch checklist

Started 2026-10-13 from the launch readiness review (B = blocker, H = high priority).
Two parts: what the founder does or provides, and what engineering builds. Tick items here
as they are done, with the date and the commit or the dashboard where it was verified.

Money: nothing below costs money before launch except the domain. Every paid upgrade is in
"At launch".

---

## Part 1: Founder

The founder works from a tickable copy of this part (a private claude.ai page with the same
steps, where to click and how to check each one). Keep the two in step when either changes.
Facts below were read from the accounts on 2026-10-14.

### Now, free (or the domain only)

- [ ] **Your real admin login: team@rapidriseai.com** (decided 2026-10-14). It is Rapid
      Rise's only admin. Sign in with the temporary `RR_ADMIN_PASSWORD` from `.env.local`;
      FleetWise makes you set up two-step first (scan the QR code with two devices). Then
      change the password on the Account page to one only you know and delete the line from
      `.env.local`. The therandomneon personas stay for testing (`DEMO_PASSWORD`); the test
      admin persona has no admin powers and says so when it signs in.
- [ ] **GitHub secret scanning and push protection** (repository Settings, Code security),
      free for public repositories: GitHub refuses a push carrying a key or password.
- [ ] **Buy the domain** (e.g. `fleetwise.co.za`, auto-renew on) and tell engineering which one.
      Engineering then gives you the exact DNS records for Vercel and Resend.
- [ ] **Vercel, free:** set `OPS_ALERT_EMAIL` (failed scheduled runs and AI alerts are emailed
      there; nothing has reached anyone so far, including the Gateway's low-credit alert of
      2026-10-06). Set `AI_KEY_SECRET` to 32 random bytes, base64, marked Sensitive (never
      changed afterwards: keys sealed under one value cannot be opened with another). Set
      `LLM_MODEL=openai/gpt-4.1-mini`: the free AI Gateway tier refuses the configured
      `openai/gpt-5.4-mini`, so every AI answer first waits for a refused call. Redeploy after
      each change.
- [ ] **cron-job.org, free:** `CRON_SECRET` is Sensitive in Vercel and cannot be copied, so
      generate a new value, set it in Vercel, redeploy, and give cron-job.org the same value as
      `Authorization: Bearer <value>` on a job calling `https://<domain>/api/push/send` every
      minute. Until this exists, reminders written in the day wait for the nightly run. (After
      Vercel Pro this moves inside Vercel.)
- [ ] **Uptime monitor, free** (UptimeRobot or Better Stack): `https://<domain>/api/health`
      every 5 minutes, alerting phone and email.
- [ ] **Sentry, free Developer plan:** a Next.js project; its DSN in Vercel as `SENTRY_DSN`.
- [ ] **Resend, free tier:** add and verify the domain (SPF, DKIM and DMARC records), then
      change `EMAIL_FROM` in Vercel to an address on it.
- [ ] **Supabase, free, SMTP:** password resets and emailed sign-in links are sent by Supabase
      (`resetPasswordForEmail`, `signInWithOtp`); invites already go through Resend. Supabase's
      built-in sender delivers only to the Supabase team's own addresses, a few an hour, so turn
      on custom SMTP with Resend's details (Authentication, Emails, SMTP Settings) and raise the
      email rate limit. Check with a reset to an address outside the team.
- [ ] **Vercel and Supabase, after the domain:** add the domain in Vercel (Settings, Domains) and
      set `NEXT_PUBLIC_SITE_URL=https://<domain>`; in Supabase, URL Configuration, set the Site
      URL to the domain and add `https://<domain>/**` to the redirect URLs. Tell engineering,
      who then checks emails, PDF links, the installed app and the payment return page.
- [ ] **Supabase, free:** a second project, `fleetwise-staging`, in the same region (load tests
      and risky migrations run there, never on production). Its connection string goes into
      `.env.local` as `STAGING_DATABASE_URL`, never into chat.
- [ ] **Paystack (test mode):** the test webhook URL becomes
      `https://<domain>/api/billing/paystack/webhook`. The payment return page is sent with
      every payment from `NEXT_PUBLIC_SITE_URL`, so no callback URL is needed in the dashboard.
- [ ] **Azure, free tier still:** a monthly budget with alerts at 80% and 100% (Cost Management,
      Budgets), so voice usage can never surprise you.
- [ ] **POPIA, free:** register the Information Officer with the Information Regulator
      (eServices portal). Accept the data processing terms of Vercel (including the AI
      Gateway), Supabase, Microsoft (Azure), OpenAI, Resend and Paystack before real users join.
- [ ] **Lawyer:** a read of the terms (`src/lib/legal.ts`) and the privacy policy, which must name
      Paris hosting, AI and voice processing abroad, the POPIA section 72 basis, lapsed farms
      read-only for 90 days then closed, and that farms can download all their data.
- [ ] **Media backup, free:** three repository secrets (GitHub, Settings, Secrets and variables,
      Actions): `SUPABASE_S3_ACCESS_KEY_ID` and `SUPABASE_S3_SECRET_ACCESS_KEY` from Supabase
      (Storage, S3 Connection, new access key) and `BACKUP_RCLONE_CONFIG` for where the copy
      lives (`docs/BACKUP.md` 2.3 has the three-line file for Backblaze B2, Cloudflare R2 or
      Azure). The nightly copy then starts by itself; check the next morning's run under
      Actions, "Nightly file copy".
- [ ] **D-U-N-S number** for the Google Play account in the business name (requested through
      Apple's lookup on 11 November; TransUnion issues them in South Africa).
- [ ] **Phones:** one iPhone and one Android for the real-device pass (engineering gives a
      30-minute script). Support cases are worked on `/admin/support` (2026-10-28);
      `SUPPORT_WEBHOOK_URL` stays unset. Set `OPS_ALERT_EMAIL` so new requests also arrive by email.

### Launch week (spend, a few days before, never on the morning)

- [ ] **Vercel Pro** ($20 a month per seat, $20 of usage included; Hobby is non-commercial).
      Engineering then moves the every-minute delivery into Vercel (delete the cron-job.org job
      after) and turns on AI zero-data-retention (`ASSISTANT_TRANSCRIBE_ZDR=1`).
- [ ] **Supabase Pro** ($25 a month; daily backups kept 7 days, $10 compute credit): check the
      backups (Database, Backups), then one restore drill into the staging project.
      Point-in-time recovery (about $100 a month) can come after launch.
- [ ] **Azure Speech: change the pricing tier from F0 to S0** (Speech resource, Pricing tier), at
      least a day early so voice can be tested on it. No monthly fee: pay per audio hour, billed
      to farms cost-plus. F0 allows ONE live recognition at a time, not adjustable; S0 allows
      100 by default, raised by a free quota request.
- [ ] **AI Gateway credit** (pay as you go; the free credit was $4.84 on 2026-10-14) and set
      `LLM_MODEL` back to `openai/gpt-5.4-mini` or whatever engineering recommends then. The
      free tier allows 5 requests a minute per model; one question can take up to 6.
- [ ] **Resend Pro** ($20 a month, 50 000 emails, no daily cap): the free tier's 100 emails a day
      is what a launch day passes first.
- [ ] **Paystack live:** business verification, then the live secret key as
      `PAYSTACK_SECRET_KEY` (Production only) and the live webhook URL; redeploy. Pay a small
      real invoice with your own card and refund it; engineering confirms the live event and the
      settled invoice.
- [x] **Today's farms:** decided 2026-10-14: all four are test farms, marked and walled off
      from real ones (see the account-safety entry in Part 2). Nothing to do at launch: real
      farms sign up fresh, in Paystack live mode.
- [ ] **Final check on the domain:** engineering runs every automatic test and the
      click-through against it; you run the phone script; pick the hour.

### Launch day

- [ ] Uptime monitor and alert inbox open; any alert goes to engineering at once.
- [ ] Follow the first sign-up end to end with engineering watching the server side.
- [ ] Support address: farms see `team@rapidriseai.com` as support and billing address today.
      The support email, hours and closed days are now an admin field on
      `/admin/support/settings` (2026-10-28); the billing address is still engineering's.
- [x] In-app support reaches Rapid Rise and is answered there (2026-10-28): a request alerts
      the team in the app at once (and by email once `OPS_ALERT_EMAIL` is set), the queue,
      reply, notes, assignment and resolution live on `/admin/support`, the customer reads
      the answer on `/help` and by email, and `/admin` is the one owner overview.
- [ ] **You:** confirm the number from the decision record is the human support phone and WhatsApp line, then type it
      on `/admin/support/settings`; until then `/help` shows email, in-app and the hours only.
- [ ] **You:** add the 2026/27 local government election day on `/admin/support/settings`
      once it is proclaimed (2026 and 2027 public holidays are already there).

### After launch

- [x] Enforce the content security policy after a week of reports (engineering summarises first).
      2026-11-13: enforced (H6 in Part 2). Watch the Vercel log for `csp-report` lines after
      the release: each is something the policy stopped.
- [ ] Supabase compute: Small (about $15 a month, less the $10 credit) if the load test or real
      use shows connections or CPU running high.
- [ ] Point-in-time recovery once real data is worth it.
- [ ] WhatsApp (decided: after launch); debit orders through a second provider (decided: later).

---

## Part 2: Engineering (no founder input needed)

Order: correctness and security first, then load, then product.

- [x] **Activity log leak** (found 2026-10-28, not in the original review): the audit log
      showed every reader the whole row, filed under the farm, so card authorization codes,
      dispute dossiers, notifications, billing rows and (to contractors) costs and the team
      were readable by people the tables refuse.
      2026-10-28: migrations 20261028090000 to 20261028093000 (a rule per audited table,
      readable columns only, narrower tables for Rapid Rise only, operators and contractors
      limited to vehicles they can see, stored rows backfilled, the data-subject guard
      reading refiled rows); `audit_redaction.sql`.
      **Not yet applied to production:** apply with `scripts/apply_pending.mjs` and read
      `app.audit_redaction_runs` for what the backfill changed.
- [x] **B8** Patch Next.js to 15.5.27 or later, the AI SDK packages (undici), sharp; full test run.
      2026-10-13: next 15.5.27, ai 7.0.138, @ai-sdk/openai 4.0.92, overrides sharp 0.35.5,
      undici 7.30.0, source-map-js 1.2.2; `pnpm audit --prod` clean, 579 tests, build.
      2026-11-13, superseding those versions: ai 7.0.172, @ai-sdk/openai 4.0.117, maplibre-gl
      6.18.0, tooling overrides raised; `pnpm audit` clean and gated in CI (SECURITY.md §7,
      Dependencies).
- [x] **B7** One shared paging reader and database-side totals; fix the SARS diesel logbook,
      reports, machines list lifetime costs, dashboard, machine page and PDF packs; a test that
      fails on any uncapped read of a growing table.
      2026-10-13: `readAll`/`readByIds`, four database totals, statements and scheduled
      reports pageable; also fixed the farm data export (10 of 17 tables missing), the
      journal CSV, expenses/orders figures over their newest 200 only. Guard test in
      `src/lib/supabase/read-all.test.ts`. Migrations 20261013090000 to 20261013120000.
- [x] **Taps, release 1 (screen):** every file link one download per tap with a sentence on
      failure; every server-action submit locked; dialogs and row menus cannot close mid-save
      and lock their siblings; every uncaught browser error reported; "Sent" only when sent.
      2026-10-18: `scripts/spam_check.mjs` (real taps, 4x slow CPU) and guard tests.
- [x] **Taps, release 2 (server):** a request id (claim) on every create, send and payment
      that can be repeated; PayFast ITN answers 503 on our own failures so it retries.
      2026-10-20: `request_claims` + `runOnce` on 26 actions (recurring invoices and lines,
      payments, refunds, quote to invoice (also refuses a second conversion), stage bills,
      lines, notes, documents, expenses, recurring expenses, fuel, stock, orders, machines,
      imports, invites, report schedules, readings, contractor links), the two email routes
      (and Resend's idempotency key), checklists, API tokens, QR captures (`p_client`);
      emailed-link accept/decline/paid guarded. Proven by `spam_check.mjs` check 6.
- [x] **Taps, release 2 follow-ups (medium):** work-request media capture id; assistant turn,
      transcribe and voice-session ids (AI spend on a retry); activation "Pay" resuming an
      attempt already in flight; contractor vehicle sync claim; service template unique per
      machine. (The recurring invoice generator locks its schedule since 2026-10-27.)
      2026-11-18 (task B3): work media claims its request id; an assistant turn and an AI
      transcription answer a retry from their claim (`respondOnce`, 20261119110000; the
      voice session already did); Pay resumes the checkout already open; the vehicle copy
      claim was already in place and now has a test; a template is applied once per machine
      in the database (20261119120000). docs/final-dev/REPORT-B3.md.
- [x] **Taps, release 3 (errors):** server actions report what they catch and never put a
      raw database message in the address bar; reads that fail stop pretending to be empty.
      2026-10-20: `errorCode` on 109 redirects (refusals keep their words, our failures are
      reported and said as "try again"); `must`/`mustAll` on the report data (CSV, workbook,
      scheduled emails), VAT, statements, supplier statements, documents, dashboard, machines,
      driver home, billing and the plan lookups; money writes checked (banking undo, expense
      paid/delete/receipt, PO receive, recurring toggles, saving a card restores the old
      default, receipt and failure-notice releases, erasure's auth scrub, sign-up terms,
      contractor connect); client fetches time out; error screens for the public and sign-in
      areas, "Try again" refetches. Swept as eight personas: no page fails for any role.
- [x] **Taps, release 4 (honest reads, finished):** 2026-10-27, every remaining page read
      goes through `must`/`mustAll`/`soft` and its writes are checked. Found by it: checklist
      templates and report schedule recipients were broken on production by ambiguous
      embeds (fixed; `scripts/embed_check.mjs`); malformed ids and stale filters crashed
      pages (`lib/ids`; `scripts/address_sweep.mjs` visits every dynamic route and every
      search parameter with nonsense); every database failure was reported as "[object
      Object]" (`asReportable`); an Auth outage sent signed-in people to sign-in; a
      contractor re-asking a farm that disconnected them reached nobody (and now starts
      with no extras); a half-made partner connection looked connected; a failed webhook
      lookup made Paystack's redelivery a no-op. A refused dialog save comes back with what
      was typed; push toggle, speech-token, checklist copies, vehicle sync and the
      activity log's slow policy (3.9 s to 0.16 s) are done.
- [ ] **Errors follow-ups:** a form that fails on a dropped connection could queue offline
      (needs the online path's request id in the offline envelope; DONE 2026-11-18 by B3: a
      queued capture keeps the online request id and `apply_offline_capture_once`,
      20261119130000, recognises it); the address sweep's
      accounts (`SWEEP_ACCOUNTS`, `SWEEP_PASSWORD` in `.env.local`) are not in CI.
      **Founder:** set `OPS_ALERT_EMAIL` and a `SENTRY_DSN` in Vercel; read from the
      account again on 2026-10-27, neither is set (nor `AI_ALERT_EMAIL`,
      `SUPPORT_WEBHOOK_URL`, `AI_KEY_SECRET`), so every report reaches only Vercel's log
      stream.
- [x] **Follow-ups from B7:** (DONE, checked 2026-12-10: the JSON export streams, and the complete export is a job of numbered ZIP parts, 20261120110000; the accounting totals are summed in SQL, 20261119140000.) The farm export is one in-memory JSON response (a very large
      farm could pass a function's response limit: stream it or split it); the accounting
      summary sums journal lines in the page (move it into SQL). (The five SQL suites CI's
      `run.sh` skipped run there since 2026-10-27.)
- [x] **B3** Error tracking wired to Sentry when `SENTRY_DSN` is set; `/api/health` for the
      uptime monitor; alert email when a nightly job fails.
      2026-10-14 (0efd5e3, live): error reporting was already wired without the SDK
      (`src/lib/observability.ts`); `/api/health` answers 503 for a database outage or a
      scheduled route that did not start or never finished; a failed step emails
      `OPS_ALERT_EMAIL` (or `AI_ALERT_EMAIL`). Founder: set one of those in Vercel.
- [x] **B4** Notification delivery: drain more than 25 per run within a time budget; works with
      an external every-minute scheduler now and a Vercel cron after Pro (the vercel.json change
      waits for Pro: Hobby refuses sub-daily schedules).
      2026-10-14 (0efd5e3, live): `drainNotifications` in /api/push/send and the nightly run.
      Functions run on fluid compute with a 300 s limit (read from the project settings).
- [x] **B9** Two-factor sign-in (authenticator app), scope per the founder's decision.
      2026-10-14: `/mfa/setup`, `/mfa/verify`, the account page row; the database refuses Rapid
      Rise's powers without the code (20261014100000). Founder: the next visit asks you to set
      up an authenticator app (Google or Microsoft Authenticator).
- [x] **H1** Billing settings: only the seller details readable by farm users.
      2026-10-14: column grants (20261013130000); Rapid Rise's AI page reads the rest with the
      service client. Every billing and AI function runs as its owner (checked on production).
- [x] **H2** Storage: size and file-type limits per bucket; the move check on updates.
      2026-10-14: 20261013140000; the update policy's check written out (it already applied).
- [x] **H3** Rate limits in the database instead of per-server memory.
      2026-10-14: `public.rate_limit_take` (20261014090000) behind the in-memory check, in the
      speech-token and transcription routes; fails open.
- [x] **H6** Content security policy (report-only first); revoke anonymous execute on trigger
      functions.
      2026-10-14: `Content-Security-Policy-Report-Only` with reports logged by
      /api/csp-report; nine trigger functions revoked from anon, and a suite that fails if any
      returns. Enforce the policy once the reports are quiet (rename the header).
      2026-11-13: enforced, with a per-request nonce and `'strict-dynamic'` instead of
      `'unsafe-inline'` for scripts, set by the middleware (`src/lib/security/csp.ts`); HSTS,
      COOP and `security.txt` added. Checked in Edge on a local build across the public and
      signed-in screens with no violations.
- [x] **Published passwords** (found 2026-10-14, not in the original review): the demo
      personas' and the click-through owner's passwords were in this public repo, and the
      accounts exist on production, Rapid Rise's only admin among them.
      2026-10-14: all fifteen rotated (founder's decision), sessions ended, new values in
      `.env.local` only; scripts and the demo seed read them from there;
      `src/lib/committed-passwords.test.ts` guards it.
- [x] **Account safety** (found 2026-10-14, not in the original review): test accounts walled
      off from real ones (`is_test` on farms, workshops and accounts; triggers on every row that
      ties them together), a test account never Rapid Rise, test farms kept to the trial AI
      amount and to test inboxes, and one answer to "is this Rapid Rise" in the app (admin
      actions had checked only the role, then used the service key past B9).
      2026-10-14: 20261014120000; `test_account_fence.sql` (ten mutations caught).
- [x] **B12** The service-worker "buttons stop working" bug: reproduce in the test browser and fix.
      2026-10-15: reproduced (26 s rising to 57 s over twelve loads, flat bypassed); warming
      made single-flight with a 30-minute cool-down at low priority, RSC requests out of the
      worker; now 2 to 3 s, flat. `scripts/sw_check.mjs`. One look on a real phone remains.
- [ ] **H4** Load test: k6 scripts and a synthetic 500-farm seed for the staging project
      (waits for the founder's staging project in Part 1).
      2026-11-19 (A6): `scripts/load_seed.mjs` (200-space customers with equipment over three
      sites) and three k6 scenarios in `load/k6/`, with the setup in docs/LOAD_TESTS.md. Not run:
      still no staging project.
- [x] **Domain readiness:** every URL from `NEXT_PUBLIC_SITE_URL`; manifest, emails and PDFs ready
      for the domain. 2026-11-06: the app runs at app.fleet-wise.co.za; `/api/health` warns when
      the site URL is not the domain (`c913dcc`).
- [x] **H8** Transfer a farm's ownership; move a machine between farms with its history.
      2026-11-06: `/handover` (ownership transfers in `farm_ownership_transfers`, vehicle moves
      with their history), `handover_moves.sql`.
- [x] **H9** Module switches per farm and a simple mode for operators (per the founder's decision).
      2026-11-05 (`9b64488`), on the Settings page under Menus.
- [x] **UX** Weekly owner digest email (built: `cron_enqueue_weekly_digest`, Mondays); empty
      states that teach and assistant suggested questions still open.
      2026-11-18 (task B3): the digest goes once a week per open business, asked Monday to
      Wednesday so a missed Monday catches up (20261119100000); the empty states without a
      hint now teach; starters fill the typing box and never send a paid turn (guard test).
- [x] **H5** Keep the click-through test farm out of Rapid Rise's admin totals (removal at launch).
      2026-10-14: `farms.is_test` (20261014110000); all four production farms marked (the founder
      confirmed each is a test). Left out of the admin farm count, the billing console's totals and
      its not-paying list, and the AI revenue total (AI cost keeps them: that is money spent);
      badged where listed. Also fixed: the click-through run marked EVERY farm's open help
      requests resolved (only the test farm had any). Follow-up: Rapid Rise's all-farms
      dashboard still sums test farms (needs a database total, not an id list).
- [x] **Machinery finance and lease tracking** (founder: planned for launch, 2026-10-28
      decision record). 2026-10-28, work package C: finance agreements with a generated,
      editable instalment schedule, payments, statement balance and early settlement; leases,
      rentals and service contracts with end, renew and notice dates; documents in a private
      bucket; reminders through the nightly route; calendar, /finance page with a 12-month
      cash flow, CSV and workbook export (advanced_reports). Owners and managers only
      (`app.can_view_farm_finance`, founder default), every plan. Migrations 20261028110000
      to 20261028111100, applied (nothing pending on 2026-11-11); `asset_finance.sql`. The
      360px and 1024px pass over /finance ran in the 5 November phone pass.

### Launch preparation, 4 to 5 November (released to `main` on 6 November)

Prepared locally while the founder was away, then applied and released with the 6 November
work. Each item has its own commit, tests and mutation checks.

- [x] **November price list** (`83ec86d`): R49 / R79 / R99, annual ten months, five-slot
      minimum on every billing path, Done-For-You quote-only, existing prices pinned; the
      plan-upgrade quote now prices slots, not machines. Terms version 2026-11-04.
- [x] **WhatsApp voice notes and photos** (`82ea4e5`): voice notes heard by the app's speech
      models under the AI budget; photos staged and filed on a fault after the person
      chooses and confirms. Needs the real-phone pass once WhatsApp is switched on.
- [x] **Plan audit** (`0a29d01`, `docs/PLAN_FEATURES.md`): cost analytics, budgets and book
      value gated at Professional (screens, actions, RPC); feeds gated at Done-For-You;
      combined farm view (`/sites`) built for Complete; CSV exports formula-safe.
- [x] **Website corrections** prepared on the website repository's branch
      `claude/plan-accuracy` (`bbceae6`), not published.
- [x] **Corporate and trucking roadmap**: `docs/CORPORATE_FLEET_ROADMAP.md`.
- [x] **Phone pass and safer import** (`a0004b2`): every route fits 360px and 1024px
      (ui_check); four layout fixes from screenshots; machine import takes reading dates,
      refuses rows already on the farm, and shows its defaults; support promise reworded to
      the approved target.
- [x] **Recovery links, voice-note erasure, full export** (`47a8455`): reset links say
      "same browser" and explain a link opened elsewhere; erasure removes the person's
      voice notes (`20261105090000`); the farm export adds finance and newer tables and
      streams.
- [x] **H9 module switches and simple driver mode** (`9b64488`).
- [x] **Staff onboarding** (`8c055f2`, `20261105100000`): set up a quoted customer in one
      step (no trial), EFT details on the pay page, never swept as an abandoned sign-up.
- [x] **Founding Farmer by staff only; repeat-tap follow-ups** (`3e20615`).
- [x] **Domain readiness warning on /api/health** (`c913dcc`).
- [x] **Email sign-in link** (`41b734a`): existing accounts only, the configured address, and a
      link that lands on the front page still signs in.
- [x] **Machine history as a timeline** (`30189c9`).
- [x] **Customisable dashboard** (`0837cab`, `0923e39`, `20261105120000`): 28 widgets, drag, resize,
      chart and colour settings, each widget linked to the page with the same data.
- [x] **PC layout and readability**: two-column layouts on large screens, darker secondary
      text, one step larger type on big monitors.

**Release order** (done 6 November): migrations first (`apply_pending.mjs`, each probed),
then the branch to `main`, the deployment verified by commit SHA, then the live checks. The
same order applies to every release since: database, app, live journey, Vercel error log.

**From the 29 October pricing brief:** built since: pooled slots across a customer's sites,
storage and WhatsApp usage on the invoice at cost plus markup (`usage_for_month`,
`usage_rates`, Admin, Usage), and recording an accepted Done-For-You quote
(`done_for_you_quotes`), all 7 November. Still open (not to be sold as working until built):
the activation service catalogue (setup, document capture, training, QR kits) as orders in
the app.

### 6 to 11 November (all released to `main`)

- [x] Production wiped of test data (6 November, founder's decision); test accounts fenced.
- [x] Partner applications, one-person contractor links, the account-takeover fix, company
      types and FLEETWISE wording, permanent account closure, handover and vehicle moves,
      trips, fuel cards, pooled sites, usage billing, Done-For-You quotes, the nightly file
      copy workflow (6 to 10 November).
- [x] The map behind the "map" feature flag (Admin, Features in testing): live positions,
      trips with planned routes, navigation links, the km check, tracker positions, the
      place search within OpenStreetMap's rules (`docs/ROUTING.md`, 11 November).
- [x] Row-security policies evaluate `auth.uid()` once per query; four functions with a
      pinned `search_path`; six unused functions dropped (`schema_tidy.sql`, 11 November).
- [x] Dead code: six orphan files, about 160 unused declarations and the unused exports
      removed; `trip_routes.sql` and every other SQL suite proven to run in CI
      (`sql-suite.test.ts`), 11 November.
- [x] The menu regrouped by work (Home, The fleet, On the road, Money, the company, Help),
      each group folding; Settings and Account tidied; the manifest describes any fleet.
- [ ] **Before the map leaves testing:** self-hosted map tiles (or a tile contract) and the
      lawyer's read of the tracking wording in the privacy policy (`docs/POPIA.md`).
- [ ] **Android app** (Capacitor wrapper with background location) once the Google Play
      account in the business name exists (D-U-N-S number requested 11 November).
- [ ] **Media backup:** the nightly copy ran on 11 November and stopped at "waiting to be set
      up": the three repository secrets in `docs/BACKUP.md` 2.3 are not set. Until they are,
      uploaded photos and documents have no copy outside Supabase.
- [ ] **Still to audit before launch** (the 11 November audit run was cut short by usage
      limits): DONE 2026-12-10, the SECURITY DEFINER functions any signed-in person can call
      (140 on production, each checks its caller; `docs/audits/2026-12-10-security-definer-functions.md`,
      kept by `definer_guard_sweep.sql`); DONE 2026-12-10, what an Android WebView will need (docs/ANDROID.md "Audit of what the WebView needs": open only native push, App Links after the Play account, real-phone tests) (web push, deep links,
      camera, geolocation); DONE 2026-12-10, the few remaining "not yet" items in the docs against the code (the status checklist and SECURITY.md carry notes that supersede the stale lines; the app's own wording promises nothing it does not do, beyond staff chat, which says it is not yet available).

### Founder decisions (2026-10-13)

| Decision | Answer | Engineering consequence |
|---|---|---|
| Two-factor sign-in | Required for Rapid Rise staff; offered to owners | B9 enforces aal2 for `rr_admin`; enrolment on the account page for everyone |
| Trial | None: pay at sign-up, as today | Nothing to build |
| Lapsed subscriptions | Seven days' grace, then paused until paid (decided 2026-10-26, built 2026-10-29) | `access_grace_days` 7; paused means pay and download only; nothing deleted; the paused days are not charged (the period restarts on payment, or is lengthened by the days paused) |
| Founding Farmer offer | None at launch | `billing_promo_codes` stays empty |
| Simple operator mode | Before launch | H9 is a launch item |
| WhatsApp | After launch | Codex's pilot stays out of the launch build |
| Debit orders | Later. Paystack's Direct Debit is Nigeria-only, so it needs a second provider (e.g. Netcash DebiCheck) | Nothing now |
| Unused part of a month after a downgrade | A credit on the next invoice | Credit model for mid-period reductions in the billing engine |
