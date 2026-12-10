# FleetWise, Security posture

**Status:** F8 (NFR-2). This document records FleetWise's security model: what is
**inherited** from the platform (Supabase/Postgres/Vercel), what is **configured** by us
in code and migrations, and what must be **verified** in the live project. Companion
docs: [`POPIA.md`](POPIA.md) and [`BACKUP.md`](BACKUP.md).

---

## 1. Tenant isolation, Row-Level Security is the default guarantor

Multi-tenant isolation (farm-to-farm and external-workshop) is enforced by Postgres
Row-Level Security, not by application filtering. This is the product's foundational ground
rule, and it holds for every request carrying a user session.

There are exactly **two** deliberate exceptions, both documented rather than discovered:

1. The narrow `SECURITY DEFINER` RPCs described below. Because their owner can bypass RLS,
   each one repeats tenant, user, role and record-visibility checks inside the same database
   transaction.
2. The **public API** (`/api/v1`), where the caller holds a token rather than a user session,
   so there is no `auth.uid()` for a policy to judge. It is guarded by a single application
   chokepoint instead, see §5b, which states plainly what that does and does not buy.

If you are adding a third, it needs to be argued for here first.

- **Every business table** carries a `farm_id` and has RLS **enabled *and* forced**
  (`force row level security`, so even the table owner is subject to policy). Policies
  gate `select/insert/update/delete` on `app.has_farm_access(farm_id)`; reads also hide
  soft-deleted rows. See `0101_rls_policies.sql`.
- **Payment is enforced by the database as well as the app** (20261112090000). The app's
  gate (`(app)/layout.tsx`, the role helpers in `src/lib/auth.ts`) was the only check until
  12 November 2026, so a member of an unpaid business could use the REST API with their own
  session. Restrictive `pay_gate_*` policies on every table with a `farm_id` now refuse
  writes while `app.farm_billing_gate` is not `ok`, and reads too while it is `pending`;
  billing, the person's own account, help, closure and handover stay open
  (`app.pay_gate_rules`), and Rapid Rise is never stopped. `SECURITY DEFINER` RPCs run past
  these policies, so each one that acts on a business's records calls
  `app.require_open_farm` (20261112100000), and the farm buckets in Storage carry the same
  restrictive policies; see `docs/DATABASE.md`.
- **Composite foreign keys** `(child_id, farm_id) → parent(id, farm_id)` make it
  structurally impossible for a child row to reference a parent in another farm.
- **Access helpers** live in schema `app` (`0100_rls_helpers.sql`), are `SECURITY
  DEFINER` (so they can read `users`/`workshop_links` without recursing through those
  tables' own RLS), and encode the whole model:
  - `is_rr_admin()`, FleetWise platform staff, cross-tenant (support; logged);
  - `user_farm_id()` / `has_farm_access(fid)`, a farm user reaches their own farm;
  - workshop staff reach a farm only via an **active** `workshop_links` row.
- **Proven by tests.** `supabase/tests/rls_isolation.sql` asserts, for **every** table:
  Farm A sees only Farm A; a workshop linked to A never sees B; revoking a link removes
  access; rr_admin sees across tenants; **anon sees nothing and cannot write**;
  cross-tenant writes are rejected. `pnpm db:test` runs the whole suite against a fresh
  Postgres and fails the build on any violation. Feature migrations each add their own
  section (F1-F13, and F8's data-subject-rights section).

> Do not "help" RLS with `.eq('farm_id', …)` in queries and assume that is the boundary -
> it is a convenience, not the guarantee. The guarantee is the policy.

## 2. Roles & least privilege (database grants)

Defined in `0102_grants.sql`:

- **`anon` → ZERO table/sequence access.** No policies, no grants. Every anonymous query
  is denied at the privilege layer *before* RLS is even consulted. The public QR flow
  (below) never uses `anon` against the DB.
- **`authenticated`** → DML on tables, but RLS then decides row visibility. `audit_log`
  is **read-only** to clients (insert/update/delete revoked), it is written only by the
  `SECURITY DEFINER` audit trigger.
- **`service_role`** → full access, bypasses RLS. Used **only** in trusted server code
  (see §4).

`SECURITY DEFINER` functions follow a strict rule: `set search_path = public, pg_temp`,
then `revoke execute … from public, anon, authenticated` and grant only where needed
(e.g. a `public.cron_*` wrapper to `service_role`, or a guarded RPC to `authenticated`).
The F8 RPCs (`export_personal_data`, `erase_personal_data`) are granted to
`authenticated` but self-guard to owner/manager-of-that-farm or rr_admin; their internal
helper `app.assert_can_manage_person` is revoked from everyone (callable only from inside
the definers).

### 2b. The default-privileges trap, a standing hazard for EVERY new table

`0102_grants.sql` contains, and must keep containing:

```sql
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
```

That is a **future-tense** grant. Every table created in `public` afterwards is born with
full CRUD granted to `authenticated`, years later, without anybody writing a `GRANT`.

The consequence is easy to miss because the code reads correctly. A migration that
carefully says *"we deliberately do not grant SELECT on this table"* is making a true
statement about itself and a false statement about the database.

**Measured, not theorised.** The SaaS-billing tables were written with a column-level
grant enumerating only the safe columns of `billing_payment_methods`, and no table-level
grant at all. Before an explicit `revoke` was added,
`has_column_privilege('authenticated', 'billing_payment_methods', 'authorization_code',
'SELECT')` returned **true**, the Paystack charging credential was readable by any
signed-in user's session.

**The rule for every new table: `revoke all … from authenticated` FIRST, then grant back
exactly what is meant.** Not as tidiness, as the thing that actually decides.

Note also what did *not* save it. RLS filters **rows**; the owner is legitimately entitled
to their own payment-method row, and the leak was a **column** of it. RLS is the tenant
guarantor (§1); it is not a column guarantor, and where a single column is a credential
the privilege system is the only lock that fits.

`supabase/tests/billing_subscription.sql` §(d)/(e) assert both directions, and the
mutation suite confirms a re-grant is caught rather than merely disapproved of.

### 2c. Payment credentials (SaaS billing)

`billing_payment_methods.authorization_code` is a **charging credential**: with our
Paystack secret key it can take money from a customer's card. Handling:

- **Column-level grant only.** `authenticated` receives SELECT on the display columns
  (brand, last four, expiry, bank) and on nothing else. A browser doing `select=*` gets a
  permission error, deliberately, because an error is a bug report and a silently-omitted
  column is a leak nobody notices. Adding a column to that table therefore defaults to
  invisible.
- **One reader.** `paymentMethodCredential()` in `src/lib/billing/service.ts` is the only
  code that reads it; what it returns goes straight into an adapter call and never into a
  log, an error, a Sentry extra or a response body.
- **Not in the activity log.** Until 2026-10-28 the generic audit trigger copied the whole
  row, credential included, into `audit_log` under the farm, where owners, mechanics and
  linked contractors could read it. The trigger now copies only columns the grant shows,
  card rows are filed for Rapid Rise only, and `20261028092500` stripped the stored copies.
- **`billing_webhook_events` is service-role only**, no policy and no grant for
  `authenticated`. A payload carries the customer's email and the full authorization
  object; the admin screens read attempts and payments instead, which is the same story
  with the credential removed.
- **No `NEXT_PUBLIC_` secret.** `PAYSTACK_SECRET_KEY` is server-only. The hosted-checkout
  flow needs no public key in the browser, so none exists.
- **Signature before parse.** The webhook verifies HMAC-SHA512 over the *raw* body with
  `timingSafeEqual` before parsing or trusting any field, and re-verifies the transaction
  server-to-server before recording a cent. A signature proves the message came from
  Paystack; it does not prove the contents match the invoice we meant to charge.
- No card PAN or CVV is stored, and there is no column that could hold one.

Isolation here is still RLS plus grants, not application filtering, so §1's rule is
unchanged and billing is **not** a third exception to it.

## 3. Encryption & credentials (inherited from Supabase/Postgres)

- **In transit:** all client↔Supabase and client↔Vercel traffic is **TLS 1.2+/HTTPS**.
  Postgres connections use SSL; serverless code uses the connection pooler over TLS.
- **At rest:** Supabase-managed Postgres storage and Storage buckets are encrypted at
  rest (AES-256) by the platform; daily backups/PITR snapshots are likewise encrypted.
- **Credentials:** authentication is Supabase Auth (GoTrue). **Passwords are salted +
  hashed with bcrypt**, plaintext passwords never reach our tables or logs. We also
  support magic-link (passwordless) sign-in and email invites. Session tokens are JWTs
  held in httpOnly cookies and refreshed by the session middleware.
- **App profile vs. identity:** `public.users` (app role/farm) is a separate row keyed to
  `auth.users.id`; deactivating (`active=false`) or soft-deleting a profile revokes app
  access even while the auth identity exists.

## 4. Service-role key handling (server-only)

- The service-role key is read from **`SUPABASE_SERVICE_ROLE_KEY`**, deliberately
  **without** a `NEXT_PUBLIC_` prefix, so Next.js can never bundle it into client code.
  `src/lib/env.ts` throws if it is requested and missing.
- `src/lib/supabase/service.ts` (`createServiceClient`) is the single construction point,
  documented "NEVER import into a client component," with `persistSession:false`.
- It is used only in trusted server routes/actions: the **public QR** service routes,
  media uploads, the **nightly cron**, Auth-admin operations (invites, the F8 erasure
  auth-scrub), and other server-side privileged work.
- The anon key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`) is public by design and only ever grants
  what RLS + the `anon`/`authenticated` grants allow.

## 5. Public QR flow, zero anonymous DB access

Field workers use `/m/[token]` with **no login**. The QR encodes an unguessable
per-machine `public_token`. **No anonymous Postgres access exists** (see §2). Every public
submission (report fault, log reading, log service, log fuel) goes through a **service-role
server route/action that first validates the token**, then writes on the worker's behalf.
A leaked or guessed URL can only reach the one machine its token addresses, and only
through the narrow validated actions, never the database directly.

### 5-bis. Contractor access links, and who may hold a sign-in link

`/join/[token]` follows the same shape: the token is matched by its hash through the service
role. A farmer sends a contractor a link and a six-digit code; opening the link changes
nothing, because WhatsApp previews and mail scanners open every link they see. The rules live
in `partner_invite_redeem` (20261106110000), under a row lock:

- **One person.** The first person with the right code claims the link for their email
  address. Anyone else is refused, even holding the code, and hears the same answer whatever
  they typed.
- **Five wrong codes lock it.** It ends after seven days, and the farmer can cancel it.
- **The link signs nobody in.** It sends a sign-in email to the address given, so a claim only
  ever helps the owner of that inbox. An address on a farmer's or staff login is refused.
- **It cannot be replayed.** Using it again only repeats the email: it never restores or
  widens access. Disconnecting the contractor or removing the partner kills it, in a trigger
  so that no later way of disconnecting can forget.
- **A link cannot join somebody else's business.** Everyone in a workshop sees all of that
  workshop's customers, so a new login joins an existing workshop only if nobody is in it yet.

**A sign-in link only ever goes by email to the address it opens.** Until 6 November 2026 the
partner invite minted one for whatever address a farmer typed and showed it on screen, which
let any owner or manager sign in as any other account. No farm existed in production when this
was found and removed. `sign-in-links.test.ts` lists every file allowed to mint one and fails
on a new one, so adding one means answering who ends up holding what it makes.

`/become-a-partner` writes a request and nothing else: no account exists until Rapid Rise
approves it. Only Rapid Rise can read these (`partner_applications`), and the alert email names
the business but not the applicant's details or the people they listed.

## 5b. The public API, the one path RLS does not judge

This section exists because §1 says row-level security is the sole guarantor, and the public
API (`/api/v1`, migration `0508`) is a deliberate, single exception. It is documented here
rather than left to be discovered.

**Why there is an exception.** RLS decides using `auth.uid()`. An API token is not a Supabase
user session, so there is no `auth.uid()` for a policy to judge, and a token holder cannot be
made to look like one without handing the request a way to choose an identity. That approach
was explicitly rejected: `public._f14_probe`, removed from production by migration `0440`,
did exactly that, it let a caller rewrite `request.jwt.claims`, which is the more dangerous
shape precisely because every policy still passes while answering for somebody else. G11 now
asserts that nothing outside the test harness may rewrite those claims.

**What guards it instead.** A single chokepoint in `src/lib/api-tokens.ts`:

- The **credential derives the farm.** No public route accepts a farm id in any form, path,
  query or body, so there is no parameter to tamper with.
- Every service-role query goes through `apiSelect`, which applies the farm and soft-delete
  predicates **before** a route can add its own narrower filters. A route can restrict what it
  reads; it cannot widen it, and it cannot remove those predicates.
- The exposed surface is a **closed resource map** with deliberately small projections, so a
  new table is not reachable by default and adding one is a visible edit.
- Tokens are stored **hashed**; the plaintext is shown once at creation and never again. A
  short prefix is kept so a farm can tell two tokens apart.
- Reachability is gated on the `api_access` entitlement, and routes answer **403** rather than
  redirecting, a 302 to HTML hands an API client a body full of markup.

**The honest limitation.** This path is application-enforced, not policy-enforced. Its
correctness rests on every route going through the chokepoint rather than on the database
refusing. That is why the resource map is closed, why the assertions in
`supabase/tests/public_api_and_qr.sql` test cross-farm reads directly, and why a reviewer
should treat any new query in `src/app/api/v1/**` that does not call `apiSelect` as a defect.

## 5c. Per-user permission grants

Migration `0507` lets a farm grant a named permission to one person on top of their role.
Two properties matter for this document:

- The grants are enforced **in RLS**, as additional permissive policies (suffixed `_perm` so a
  later `create or replace` of a base policy cannot silently take them with it), not in the
  UI. A screen that forgets to check is therefore not a hole.
- They are **additive only**. A grant can widen what one person sees; it can never narrow it,
  and with no grant rows present every persona sees exactly what their role gave them before
  `0507` existed.

A user cannot grant themselves anything, and the grant policies are farm-scoped like every
other table. Note also the invariant on `partners`: rows with `farm_id is null` are the
RR-curated global suggestions, and no farm-level grant may reach them.

**Who may administer a grant is no longer `0507`'s rule.**
`20260820180000_selected_farm_administration.sql` drops and recreates `upg_sel/ins/upd/del`,
replacing `has_farm_access` + the caller's *primary*-farm role with
`app.effective_farm_role(auth.uid(), farm_id)`, the caller's role **on that farm**. It is a
tightening: someone who owns their home farm but is only an operator on a second farm can no
longer administer grants there. The twenty `_perm` policies themselves are untouched, which
is exactly what the `_perm` suffix was for. Read that migration, not `0507`, for the write
rules.

One consequence worth knowing: `upg_sel` no longer hides revoked (soft-deleted) rows from
administrators, only from the grantee. That is deliberate, and `toggleUserPermission` relies
on it to reopen the existing unique row rather than collide with it.

**Defence in depth, deliberately.** Two guards are doubled and a future "remove the redundant
clause" tidy-up would be removing one of two locks: `users.active` is checked in both
`app.is_farm_side()` and `app.has_farm_access()`, and the global-partner exclusion is enforced
both as `farm_id is not null` in the policy and as a null check inside `app.has_permission`.
G30 mutation-tests both pairs; breaking either lock alone changes nothing, which is the point.

**The contractor guard is local, deliberately doubled.** The eleven `_perm` SELECT policies
each call `app.is_farm_side()` directly, as well as reaching it through `app.has_permission`
(migration `20260829130100`). Before that, one remote guard inside one function carried the
whole F16 model for eleven tables that never mentioned it, so someone widening
`is_farm_side` for an unrelated reason had no local signal that eleven contractor boundaries
moved with it.

It changed no visibility, and that is asserted rather than assumed: `app.has_permission`
already returned false for a workshop user, so the added clause is a no-op today. G34 pins
it from both sides, the policies must still gate on the permission (not merely on being
farm-side), a granted *operator* must still gain the wider fleet, and a contractor holding
the same grant must still see nothing. Measured on production across the change: owner
15/54/7/5, operator 1/5/1/1, contractor 4/0/3/4, identical cell for cell.

This joins the two guards `0507` already doubles: `users.active` is checked in both
`app.is_farm_side()` and `app.has_farm_access()`, and the global `partners` rows are excluded
both by `farm_id is not null` in the policy and by a null check inside `app.has_permission`.
**A future "remove the redundant clause" tidy-up would be removing one of two locks in each
case**, G30 and G34 mutation-test all three pairs, and breaking either lock alone changes
nothing, which is the point.

## 5c-bis. Supabase security advisor, reviewed 2026-11-05

The advisor (Supabase, Advisors, Security) was read on production on 5 November. What it
reports and why each finding is, or is not, a problem:

- **8 views "SECURITY DEFINER" (level ERROR).** The `*_visible` views (job cards, job card
  lines, fuel issues and deliveries, parts catalogue, service kit items, stock movements, work
  requests) mask cost columns for people who may not see costs. They are owned by
  `fleetwise_cost_reader`, which does NOT bypass RLS, and every base table has FORCE ROW
  LEVEL SECURITY, so each farm's policies still apply through the view. Tested on production
  as the demo manager: 7 job cards on 1 farm through the view and through the table, of 11 on
  2 farms in all. **Safe by design; keep the owner and FORCE RLS if a view is ever rebuilt.**
- **81 SECURITY DEFINER functions callable by signed-in users (WARN).** These are the app's
  RPCs; each checks the caller's role and farm itself. Spot-checked on production as a farm
  manager: `ai_admin_month`, `support_overview`, `support_queue` and `support_staff` all
  refuse with 42501. The isolation suite (`pnpm db:test`, CI's "RLS isolation tests") is the
  guard that covers them all and must be green.
- **12 tables with RLS on and no policy (INFO).** Rate-limit windows, delivery queues,
  secrets, WhatsApp inbox and the like: reached only by the service role. No policy means no
  signed-in access, which is the intent.
- **Leaked password protection off (WARN).** Supabase checks new passwords against Have I Been
  Pwned once it is switched on (Authentication, Passwords; a Pro plan feature). Founder item.
- **4 functions with a mutable search_path, 2 extensions in `public` (WARN).** Hardening,
  not exposure: `app_purchase_order_totals`, `app.stock_needs_reorder`,
  `app_service_job_source`, `app_job_line_version`; `pg_trgm`, `pg_net`. To be fixed with
  the isolation suite green, since a pinned search_path changes name resolution.

The performance advisor lists 205 unindexed foreign keys, 22 policies that re-evaluate
`auth.uid()` per row (wrap it as `(select auth.uid())`) and 24 tables with overlapping
permissive policies. None affects correctness; the per-row `auth.uid()` is the one that
costs at scale and is worth doing before large fleets join.

## 5d. Error reporting (NFR-6)

Errors are reported by speaking Sentry's ingest protocol over `fetch` (`src/lib/observability.ts`),
not by installing the SDK. Security-relevant properties:

- **Env-gated.** With `SENTRY_DSN` unset nothing leaves the server; errors go to the log.
- **Identifiers only.** A report carries the user id and farm id as opaque uuids, enough to
  tell one farm's outage from a general one, and never a name, email, phone number or row
  content.
- **Query strings are dropped**, deliberately. This codebase has put a login credential in a
  query string before (the contractor `action_link`, fixed in the backend/security pass), and
  an error reporter must not become the thing that exfiltrates the next one.
- The browser-facing endpoint `/api/observability` is **unauthenticated by design**, because
  the errors most worth seeing happen on signed-out screens (login, the public QR page, the
  customer document link). It is built for anyone to post to it: every field is length-capped,
  nothing is written to Postgres, and the reported identity is never trusted, what lands in
  the report is what the server knows, not what the caller claimed.

---

## 5e. Uploads (direct to Storage, 20261115090000)

Files go from the browser straight to private Supabase Storage; no file body passes
through a Vercel function (docs/LIMITS.md). The threats and what stops each:

- **Writing where one should not.** The server chooses every object path (the business or
  the contractor's workshop first, then the record, then the intent's id) and signs an
  upload for exactly that path with the service key: two hours, no overwrite (Supabase's
  signed uploads; the token goes in `x-signature` for TUS). A person's own session can
  still write the farm buckets under the older policies while older pages are in use; two
  restrictive Storage policies, `upload_reserved_insert` and `upload_reserved_update`,
  refuse any direct write outside an open reservation of that person and any overwrite
  once `app.upload_settings.enforce_reserved_paths` is switched on (one SQL update, after
  release). Command audio sits in a bucket with no policy for people at all.
- **Lying about the file.** The file name, extension, declared type and size only choose
  what to reserve. The server reads the stored object's real size and its first and last
  bytes and judges them (`src/lib/upload/sniff.ts`): JPEG, PNG, WebP or HEIC with
  dimensions from the header (a decompression bomb is refused without decoding it: 210
  megapixels, 30,000 pixels a side), a whole PDF, an audio-only WebM, Ogg or MP4 recording
  in Opus or AAC with its length. A PDF named .jpg, an executable labelled image/jpeg, a
  type other than the one declared, a video track, a truncated PDF: refused, the object
  removed, the reservation released.
- **Saving through someone else.** `upload_commit` runs in the person's own session and
  rechecks membership, the pay gate and the record at the moment of saving (a member
  removed after the upload began cannot save it); the facts the server read are written
  only by the service role (`upload_mark_verified`); a person reads only their own intents.
- **Taking the whole pool, or racing for it.** Every reservation is taken under one
  advisory lock per storage pool, so two uploads cannot both use the last free bytes; a
  person may hold 40 open uploads at most; a lapsed or refused upload stops counting at once.
- **Doing it twice.** The request id makes begin answer the same intent; the attachment's
  id is the intent's, so a retry after a lost answer saves once and charges once.
- **Public links.** Every bucket is private; files are read through short signed download
  URLs as before. A signed upload URL cannot be revoked individually (Supabase), which is
  why it is short and bound to one path that already has a reservation.
- **Losing evidence by tidying up.** The nightly sweep removes only objects of expired or
  refused uploads, never a path a record uses, and it finishes an upload whose record exists.

## 6. Auditability & integrity

- **Append-only `audit_log`** (trigger `app_audit`, `0008`) records `insert/update/delete`
  with a before/after `diff`, actor (`auth.uid()`), and `farm_id`, on every business
  table. Clients can read it (farm-scoped) but never write it.
- **The log never shows a reader more than the source table would** (2026-10-28,
  `20261028090000` to `20261028092500`, suite `audit_redaction.sql`). A diff holds only
  the columns `authenticated` may select (a withheld column that changed is named under
  `withheld`, never valued). Each audited table has a rule in `app.audit_table_rules`:
  `farm` tables are filed under the farm and read by its owners, managers and mechanics;
  tables narrower than that (billing, support tickets, notifications, memberships and
  grants, driving, report schedules, API tokens, the contractor's books) are filed for
  Rapid Rise only (`farm_id` null, the farm kept in `about_farm_id`). Operators and
  contractors read only the history of vehicles they can see. A BEFORE INSERT trigger on
  `audit_log` applies this to every writer; an unclassified table is filed for Rapid Rise
  until it is decided. The per-table comparison is the header of `20261028090000`. A
  farm-wide purge or export matches `farm_id = X or about_farm_id = X`, and so does the
  cross-farm data-subject guard (`app.person_audit_elsewhere`, `20261028093000`).
- **Job cards lock after approval**, a trigger blocks any edit/delete of a locked card
  or its lines; later changes are expressed as new records + audit diffs.
- **Soft delete** (`deleted_at`/`deleted_by`) everywhere; reads hide soft-deleted rows.
- **rr_admin support-mode visits are logged** (`log_admin_farm_access` plus, since
  2026-10-28, `support_visits` with a required reason, shown to the farm's owner), and the F8
  data-subject RPCs write `data_subject_export` / `data_subject_erasure` rows. Page views and
  /admin reads are not logged individually.

## 7. Application-layer hardening

- Server-side **authentication guards** (`requireUser`/`requireProfile`/`requireRole`)
  and **entitlement gating** (`requireEntitlement`, F5) enforce access **at the
  route/action**, not merely by hiding UI.
- Server Components by default; secrets never cross to the client; forms post to server
  actions.
- **Web Push** uses self-hosted VAPID (RFC 8291/8188) via Node crypto only, no third
  party (F6).
- **Content security policy, enforced** (H6; report-only from 2026-10-14, enforced
  2026-11-13). The middleware (`src/middleware.ts`) makes a fresh nonce for every request
  and sends the policy from `src/lib/security/csp.ts` on every response it handles, the
  sign-in redirect included. It also hands the policy and the nonce to the page as request
  headers: Next.js puts the nonce on its own scripts, and the root layout's three inline
  scripts read it from `x-nonce`. `script-src` is `'self' 'nonce-…' 'strict-dynamic'`, with
  no `'unsafe-inline'` and no `'unsafe-eval'`, so a script runs only if it carries the nonce
  or was added by one that did (Next's chunks, the Turnstile script). `style-src` keeps
  `'unsafe-inline'` on purpose: React style props, MapLibre and Next's route announcer set
  inline styles, and CSS cannot run script. Beyond its own origin the browser may reach only
  Supabase (REST, Storage, Realtime), Azure Speech (https and wss), OpenFreeMap tiles and,
  when its site key is set at build time, Cloudflare Turnstile; Mapbox and Nominatim are
  called from the server only. Forms may leave only for Paystack's checkout and PayFast.
  Also: `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`,
  `upgrade-insecure-requests`, violations reported to `/api/csp-report` (log lines start
  `csp-report`). Every page renders per request (a page built once at build time would have
  no nonce); `/offline` was the one static page and is now dynamic. The service worker
  stores whole responses, so a page served from its cache keeps the header it was rendered
  with, and its offline fallback is served with no policy at all. Tests:
  `src/lib/security/csp.test.ts`, `src/middleware.test.ts`,
  `src/lib/security/inline-scripts.test.ts` (fails on a `<script>` without the nonce,
  `next/script`, a `javascript:` URL, an inline handler attribute, or eval).
- **Other headers** (`next.config.mjs`): `Strict-Transport-Security: max-age=63072000;
  includeSubDomains` (not `preload`, which is hard to leave), `Cross-Origin-Opener-Policy:
  same-origin`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`,
  and no `X-Powered-By`. `/.well-known/security.txt` names the security contact.

### Voice assistant boundary

- The Azure Speech master key is server-only. The browser receives a short-lived Speech
  token from `/api/assistant/speech-token` only after same-origin, active-user,
  selected-farm role, plan-entitlement and rate-limit checks. The response is private
  and non-cacheable; the master key is never returned or logged.
- Recognition runs against Azure Speech in `southafricanorth`. Raw microphone audio is
  not stored by FleetWise or sent to the optional LLM. An offline recording stays in
  device IndexedDB until the user explicitly transcribes or discards it, expires after
  seven days, and is cleared when that person signs out.
- Deterministic local parsing is attempted first. Only difficult **transcript text** may
  use Vercel AI Gateway, and only after the database has atomically verified and stamped
  the person's current `voice-ai-v1` consent. Withdrawing consent prevents every new
  model assignment; past evidence remains immutable until the associated personal data
  is erased under the POPIA workflow.
- The model cannot write operational data. It can only populate a private server-held
  proposal. The browser receives human-readable facts plus a proposal ID and must show a
  confirmation card. `apply_assistant_proposal(id, action)` locks that proposal and, in
  one transaction, rechecks its owner, selected farm, effective per-farm role,
  entitlement, expiry, machine visibility and exact JSON schema before applying or
  rejecting it. It accepts no browser-supplied farm, user, machine or tool arguments.
- `voice_captures` and `ai_interactions` are private to their subject and browser-write
  grants are revoked. Their audit trigger deliberately redacts transcripts, prompts,
  replies, tool arguments, audio paths and provider error detail so POPIA erasure does
  not leave another append-only copy.

### Bots and sign-in abuse

What is on now, with no keys:

- **Sign-in attempts are limited** (`src/lib/security/sign-in-throttle.ts`, counted in the
  database by `rate_limit_take_key`, 20261113090000). A password sign-in, an emailed sign-in
  link and a password reset each count against the address typed (8 per 15 minutes, password
  and email kinds counted apart) and against the caller's IP (30 per 15 minutes, all kinds
  together). Over either limit the person reads "Too many attempts. Try again in a few
  minutes." and Supabase Auth is not called. The answer is the same whether or not the
  address has an account. The address and the IP are stored only as SHA-256 digests, and the
  database refuses anything else. The limiter **fails open**: if it cannot count, the attempt
  goes through and the fault is reported, because an outage of a guard must not lock every
  customer out; Supabase Auth's own limits and the bot check still apply.
- **Sign-up** takes one of 10 slots per IP per hour (`billing_take_signup_slot`, after the
  form is valid, fails open), and the **partner application** the same under its own
  `partner:` key. `/join` has 20 per hour under `join:`.

Cloudflare Turnstile (the bot check on sign-up, sign-in and the partner application,
`src/lib/security/turnstile.ts`) is **off until both keys are set**. Off, nothing loads or
renders and `/api/health` warns `captcha_not_configured`. To switch it on:

1. In Cloudflare, Turnstile, add a widget for the app's hostnames, mode **Managed**.
2. In Vercel, set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the site key) and `TURNSTILE_SECRET_KEY`
   (the secret, server-only) for Production, then **redeploy**: the site key is read at build
   time, and the CSP the middleware sends allows `https://challenges.cloudflare.com`
   (script, frame and connect) only in a build that has it. The widget appends its script
   from our own code, so `'strict-dynamic'` lets it run.
3. Check `/api/health` no longer lists `captcha_not_configured`, and sign in once.

On, it fails **closed**: a missing or refused token, or Cloudflare not answering in five
seconds, sends the person back with a translated sentence, before any database or Auth
call. A browser with JavaScript off gets no token, so it cannot submit these three forms;
the message says JavaScript is needed. The token and the secret are never logged.

### Dependencies

- **The audit gate.** CI (`app-build`) runs `pnpm audit --prod --audit-level high` right after
  `pnpm install --frozen-lockfile`, so a high or critical advisory in a package that ships to
  customers fails the build. Build and lint tooling is not gated, but `pnpm audit` should print
  nothing; on 2026-11-13 it printed nothing for either.
- **The lockfile is the pin.** `package.json` keeps `^` ranges and `pnpm-lock.yaml` fixes every
  version; CI installs it frozen, with the pnpm that `packageManager` names and Node 22
  (`.nvmrc`). Two entries are exact on purpose: `maplibre-gl` (a new major changes the map
  code) and `@ai-sdk/openai` (it must share `@ai-sdk/provider-utils` with `ai`).
- **Overrides** (`pnpm.overrides`) force a package that a dependency still asks for at a
  vulnerable version onto a patched one: the lowest patched release on the same major, raised
  only as far as a dependent's own range needs (browserslist 4.28.9 and
  baseline-browser-mapping 2.11.20 for autoprefixer 10.6, nanoid 3.3.20 for postcss 8.5.32).
  One crosses a major: minimatch 10 goes to 11.0.1, because typescript-eslint 8 still asks for
  ^10; the function it calls is unchanged and lint runs inside `pnpm build`. To raise one, set
  the advisory's patched version, `pnpm install`, `pnpm audit`, then the tests and
  `pnpm build`. Remove one once nothing asks for a vulnerable version (`pnpm why <name>`): a
  pin that is no longer needed stops `pnpm update` from moving that package.
- **MapLibre 6** (2026-11-13, from 5.24.0, critical GHSA-jrc7-96c5-q579: `DOM.sanitize` let
  script through in attribution text from a map style; our popups are built from text nodes).
  Version 6 is ES modules only and its worker is a file of its own: `loadMapLibre()` in
  `src/components/map/map-style.ts` names it with `new URL(..., import.meta.url)`, so webpack
  ships it under `/_next/static` and it loads from this origin under `worker-src 'self'`.
  MapLibre no longer needs `blob:` there.

## 8. Must verify / configure in the live Supabase + Vercel project

- [ ] **Auth → leaked-password protection (HaveIBeenPwned): ENABLE.** The only open item
      flagged by Supabase security advisors historically. Blocks known-breached passwords.
- [ ] Confirm **RLS is enabled + forced on every table** in the live DB (advisors will
      flag any table without RLS). Re-run `pnpm db:test` semantics against prod schema.
- [ ] Rotate and store `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, and VAPID keys as
      encrypted env vars in Vercel/Supabase; never in the repo or client bundle.
- [ ] Set `CRON_SECRET` so `/api/cron/nightly` authenticates (see `docs/CRON.md`).
- [ ] Keep `AZURE_SPEECH_KEY`, `VERCEL_OIDC_TOKEN` / AI Gateway credentials and all
      provider secrets server-only. Verify a production Speech resource and application
      request limits before the pilot; never add these values with a `NEXT_PUBLIC_`
      prefix.
- [ ] Restrict database network access / use the pooler; keep Postgres non-public where
      possible.
- [ ] Set `SENTRY_DSN` to switch error reporting on. The reporting layer itself is built and
      tested (§5d); with no DSN it falls through to the server log, so this is a configuration
      step, not outstanding work.
- [ ] Keep Supabase, Next.js, and dependencies patched. CI runs
      `pnpm audit --prod --audit-level high` since 2026-11-13 (§7, Dependencies).
- [ ] Confirm all Storage buckets remain **private** (migration `0200`); serve via signed
      URLs only.

## 9. Known limitations (tracked)

### B2 private chat boundary (17 November 2026)

The new chat tables enforce membership, readiness and the existing pay gate, with no
owner override. Linked external workshops cannot join or enumerate internal staff chats;
their existing shared-job discussions are unchanged. Active support visits, recorded by
the existing support RPCs, permit reading and end that access on exit. No support sender
impersonation is allowed. Private audit events retain attribution without putting text,
titles or membership lists in the farm-wide activity log.

All mutations use checked RPCs and conversation row locks; user-controlled sender, admin,
farm and path arguments never grant authority. Repeated requests keep one message or
attachment. An altered send/create retry fails explicitly. JSON request bodies are bounded
while receiving, and API failures log no message text. Messages are escaped as React text;
the assistant has no chat-ingestion path or automatic transcription.

Storage downloads use the caller's authenticated client. Restrictive bucket policies apply
even if a legacy policy is broad. The business ZIP uses a service-only inventory but reads
each object's bytes through the requester's own Storage session (A4 checkpoint, 18 November
2026). Both export endpoints check `farm_lifecycle`, including owner-only retrieval and its
deadline, and fail closed when that check fails. The ZIP excludes `chat-files` and temporary
`command-audio`, because business ownership is insufficient to read private chats. Archive
names use a bucket, path hash and sanitized basename instead of trusting a stored path.
A restricted or missing object fails the legacy ZIP. The complete export (20261120110000)
lists files with the requester's own session through `export_readable_files` (SECURITY
INVOKER, so Storage row security and the pay gate decide), reads records with that session,
and copies file bytes through it while the requester's page drives the job; the nightly worker
copies only that authorised inventory, with the service role, after `export_job_allowed`
re-checks the requester's role and the lifecycle. Archives live in the private
`farm-exports` bucket (no policy for any signed-in person), are offered only through links
signed for ten minutes after the requester and the window are checked again, and are removed
after seven days or when the reading window ends. A file that cannot be read is retried and
then named in the manifest by bucket, key hash and reason, never by its contents. Notifications include
only a conversation href and generic translated text. Realtime publishes conversation
updates checked by RLS, not message bodies; see [Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes).
An open client's next refresh clears revoked data; already downloaded bytes cannot be recalled.

Draft text is scoped to login/room in sessionStorage and cleared on logout; blob URLs and
microphone tracks are released. Stored draft files are retained and still count toward the
quota. The feature stays unreleased until Claude's manager checks real Storage, Realtime,
phones and the combined A2 lifecycle. Local evidence and remaining limitations are in
`final-dev/REPORT-B2.md`; this is not a production security certification.

- Assistant turns have an atomic per-user database limit and Speech-token requests have
  a bounded per-instance limit. A product-wide distributed WAF/rate-limit policy beyond
  Vercel/Supabase defaults is not yet custom-built.
- "From where" (IP/device) is not yet on the audit trail (FR-1.4 partial). (Superseded: `0510_accounting_export_and_audit_location.sql` records the request IP and user agent with each change.)
- The **public API is application-enforced, not policy-enforced** (§5b). Its correctness
  rests on every route going through `apiSelect` rather than on the database refusing. Treat
  any query under `src/app/api/v1/**` that bypasses the chokepoint as a defect.
- Formal load/pen-test not yet performed (NFR-1/§24 production-readiness gate).
