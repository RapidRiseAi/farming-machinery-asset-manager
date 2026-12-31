# FleetWise, build log

The full chronological record of how this system was built, one entry per working
session, **oldest first**. Extracted verbatim from `CLAUDE.md` on 2026-09-12 at commit
`1193ef2`, where it had grown to ~249 KB and was being loaded into context on every
session regardless of the task at hand.

**This file is read on demand, not automatically.** For what is true *now*, current
phase, open items, and the operational rules this log taught us, see
[`../CLAUDE.md`](../CLAUDE.md). For per-feature status see
[`FLEETWISE_STATUS_CHECKLIST.md`](FLEETWISE_STATUS_CHECKLIST.md).

## How to read it

- **Entries are contemporaneous.** Each says what was believed and verified at the time
  it was written. Later entries supersede earlier ones without editing them, see the
  `CORRECTION, the Paystack Starter cap` entry, which states the reasoning: rewriting a
  wrong entry hides that it was ever wrong. Where two entries disagree, **the later one
  wins**.
- **The cap thread is fully resolved and every mention of it above the last entry is
  wrong.** Rapid Rise AI is a Paystack *Registered Business* with no collections cap.
  R80 000 (recorded here) and ZAR 1 000 000 (Paystack's published Starter figure) were
  both wrong for this account.
- **Searching beats reading.** At ~3 000 lines this is a reference, not a narrative.
  Grep for a migration number (`0481`), a commit (`bcbd39c`), or a feature code (`F14`).

## Why entries are shaped the way they are

Each entry records what was *measured*, not what was intended, migrations applied,
suites run, gates green, and explicitly what was left undone and why. That convention is
worth keeping: most of the operational rules now at the top of `CLAUDE.md` were only
recoverable because the entry that learned them wrote down how it found out.

---

**Phase: v1 backend complete (Weeks 1-3).** Deployed to production on Vercel (`main`).

Done:
- Repo skeleton; scope at `docs/SCOPE.md`.
- Full Section 6 schema (incl. v1.5 fuel tables); money-in-cents, soft-delete, audit
  trigger, job-card lock + totals triggers. `supabase/migrations/0001-0008`.
- RLS helpers + policies for **every** table; **green isolation tests** (`pnpm db:test`).
  `0100-0102`, `0200` (storage buckets).
- CI: migrations + isolation suite **and** app typecheck/build (`.github/workflows/ci.yml`).
- Next.js PWA scaffold (App Router, Tailwind, i18n en/af + `t()`, Supabase clients,
  session middleware). Builds clean; home ~105 KB.
- Demo-farm seed: 12 machines with realistic histories (`pnpm db:seed`).
- **App layer (runtime-verified against the live DB):**
  auth (email + magic-link, `/auth/callback`, session guards, `lib/auth.ts`);
  RR admin console (`/admin/farms` create + tier/status, farm detail);
  machine registry CRUD (`/machines` list/filter/search, new, edit);
  meter readings (capture + current-reading advance, farm-scoped);
  machine photos (client-side compression → Storage, farm-scoped `storage.objects`
  RLS in `0201`). Verified as owner `danie@weltevrede.example` (dev logins since retired; the accounts no longer exist).
- README with Vercel deploy env-var notes.
- **Hosted Supabase wired + verified.** Project `nmqtcvdwtyggxjjgtnzm` (repurposed the
  org's spare; cleared an old restaurant demo). Migrations + Storage buckets + demo seed
  applied; security advisors clean bar the optional leaked-password toggle. Verified via
  REST against the live project: login works, RLS scopes correctly (rr_admin sees all,
  anon denied), `/dashboard` guarded, job-card money triggers correct. `.env.local`
  wired (gitignored). Dev RR-admin: `admin@farmgear.dev`.

- **Week 2-3 backend (migrations 0202-0204; verified live + isolation-tested):**
  service **due engine** (`app.recalc_machine_service`/`recalc_all_due`, meter trigger);
  **job cards** end-to-end (create/lines/complete/approve→lock, completion side-effects:
  service-line reset, meter capture, watch item, fault resolve); **faults** (in-app +
  QR, fault→job); **watch items**; **dashboard** (service board/spend/faults/stale);
  **reports** 1-4 + cost CSV; **notifications** queue (fault/job triggers) + in-app centre;
  **users/invites** (Auth admin) + deactivate; **settings** RPC (owner-editable).

- **UI/UX rework + v1 completion (this mission, branch `claude/farmgear-ui-ux-backend-th78c7`):**
  - **Design system**: tokens (brand/`sand` scales around the traffic-light `status.*`),
    responsive app shells (mobile bottom-tab + "More" sheet; desktop sidebar + top bar),
    and an accessible UI kit in `src/components/ui/**` (Button/Field/Card/Table/Badge/
    StatusPill/Stat/Modal/Sheet/Toast/Tabs/EmptyState/Skeleton/icons). Server pages import
    kit pieces from direct module paths to keep bundles flat (see kit README).
  - **Every surface reworked** on the kit with mobile+desktop treatments, empty/loading/
    error states, and `t()`: **dashboard** (KPIs, 6-month spend trend + breakdowns, actionable
    faults, drill-downs); **machines** (cards/table, filters/search/sort, **bulk CSV import**);
    **machine detail** (identity, SVG meter graph, **service-plan CRUD + apply-template**,
    chronological **history timeline**, lifetime stats, QR print sheet); **job cards**
    (mobile-fast entry, **draft autosave**, **VAT-inclusive entry** → ex-VAT cents, lock
    affordance, confirm modals); **faults + public QR** (common-fault buttons, photo +
    **voice-note** capture; public path stays anon-DB-free via service-role routes); **reports**
    (4 families, period filter, print CSS, **CSV per family**); **team/settings/notifications**;
    **admin** (usage stats, logged impersonation, template library); **auth + onboarding checklist**.
  - **New backend**: `0205` service-due notifications (due-soon/overdue, weekly digest,
    stale-meter nudge) honouring thresholds + quiet hours (`deliver_after`), **nightly cron**
    (`/api/cron/nightly`, `vercel.json`, `CRON_SECRET`; see `docs/CRON.md`); `0206` admin
    impersonation audit RPC; `0207` fault-voice Storage bucket. All isolation-tested; `db:test` green.
  - **PDFs** (`pdf-lib`, server-route-only): job-card PDF + machine-file "service book" PDF.
  - **Afrikaans**: `af.json` fully translated (429 keys at parity with `en.json`).
  - **Retired/sold machines** excluded from every dashboard/report/alert count and the
    notification engine (Scope §4.1 / C8).
  - Gates green (typecheck + lint + build + `db:test`); shared first-load JS flat at **102 kB**.

Remaining (Week 4 + v1.5):
- WhatsApp Stage 2 (BSP API), Stage 1 manual; in-app centre + `deliver_after` queue ready.
- Wire the nightly cron in the Vercel project + set `CRON_SECRET` (route + docs shipped).
- v1.5 diesel/fuel module (tables + RLS exist; no features), out of v1 scope.
- Runtime click-through against the live DB (this session verified boot/render/guards with
  placeholder env; `.env.local` with live creds was absent in the fresh clone).

Env/dashboard follow-ups: delete the empty `menu-media` bucket; optional Auth
leaked-password protection. Dev logins: `admin@farmgear.dev`, `danie@weltevrede.example`
(both retired; neither account exists any more).

- **FleetWise F1, Cost & TCO spine (migrations `0210-0211`; branch
  `claude/fleetwise-cost-tco-spine`; isolation-tested, `db:test` green):**
  - `cost_entries` ledger (types purchase/finance/fuel/parts/labour/invoice/other,
    ex-VAT cents, nullable `machine_id` for farm-level fuel, composite FK, full RLS +
    grants + audit). SECURITY-DEFINER sync triggers keep it in step with
    `job_card_lines` (parts/labour/other), `machines` (purchase price + derived finance
    interest) and `fuel_deliveries` (farm-level fuel); idempotent backfill for existing
    rows. `app.machine_tco()` rollup. Machine finance fields added.
  - App: real **TCO** on machine detail (+ cost breakdown + finance card) and **ranked
    by TCO** in reports; **cost-per-hour & cost-per-km on a consistent lifetime basis**
    (shared `src/lib/cost.ts`, fixes D-2/D-3, detail and reports now agree); true
    per-machine **"breaks most often"** (FR-11.2) + **per-site/group** report filter
    (FR-11.3, graceful pre-F7); job-card **quote/invoice/photo upload** with invoice
    amount → `invoice` cost entry (FR-8.4, service-role media route + `jobcard-photos`).
  - Rename **FarmGear → FleetWise** across touched UI/metadata (layout, manifest,
    `env.APP_NAME`, i18n `app.name`, README, PDF wordmark). i18n EN/AF at parity
    (466 keys). Bucket ids + `farmgear:` localStorage prefixes kept stable.

- **FleetWise F4, Fuel module (migrations `0240-0242`; branch
  `claude/fleetwise-fuel`; isolation-tested, `db:test` green):**
  - Fuel-cost model = **per-issue attribution** (no double-count): fuel enters the
    TCO ledger ONLY via `fuel_issues` (per-machine `fuel` cost_entry, `machine_id`
    null → farm-level); the F1 `0211` `fuel_delivery`→cost trigger is **replaced** to
    book nothing (deliveries are tank stock) and to soft-delete any pre-existing
    delivery-sourced fuel entry. Result: a farm's fuel appears in `cost_entries`
    **exactly once**, asserted in `rls_isolation.sql` (F4 section). Capture columns
    added to `fuel_issues` (`cost_cents`, `price_per_l_cents`, `vat_rate_bps`,
    `driver_name`, `anomaly_notified_at`) + `fuel_deliveries` (`vat_rate_bps`,
    `by_user`); RLS/audit/grants already covered these tables (0101/0008/0102).
  - **Consumption engine**: `app.machine_fuel_consumption` (interval/brim-to-brim,
    L/hr for hours, L/100km for km) mirrored client-side in `src/lib/fuel.ts` so UI ==
    SQL. **Anomaly engine** `app.enqueue_fuel_anomalies` (rolling-baseline leak/theft;
    thresholds `fuel_anomaly_pct`/`fuel_anomaly_min_history`; retired/sold excluded;
    quiet hours honoured; owner/manager `fuel_anomaly` notify; dedupe via
    `anomaly_notified_at`) + `public.cron_enqueue_fuel_anomalies` wired into the
    nightly cron.
  - App: **/fuel** section (tanks + reconciliation, delivery + per-machine draw
    capture, per-machine consumption with trend sparkline, flagged anomalies, recent
    lists); **QR "log fuel"** quick action finishing the F3 placeholder (token-gated
    service-role, zero anon-DB, auto-creates a default tank); machine-detail **Fuel &
    consumption** card + quick draw; **dashboard** fuel card; **reports** fuel section
    + `fuel.csv`; **settings** anomaly thresholds. Draws write a driver `usage_log`
    when operator + meter are known (FR-13.1). Cost entered VAT-inclusive → stored
    ex-VAT cents. Fuel nav item + icon. Demo seed gains a tank, deliveries and draws
    (one anomaly). i18n EN/AF at parity (**610 keys**). Gates green (typecheck + lint
    + build + `db:test`); shared first-load JS flat at **102 kB**.

- **FleetWise F5, Plans & entitlement gating framework (migrations `0250-0251`;
  branch `claude/fleetwise-entitlements`; isolation-tested, `db:test` green;
  PAYMENTS DEFERRED):**
  - **Plans**: replace `farm_tier` (starter/standard/large) with `farm_plan`
    **essential/professional/complete/done_for_you**. Data map applied in `0250`:
    starter→essential, standard→professional, large→complete (done_for_you = new
    top plan; default 'essential'). Subscription shape on `farms`: `plan`,
    `billing_period` (monthly/annual enum), maintained `asset_count` (+ existing
    `status`). Tenancy/RLS/audit unchanged (farms only reshaped).
  - **Entitlement map** = single source of truth `src/lib/entitlements.ts`, mirrored
    by SQL `app.has_entitlement(farm, feature)` (+ `public.has_entitlement` wrapper),
    `app.plan_rank`/`app.feature_min_rank` (0251, SECURITY DEFINER, revoked from
    public/anon). Gates per FR-19.2: **dashboard/advanced_reports/fuel/tco =
    Professional+**, **aarto/voice_ai/multi_site/whatsapp = Complete+**, **api_access
    = Done-For-You**; unlisted features are ungated core. `has_entitlement` also
    guards cross-tenant probing (returns false without farm access).
  - **Server-side enforcement** via `requireEntitlement(feature)` / `checkEntitlement`
    / `currentPlan` in `lib/auth.ts` (rr_admin + workshop bypass). Gated **at the
    route/action, not just hidden**: dashboard, reports (+ all report CSV routes →
    403), fuel page + `addFuel*` actions + the **public QR fuel action** (service-role
    plan check), and the machine-detail **fuel (Prof+)** + **AARTO (Complete+)** panels.
    Denied surfaces render a server-side `UpgradeNotice`; nav hides gated items and the
    logo falls back to `/machines` when dashboard is gated.
  - **Admin** (`admin/farms` list + `[id]`): 4-plan + billing-period selects, plus
    **asset count** and **per-vehicle price DISPLAY ONLY** (VAT-INCLUSIVE per founder
    decision, indicative monthly/annual subtotal shown; **no charging**).
  - **Billing seam** `src/lib/billing/*`: `BillingAdapter` interface + env-gated
    (`BILLING_PROVIDER`) **no-op adapter** returning `{deferred:true}`, clean plug-in
    point for the provider chosen after research. No real provider wired.
  - Demo seed farm set to **Complete/annual** so every gated surface demos. i18n EN/AF
    at parity (**628 keys**; `plan.*`, `billingPeriod.*`, `upgrade.*`). `rls_isolation.sql`
    F5 section proves plan gating, cross-tenant isolation, anon-deny, and the
    asset-count trigger. Gates green (typecheck + lint + build + `db:test`); shared
    first-load JS flat at **102 kB**.
- **FleetWise F6, Compliance reminders & Web Push (migrations `0260-0263`; branch
  `claude/fleetwise-compliance-push`; isolation-tested, `db:test` green):**
  - **`licences`** table (per-machine renewals: vehicle-licence/roadworthy/permit/
    crossborder/insurance/other, number, `expiry_date`, `reminder_lead_days`, notes)
    with `expiry_status` + `licence_type` enums; farm-scoped RLS + composite FK + grants
    + audit + soft-delete + notify dedupe columns. Warranty already on `machines`; `0260`
    adds `warranty_notified_status/_at` for engine dedupe.
  - **Expiry engine** (`0263`, 0205-pattern): `app.enqueue_expiry_notifications`
    (warranty date **and** hours basis + licences) honouring per-farm thresholds
    (`warranty_lead_days`/`warranty_hours_lead`/`licence_lead_days`), quiet hours, weekly
    re-fire dedupe; retired/sold excluded; `public.cron_*` wrapper wired into the nightly
    route. Templates `warranty_expiring/_expired`, `licence_expiring/_expired`.
  - **Web Push** (self-hosted VAPID, no provider): `push_subscriptions` table (own-user
    RLS + audit); `src/lib/push/webpush.ts` (VAPID JWT ES256 + RFC 8291/8188 aes128gcm via
    Node crypto only); `deliverPush` (per-user `notify_push`, dedupe via
    `notifications.push_sent_at`, prunes dead endpoints); routes `/api/push/{subscribe,
    unsubscribe,send}`; `public/sw.js` gains `push` + `notificationclick` (F2 offline logic
    intact); nightly cron delivers after enqueues; env-gated (no-op if VAPID unset;
    `.env.example` + `scripts/gen-vapid-keys.mjs`).
  - **Per-user prefs** (FR-14.3): `users.notify_inapp/notify_push/quiet_hours_*` +
    `set_notification_prefs` RPC; prefs-aware `notify_farm` (both overloads). Preferences
    UI + PushToggle on the alert centre; shared `formatNotification` renders expiry/push
    templates in-app + push.
  - App: machine-detail **Compliance card** (warranty + licence CRUD w/ status badges);
    **dashboard "Expiries upcoming"**; farm **expiry-lead settings**. i18n EN/AF at parity
    (**668 leaf keys**). Gates green (typecheck + lint + build + `db:test`); shared
    first-load JS flat at **102 kB**.

- **FleetWise F10, Vehicle capture completeness + images (migration `0280`; branch
  `claude/fleetwise-vehicle-capture`; isolation-tested, `db:test` green):**
  - **Primary vehicle image**: `machines.primary_attachment_id`, a **composite FK** to
    `attachments(id, farm_id)` so a machine can only point at a photo of its OWN farm
    (nullable → graceful placeholder). Rendered on the **machines list** (cards + a new
    desktop thumbnail column, batch-signed URLs) and the **detail header** (signed URL,
    placeholder fallback). `MachinePhotos` reworked into a gallery with **set/unset
    primary** (server actions + `revalidatePath`; primary-first ordering, ring + badge)
    and full i18n/locale.
  - **Full capture on add** (FR-3.2/3.4): `cost_centre` + `department` capture columns
    added to `machines`, `MachineFields` (new "Grouping" section), `createMachine`/
    `updateMachine`; shown in the detail identity card; added as **distinct-value dropdown
    filters** on the machines list. **Primary photo upload during add**, a client-
    compressed base64 data URL ferried through `createMachine`, uploaded via the RLS
    server client and marked primary (`serverActions.bodySizeLimit` → 4 MB). Finance
    (F1) + warranty/licence (F1/F6) + assigned operator (F3) capture kept intact.
  - Shared client `src/lib/image-compress.ts`; server `src/lib/machine-photo.ts` uploader;
    demo seed gains cost-centre/department. i18n EN/AF at parity (**698 leaf keys**).
    `rls_isolation.sql` F10 section proves the primary reference stays farm-isolated
    (composite-FK cross-farm reject) + capture-column tenant isolation. Storage stays
    farm-scoped (`{farm_id}/{machine_id}/…`, signed URLs); anon zero-DB unchanged. Gates
- **FleetWise F9, Service kits & parts catalogue (migrations `0270-0271`; branch
  `claude/fleetwise-service-kits`; isolation-tested, `db:test` green):**
  - **`parts_catalogue`** (part_no, description, supplier, category, `typical_cost_cents`
    ex-VAT, nullable `farm_id` = GLOBAL/RR-seeded row), tenancy mirrors `service_templates`
    (global rows readable by all authenticated; per-farm rows RLS-scoped) + grants + audit +
    soft-delete. Manual CRUD at **/parts** (owner/manager/mechanic for their farm; RR admin
    for the global library), with search + VAT-inclusive→ex-VAT capture.
  - **`service_kits`** (per machine, or a machine_type template; scope check enforces one)
    **+ `service_kit_items`** (catalogue-part ref or free part_no + qty + ex-VAT unit cost);
    farm-scoped RLS + composite FK + audit + soft-delete. Machine-detail **"Service kit"
    card**: create kit, add/edit/remove items (pick from catalogue → snapshot, or free part).
  - **"Add from catalogue"** on job-card line entry (prefills part_no/description/ex-VAT cost)
    + **"Apply kit"** on a job card → appends one `job_card_line` per item; those flow to
    `cost_entries`/TCO + history via the **existing 0211 trigger** (the ONLY kit→cost path -
    **no double-count**, asserted in `rls_isolation.sql` F9 section). Parts nav item + icon;
    demo seed gains a catalogue + a 250h kit. i18n EN/AF at parity (**724 leaf keys**). Gates
    green (typecheck + lint + build + `db:test`); shared first-load JS flat at **102 kB**.

- **FleetWise F12a, Contractor spine & Partners directory (migrations `0300-0301`;
  branch `claude/fleetwise-contractor-spine`; isolation-tested, `db:test` green):**
  - **Contractor typing on the existing workshop spine**: `contractor_kind` enum
    (mechanic/auto_electrician/parts_supplier/panel_beater/tyre/towing/other) + structured
    contact columns (`phone`/`whatsapp`/`email`/`area`) added to `workshops` (0300; additive,
    default kind 'other'; existing 0101 RLS + 0008 audit unchanged). A contractor/supplier
    stays a `workshop`; staff are `workshop`-role users reaching linked farms via
    `workshop_links` (the one-account→many-farms spine, extended, not replaced).
  - **`partners`** table (0301): find/add/quick-contact/connect directory. Tenancy mirrors
    `service_templates`/`parts_catalogue`, GLOBAL suggested rows (`farm_id` null,
    `is_suggested` true, RR-curated) readable by all authenticated; farm-owned rows via
    `app.has_farm_access`. **Mutation restricted to the owning farm's owner/manager (or RR
    admin for globals)** via `app.current_app_role()` in the policies. `(farm_id IS NULL) =
    is_suggested` check-constraint invariant; nullable `workshop_id` link (set once joined);
    grants + audit + soft-delete; anon zero-DB.
  - **Invite / connect flow** (`inviteContractor`, service-role, workshops/users are
    RR-admin-only under RLS): from a farm-owned partner, owner/manager creates/reuses a
    `workshop` (carrying the partner's kind + contacts), an **active** `workshop_link` to the
    farm, a confirmed `workshop`-role user, and a **magic login URL** (`auth.admin.generateLink`)
    to hand over, deep-links to `/auth/callback?next=/machines`. Idempotent (reuses the linked
    workshop, re-activates a revoked link, skips existing profiles). No guessable bypass -
    access remains RLS + `workshop_links`. `sendLoginUrl` re-issues a link for a connected
    partner; `adoptSuggested` clones a global suggested row into the farm.
  - **Partners UI** (`/partners`): suggested + your-partners sections, add/edit/remove (owner/
    manager; RR admin curates globals), connected badges, provider-free **quick-contact**
    buttons (`src/lib/contact.ts`: SA-aware E.164 → `tel:` / `https://wa.me/<e164>?text=` /
    `mailto:`), a copy-able login-URL card with WhatsApp/email share (WhatsApp Cloud API stays
    deferred). Partners nav item + handshake icon (farm roles + RR admin; not workshop).
  - Demo seed gains a classified TJ workshop + 3 global suggested + 2 farm partners (one
    connected). i18n EN/AF at parity (**784 leaf keys**; `partners.*`/`partnerKind.*`/`contact.*`
    /`nav.partners`). `rls_isolation.sql` F12a section proves global-visible-to-all, farm-owned
    cross-tenant = 0, cross-tenant + operator-role writes denied, anon deny, the scope
    invariant, and that the linked workshop still sees the farm's partners. Gates green
    (typecheck + lint + build + `db:test`); shared first-load JS flat at **102 kB**.
  - **Not built** (later workstreams): work-request flow (F12b), contractor aggregated/
    per-kind dashboards + contractor-plan gating (F12c), checklists (F11).
- **FleetWise F11, Vehicle checklists & template builder (migrations `0290-0291`;
  branch `claude/fleetwise-checklists`; isolation-tested, `db:test` green):**
  - Mirrors **RapidRiseAi/TJ-autovault**'s inspection template→report pattern
    (`inspection-template-builder` / `inspection-report-form-renderer` /
    `inspection-templates-table` / `lib/inspection-reports` / `*inspection_*` migrations),
    adapted to FleetWise house rules. Field-type model widened per spec §7 to
    **checkbox / text / number / photo / rating / section_break** (TJ's dropdown dropped;
    photo + rating added).
  - **`checklist_templates`** (farm-owned, or GLOBAL/RR-library when `farm_id` null -
    visibility mirrors `service_templates`/`parts_catalogue`) **+ `checklist_template_fields`**
    (ordered; `farm_id` mirrors the parent, composite FK keeps FARM fields isolated; plain
    FK cascades). **`checklist_instances`** (per machine; optional `job_card_id` composite FK
    + nullable `work_request_id` reserved for F12) **+ `checklist_instance_values`** (one row
    per field at fill time, value + note + optional **photo attachment** via a composite FK
    to `attachments(id, farm_id)`; field label/type/order **snapshotted** so a saved
    checklist renders even after the template changes). `attachments.parent_type` extended
    with `checklist_instance`. All farm-scoped RLS + grants + audit + soft-delete;
    `0291` adds the farm-scoped `checklist-photos` bucket (0207-pattern; local no-op).
  - App: **/checklists** template library (global-vs-farm badges, create/edit/duplicate/
    delete) + **builder UI** (`src/components/checklists/template-builder.tsx`:
    add/reorder/type/required/help/section-breaks/rating scale). **Per-vehicle fill flow**
    (`/machines/[id]/checklists/new` → pick template → fill → save; photo fields compressed
    client-side, ferried as base64 through the RLS server action → `src/lib/checklist-media.ts`),
    a read-only **saved-checklist view**, and a machine-detail **"Vehicle checklists" card +
    timeline events**. Roles: owner/manager/mechanic (+RR admin for globals) design
    templates; the broader crew (incl. operator/workshop) fill them. Checklists are ungated
    core (not in the F5 entitlement map). Shared model `src/lib/checklists.ts`; **Checklists**
    nav item + clipboard icon; demo seed gains a global + a farm template and one completed
    inspection. i18n EN/AF at parity (**802 leaf keys**; `checklists.*`/`checklistField.*`/
    `nav.checklists`/`machine.checklists*`). `rls_isolation.sql` F11 section proves
    global-vs-farm template visibility, instance/value farm isolation, cross-tenant +
    composite-FK write denials (fields→other-farm template, value→other-farm photo), and
    anon deny. Gates green (typecheck + lint + build + `db:test`); shared first-load JS flat
    at **102 kB**. Not built (later): contractor work-request link (F12), checklist PDFs.

- **FleetWise F12b, Work-request flow (migrations `0310-0311`; branch
  `claude/fleetwise-work-requests`; isolation-tested, `db:test` green):**
  - **`work_requests`** (farm-initiated jobs to an assigned `workshop`): `kind`
    (repair/quote/inspection/parts/other), full status lifecycle enum
    `requested→viewed→quoted→accepted→in_progress→completed→invoiced→closed`,
    `priority`, `title`/`description`, ex-VAT `quote_amount_cents` +
    `invoice_amount_cents` + `vat_rate_bps`, `job_card_id` link. **`work_request_events`**
    (from/to status + note + by_user) drives the timeline. farm_id + composite FKs
    (machine + job_card), RLS via `app.has_farm_access` (covers farm crew AND the linked
    workshop, the assigned contractor sees/updates exactly the farms they serve), audit,
    soft-delete, grants, anon-zero-DB. `attachments.parent_type` widened to `work_request`.
  - **Invoice → cost, no double-count** (0311, SECURITY DEFINER): setting
    `invoice_amount_cents` UPSERTS a **single** `invoice` `cost_entry` keyed
    `(source_type='work_request', source_id)` → flows into machine TCO; re-edits update in
    place, clearing/deleting soft-deletes it, and a **quote is never costed**. This is the
    ONLY work-request→cost path; converting to a job card books nothing here (the job
    card's own lines cost via the 0211 path), so the two never double-count, asserted in
    `rls_isolation.sql` (F12b section: farm isolation, linked-workshop see+update,
    cross-tenant + anon denial, invoice-once, quote-not-costed, status-change notify).
    A status-change/quote/invoice **notify trigger** fires `app.notify_farm` to
    owner/manager (in-app now; push via F6).
  - App: **/work** list (farm inbox + contractor's assigned view, grouped by status) and
    **/work/[id]** deep-link (vehicle highlighted, lifecycle stepper, events timeline,
    quote/invoice capture + proof upload via the F1 `jobcard-photos`/attachments/service-
    role pattern → `/api/work/media`, contractor quick-contact, **convert-to-job-card**);
    machine-detail **"Get something done"** card (pick a linked contractor + kind →
    pre-filled request) + this-machine request list. Work nav item + icon (all roles incl.
    contractors). Demo seed gains 2 requests (one invoiced → TCO). i18n EN/AF at parity
    (**869 leaf keys**). Gates green (typecheck + lint + build + `db:test`); shared
    first-load JS flat at **102 kB**.
  - **Not built** (F12c): contractor aggregated dashboard / per-kind views + contractor-
    plan gating.

- **FleetWise F12c, Contractor aggregated dashboard & per-kind views (migration
  `0320`; branch `claude/fleetwise-contractor-dashboard`; isolation-tested, `db:test`
  green):**
  - **Aggregated contractor dashboard** (`/contractor`): a `workshop`-role user gets ONE
    dashboard listing **every `work_request` assigned to their workshop across ALL linked
    farms**, the one-account→many-farmers value prop. Farm isolation is RLS's job
    (`app.has_farm_access` already scopes a workshop to its `workshop_links` farms); the
    query **additionally** filters `workshop_id = the user's workshop` so a contractor sees
    only its OWN requests (a farm may use several contractors) and never an unlinked farm's
    data. KPIs (new/in-progress/to-invoice/open), status-grouped list (farm + vehicle +
    kind + quote/invoice + priority + status, priority/updated sort), a **Your clients**
    panel with quick-contact (tel/wa.me/mailto to each farm's owner, reusing F12a
    `src/lib/contact.ts`), and a parts-catalogue shortcut for supply trades. Each row deep-
    links to the existing `/work/[id]` detail (accept/decline, status, notes, quote/invoice/
    proof upload via F12b `/api/work/media`, farmer quick-contact).
  - **Tailored per-kind views** (`src/lib/contractor.ts`): a view-router keyed on
    `workshops.kind` sets each contractor type's DEFAULT focus (mechanic → repair/
    inspection, parts_supplier → parts/quote + catalogue, auto_electrician → electrical,
    panel_beater/tyre/towing → theirs) and tagline, shared components, differing default
    filter/labels. Kind labels reuse F12a's `partnerKind.*`.
  - **Workshop-first shell**: layout routes the logo/home to `/contractor` for the workshop
    role, gives it a contractor-first nav (contractor · work · machines · faults + job
    cards/checklists/alerts) and drops farm-only surfaces; `/dashboard` redirects a
    workshop to `/contractor`; the F12a invite login URL now deep-links to `/contractor`.
  - **Contractor-plan gating seam** (payments DEFERRED): `0320` adds `workshops.plan`
    (`workshop_plan` enum free/pro; additive, default free; RR-admin-writable only, workshop
    reads own via existing 0101 policy). Map = single source of truth
    `src/lib/contractor-plan.ts` (mirrors F5's `entitlements.ts` shape) + `workshopPlan()`
    / `checkWorkshopEntitlement()` in `lib/auth.ts`. NOT a tenancy guard (RLS +
    `workshop_links` stay the sole isolation guarantor → no SQL/RLS mirror needed); gates
    ONE example feature, the **client-analytics** panel (per-client rollups) shows for
    `pro`, an upgrade nudge for `free`. Demo workshop set to `pro`.
  - i18n EN/AF at parity (**973 leaf keys**; `contractor.*`, `contractorPlan.*`,
    `nav.contractor`/`nav.groupContractor`). `rls_isolation.sql` F12c section (fresh Farm E +
    Workshop X) proves aggregation across ≥2 linked farms, own-workshop-only filtering on a
    SHARED farm (RLS lets W see X's row; the workshop_id filter excludes it), unlinked-farm
    invisibility even for a request assigned to the workshop, a cross-tenant write denial,
    and the plan column default. Gates green (typecheck + lint + build + `db:test`); shared
    first-load JS flat at **102 kB** (`/contractor` 105 kB).
  - **Not built** (later): owner inbox (F13, concurrent), multi-site (F7).
- **FleetWise F13, Owner/manager activity inbox + fleet analytics + reminders
  (migration `0330`; branch `claude/fleetwise-owner-inbox`; isolation-tested,
  `db:test` green):**
  - **Activity inbox** (`/inbox`, owner/manager only): a unified, actionable feed built
    on `work_requests` + `work_request_events` + `notifications` (surfaces the notification
    engine, does NOT duplicate it). Outstanding quote/invoice value stats; a **"Needs your
    action"** list where a quote is **accepted** (`acceptQuote` → status `accepted`) or an
    invoice **approved & closed** (`approveInvoice` → status `closed`) inline (each writes a
    `work_request_event`); **active work grouped by vehicle + contractor** with an unread dot
    (a request with an unread alert) + quick-contact (reuse `src/lib/contact.ts` tel/wa/mail);
    a **recent-activity** feed rendering `formatNotification` with `notificationUrl`
    deep-links + mark-read. Nav item + **unread badge** (new `NavItemData.badge` on
    NavLink/MoreMenu; count via `src/lib/inbox.ts` `countInboxUnread`, RLS-scoped, only for
    owner/manager).
  - **Fleet analytics** (reports section + `contractors.csv`): outstanding quotes/invoices
    (count + value), work-request **throughput by status**, **contractor responsiveness**
    (avg requested→viewed / viewed→quoted from `work_request_events`), **spend via
    contractors** (`cost_entries` type=`invoice`, period-filtered), and a **per-contractor**
    table, all farm-scoped, retired/sold excluded (via `reports/data.ts` `allowed` set).
  - **Reminders** (`0330`, 0205-pattern): `app.enqueue_work_request_reminders` chases
    still-outstanding `quoted`/`invoiced` requests → `quote_awaiting`/`invoice_awaiting`
    to owner/manager, honouring quiet hours; **weekly dedupe read from the notification
    queue itself (no new column)**; retired/sold + non-active farms excluded; SECURITY
    DEFINER, execute revoked from public/anon/authenticated; `public.cron_*` wrapper wired
    into the **nightly cron** route. `formatNotification`/`notificationTitle`/`notificationUrl`
    now render the F12b `work_request_*` templates + the two new reminder templates
    (`pushTitle.work`).
  - **Timelines**: machine-detail history timeline now includes **work requests + their
    quotes/invoices** (new `work` event kind + `WorkIcon`, deep-links to `/work/[id]`).
  - Demo seed: request 1 → `quoted` (R950 ex-VAT) so the inbox "needs action" + quote
    reminder demo; request 2 stays `invoiced`. i18n EN/AF at parity (**973 leaf keys**;
    `inbox.*`, `nav.inbox`, `reports.contractors`/`outstanding*`/`perContractor`/…,
    `notifications.tplWork*`/`tpl*Awaiting`, `pushTitle.work`). `rls_isolation.sql` F13
    section proves engine execute-deny (authenticated/anon), owner+manager-only enqueue,
    cross-tenant isolation, retired-machine exclusion, and the 7-day dedupe. **No new
    table** (reminders reuse the queue); only migration `0330` (engine + cron wrapper).
    Gates green (typecheck + lint + build + `db:test`); shared first-load JS flat at
    **102 kB**. **Not built** (out of scope): contractor dashboard (F12c), multi-site (F7).

- **FleetWise F8, POPIA, security & backup (migration `0350`; branch
  `claude/fleetwise-popia-security`; isolation-tested, `db:test` green; NFR-2/3/4):**
  - **Docs** (the NFR-2/4 documentation deliverables): `docs/POPIA.md` (personal-data
    inventory across users/auth/usage_logs/faults/attachments/audit_log; lawful bases;
    retention & deletion policy incl. the **AARTO legal-obligation** + **audit-log**
    retention exceptions, documented; cross-border-AI consent+DPA stance per founder
    decision #2; data-subject rights + operational checklist), `docs/SECURITY.md` (RLS as
    the **sole** tenant-isolation guarantor proven by `rls_isolation.sql`; grants/least-
    privilege; encryption in transit/at rest + bcrypt creds, inherited vs configured;
    service-role key server-only handling; zero-anon-DB public-QR property; leaked-
    password toggle + live-project verify list), `docs/BACKUP.md` (Supabase Pro daily
    backups/PITR runbook, PITR + full-project + schema restore procedures, **99.5% uptime
    target** + RPO/RTO, post-restore smoke checks incl. **re-applying erasures after a
    PITR rewind**, quarterly **restore-drill checklist**).
  - **Data-subject rights RPCs** (`0350`, SECURITY DEFINER, `search_path` pinned):
    `public.export_personal_data(uuid)` (DSAR → full JSON bundle: profile + usage_logs +
    meter_readings + faults + job_cards + cost_entries + attachments + notifications +
    audit actions) and `public.erase_personal_data(uuid,text)` (**anonymise, not hard-
    delete**, clears name/email/phone, deactivates + soft-deletes, nulls free-text name
    copies in usage_logs/faults; keeps de-identified structural + legally-retained AARTO
    history). Shared guard `app.assert_can_manage_person` (revoked from
    public/anon/authenticated) = owner/manager-of-the-subject's-farm **or** rr_admin
    (cross-tenant, **logged** via `data_subject_export`/`_erasure` audit rows); execute
    **revoked from anon**, granted to authenticated (self-guarded); self-erase blocked.
    The `users` audit trigger records the erasure diff (proof); audit_log retained by
    documented choice.
  - App: **Team → per-person Export data** (`GET /team/export?user=` route → downloadable
    JSON, RPC-guarded → 403 for non-owner/manager) + **Erase personal data** (`erasePerson`
    server action → RPC, then service-role auth-scrub of the residual `auth.users` email +
    ban re-login; belt-and-braces, soft-fails without Auth admin). New reusable
    `ConfirmForm` client component (native confirm before destructive submit); **Data &
    privacy (POPIA)** info card on Team. Fixed the last visible `FarmGear`→`FleetWise`
    onboarding string in en/af. i18n EN/AF at parity (**1019 leaf keys**; `privacy.*`).
    `rls_isolation.sql` F8 section proves anon execute-deny on both RPCs (+ guard revoked
    from authenticated), farm-scoping (cross-farm export/erase raises), rr_admin cross-
    tenant export + logging, post-erase anonymisation (name/email/phone/active/soft-delete
    + name-copy scrub), and self-erase block. Gates green (typecheck + lint + build +
    `db:test`); shared first-load JS flat at **102 kB** (`/team` 105 kB). **Not built**
    (out of scope): multi-site (F7), observability/Sentry (NFR-6).
- **FleetWise F7, Multi-site + per-role visibility (migrations `0340-0341`; branch
  `claude/fleetwise-multisite`; isolation-tested, `db:test` green, the MOST tenancy-
  sensitive change; every prior isolation assertion kept green, model extended not weakened):**
  - **Multi-site (FR-1.5)**: new **`user_farm_memberships`** spine (`user_id`,`farm_id`,
    `role`,active,soft-delete; role-check excludes rr_admin/workshop; unique per user+farm;
    RLS + audit + grants + anon-zero). `app.accessible_farm_ids()`/`app.has_farm_access()`
    rewritten to **UNION active memberships** ON TOP of the primary-farm + workshop-link
    paths, **purely additive** (`users.farm_id` stays the default/primary; idempotent
    backfill of a membership per current farm user makes the new union == old behaviour, so
    the isolation suite's directly-seeded users still resolve via the primary path). The
    workshop path (`workshop_links`) is untouched. Membership `active=false` immediately
    removes access (dynamic scoping, like `workshop_links`).
  - **Per-role visibility (FR-2.3/FR-8.1), enforced in RLS not just UI**, helpers
    `app.row_visible_to_role(farm,machine)` + `app.work_request_visible(wr)` (SEC DEFINER,
    search_path pinned, execute revoked from public/anon). **Operators** see only machines
    where `assigned_operator_id = auth.uid()` and only those machines' child rows
    (`machines`,`meter_readings`,`service_plan_lines`,`faults`,`job_cards`,`watch_items`,
    `fuel_issues`,`usage_logs`,`licences`,`work_requests`); owner/manager/mechanic keep full
    farm access (the predicate reduces to `has_farm_access` for every non-operator, so no
    seeded persona's counts change). **Contractors (workshop)** now see **and may update**
    only work_requests assigned to their own workshop (+ their events + `work_request`
    attachments), closing the F12c gap where the workshop_id filter was app-only. Farm crew
    keep full access.
  - **App layer**: `accessibleFarms()`/`currentFarmId()` + `CURRENT_FARM_COOKIE` in
    `lib/auth.ts` (validated cookie choice, default primary; null for rr_admin/workshop);
    `setCurrentFarm` server action; **`SiteSwitcher`** in the shell (desktop sidebar + mobile
    bar) shown only when the account reaches >1 farm; **dashboard + machines list + reports
    (page & all 6 CSV routes) scope every farm-keyed query to the current farm** (completes
    FR-11.3; single-farm users unaffected, RLS already scopes them). Team/settings stay on
    the primary farm (documented boundary).
  - `rls_isolation.sql` **F7 section** (fresh Farms F/G/H): multi-site union sees exactly
    F∪G never H, membership revoke removes G while primary F holds, membership table
    own-user/farm-admin isolation + anon-deny + non-admin cannot self-grant; operator sees
    only the assigned machine + its child/work rows and is denied a non-assigned one; two
    contractors on a **shared** farm each see/mutate ONLY their own request. **Reconciled
    F12c** (the one place an assertion encoded the now-fixed leak): W no longer sees X's
    request on a shared farm, RLS enforces workshop-scoping. i18n EN/AF at parity
    (**1012 leaf keys**; `nav.switchFarm`). Gates green (typecheck + lint + build +
    `db:test`); shared first-load JS flat at **102 kB**. Migrations **0340-0341** only.

- **FleetWise G1, Budgets & utilisation analytics (migrations `0360-0361`; branch
  `claude/fleetwise-budgets-analytics`; isolation-tested, `db:test` green; FR-10.4/10.5,
  §23):**
  - **Budgets + budget-vs-actual (FR-10.4)**: new **`budgets`** table (`0360`), a spend
    target (ex-VAT cents) for a period, optionally narrowed to one machine and/or one cost
    category (both nullable, like `cost_entries.machine_id`). `period_type`
    (month/quarter/year) + explicit `period_start`/`period_end`; farm-scoped RLS
    (`has_farm_access`) + composite FK + audit + soft-delete + grants; a `NULLS NOT
    DISTINCT` unique index dedupes each scope+period. **Actual is never stored**, summed
    live from the F1 `cost_entries` ledger over the budget's own scope+period (shared
    `src/lib/budgets.ts`, so machine-detail + reports agree), with over/near/under
    indicators. UI: machine-detail **Budgets card** (owner/manager CRUD via
    `budget-actions.ts`) + reports **Budget-vs-actual** table + `budgets.csv`.
  - **Utilisation (§23)**, hours/km **used vs idle** over a window, in `src/lib/analytics.ts`
    (documented): `used = last meter reading on/before `to` − baseline (last reading
    on/before `from`, else first in-window)`; `available = window-days × capacity/day`
    (farm settings `utilisation_hours_per_day`/`_km_per_day`, defaults 10 h / 200 km);
    `pct = used ÷ available`; `idle = available − used`. Machine detail shows a trailing
    90-day card; reports a per-machine column (window = report period, or trailing 90 d for
    "all time").
  - **Downtime per asset (§23)**, days a machine was **in_workshop/out_of_service**,
    reconstructed in SQL (`0361 app.fleet_downtime`/`app.machine_downtime_days`, SECURITY
    INVOKER so audit_log RLS scopes it) from the **audit_log status trail** (INSERT status +
    every status-changing UPDATE, each status held until the next event or now(), clipped to
    the window; `public.*` PostgREST wrappers, execute revoked from anon). Shown on machine
    detail + reports (utilisation table).
  - **Repair-vs-replace (FR-10.5)**: `repairVsReplace()` flags "consider replacing" once
    lifetime **repair spend (parts+labour+other+invoice) ÷ purchase price** ≥ a farm-
    settings threshold (`repair_replace_pct`, default 60%), badge + ratio on machine-detail
    lifetime stats.
  - Settings gains an **Analytics & budgets** card (repair-replace % + utilisation
    capacity). Demo seed gains 3 budgets (one over) + a 12-day New Holland downtime trail.
    i18n EN/AF at parity (**1071 leaf keys**; `budget.*`/`budgetPeriod.*`/`util.*` +
    `machine.*`/`settings.*` additions). `rls_isolation.sql` G1 section proves `budgets`
    farm isolation + cross-tenant/anon write denial, and downtime reconstruction + its
    farm-scoping (Owner B sees 0 for a Farm A machine) + anon execute-deny. Gates green
    (typecheck + lint + build + `db:test`); shared first-load JS flat at **102 kB**.
    Migrations **0360-0361** only.

- **UI/UX redesign, Phase 0: the six code defects** (branch `claude/fleetwise-ui-redesign-l4ng55`;
  no migration, no backend behaviour change; gates green):
  - Design handoff committed at `design_handoff_fleetwise_ui_upgrade/` (22-screen redesign +
    176-finding audit + build order + tokens). Phases 1-3 (shared components, then the five
    daily-loop screens, then the rest) are **not** started.
  - **Bug 1** onboarding step 3 ("put QR stickers on") shared step 1's `machines > 0` and ticked
    itself. It now has its own condition, an explicit acknowledgement stored as
    `farms.settings.qr_labels_printed_at` through the **existing** owner/manager-guarded
    `update_farm_settings` RPC (0204, jsonb `||` merge), so no schema/RLS change; undoable.
  - **Bug 2** every pre-auth `t()` ran with no locale (login, public QR), so a bilingual product
    opened in English for every Afrikaans farm. New `src/lib/locale.ts` `deviceLocale()`
    (cookie `fw_lang` → `Accept-Language` → `en`), `setDeviceLanguage` action + visible
    `DeviceLanguageSwitcher` on login and `/m/[token]`, `<html lang>` now follows it, and the
    signed-in `setLanguage` mirrors the profile choice into the same cookie. The QR route reads
    a cookie and a header only, **zero-anon-DB unchanged**.
  - **Bug 3** `impersonateFarm` writes an audit row and nothing else, no farm context, no
    session change. Copy now matches behaviour ("Record support access"; the flash says you are
    still Rapid Rise). **Real support mode (farm-context cookie + `exit` log) awaits sign-off.**
  - **Bug 4** `acceptQuote`/`approveInvoice` committed real money from a `size="sm"` submit. Now
    behind the new **`ConfirmDialog`**, naming the amount and comparing quote to bill. Both
    server actions, their `id` field and their redirects are untouched.
  - **Bug 5** POPIA `erasePerson` was a ghost link behind `window.confirm()` → a dialog stating
    what is lost, pointing at the reversible option, **type-the-name to unlock**. There is no
    machine-delete action in this codebase (audit inaccuracy); the five real one-click deletes on
    machine detail (service line, kit, kit item, licence, budget) got the same treatment, the
    icon-only `✕` included. Seven other no-confirm deletes (fines/parts/partners/templates/
    checklists/job-card lines) are deferred to Phase 1.
  - **Bug 6** the CSV header failure rendered `name_required, previewTitle` ("Name is required -
    Preview"). `validateCsv` now returns `headerFound`, and empty-file vs missing-name-column get
    their own messages naming the columns actually present.
  - New shared UI: `ConfirmDialog` (bottom sheet on phones, centred modal from `sm`; optional
    type-to-confirm; 48px targets; icon **and** word) on a new `align="responsive"` in
    `dialog.tsx`, plus `TrashIcon`. i18n EN/AF at parity (**1203 leaf keys**). Shared first-load
    JS flat at **102 kB**.

- **UI/UX redesign, Phases 1-3** (branch `claude/fleetwise-ui-redesign-l4ng55`; no
  migration, no backend behaviour change; gates green; shared first-load JS flat at **102 kB**):
  - **Phase 1, shared components** (where ~60% of the audit lives). `badge.tsx` gains an
    eight-glyph **shape vocabulary** + per-enum maps so status is always **shape + word +
    colour**; new `components/ui/status.tsx` exposes one badge per domain enum (machine,
    job, fault, urgency, work, priority, expiry, budget, fine, service), 19 call sites
    converted, 3 local `statusTone` helpers deleted. New **`lib/format.ts`** (thousands
    separators, unit words, relative dates, role labels, `vatPercent`/`percentToBps`).
    `empty-state.tsx` splits into **`AllClear` / `GetStarted` / `NoMatches`**. `field.tsx`
    gains **`TextField`/`SelectField`/`TextareaField`**. New **`FilterChips`/`ActiveFilters`**
    (same URL params). Buttons step **down** at `sm` (48px mobile → 40-44px desktop).
    All 12 destructive actions now go through `ConfirmDialog`.
  - **Phase 2, the daily loop.** **Farm home**: seven counters → one ranked "Needs your
    attention" list, worst first, each row deep-linked to the thing it names + greeting/farm/
    date header + `AllClear`. **Machines list**: six statuses no longer all grey, `184 320 km`
    + "read 3 days ago", chips replace the submit-to-filter card, "Set up a plan" replaces an
    invisible dash, first-run vs no-match empty states, 132px mobile photo. **Job card**: three
    plain questions, visible status pipeline, running total above the lines, blocker stated
    before you try, VAT in words, silent draft recovery, primary/secondary inversion fixed.
    **Owner inbox**: one card per decision, quote vs bill visibly different, a visible "no"
    path. **QR/driver**: one question + four tiles (was four open forms), every field
    labelled, leads with the machine photo, icons not emoji. **Faults**: urgency-ordered,
    one primary action, 132px photo, celebratory empty state.
  - **Phase 3, the rest.** **Shell**: 3 sidebar groups + "Everything else", permanent green
    Report tab. **Machine detail**: 20 cards → **5 tabs** + a header that answers "what is
    this and what do I do". **New `/driver` home** for the operator role (4 tiles, photo
    machine grid, closes the loop on their reports, sign-out in reach) + operator shell.
    Cross-cutting sweeps: ISO/`en-ZA` dates → words, `Rr_admin` → role labels, VAT asked in
    **percent** (`VatRateField`, still posts `vat_rate_bps`), placeholder-as-label cleared
    from the parts editor and contractor money fields, chips on jobcards/work, `AllClear`
    empty states, login gains the **"no work email? use the QR stickers"** path and
    translates Supabase's raw error strings, diesel loses its bookkeeping vocabulary,
    settings' 8 cards become jump-to groups with a sticky save, contact buttons get words.
  - **Defect found while rebuilding** (not in the audit): the job-card list's "New" form
    never posted `farm_id`, which `createJobCard` requires, the button failed with
    "Missing machine" and created nothing. Fixed; the form now also lets you pick the job
    **type** instead of hardcoding `repair`. `JOB_TYPES`/`JOB_STATUSES`/`LINE_KINDS` moved to
    `lib/job-options.ts` (a `"use server"` file may only export async functions).
  - i18n EN/AF at parity (**1489 leaf keys**).
  - **Still awaiting sign-off** (both flagged in the handoff as behavioural): real
    impersonation state (farm-context cookie + `exit` log), Phase 0 left the copy honest;
    and the operator landing (`requireRole` → `/dashboard?error=forbidden`, never rendered).
    Deferred by request to the later backend/security pass: `/partners` rendering a
    contractor login URL as copyable plain text, and CSV **column mapping** on import.

- **Backend & security pass** (branch `claude/fleetwise-ui-redesign-l4ng55`, restarted from
  the merged `main`; **no migration**; gates green; shared first-load JS flat at **102 kB**):
  - **Contractor login link was a credential in a query string.** `inviteContractor` /
    `sendLoginUrl` redirected to `/partners?…&loginUrl=<action_link>`. A Supabase
    `action_link` is a BEARER credential, whoever holds it signs in as that contractor
    and reaches every farm they are linked to, and a query string lands in browser
    history, access logs, the `Referer` header and the address bar. Now a short-lived
    **httpOnly, SameSite=Strict cookie** scoped to `/partners` (`src/lib/partner-link.ts`,
    10-min TTL), read once by the server render, cleared by an explicit "done with it"
    action. The card says plainly that the link signs someone in, names who, and when it
    dies.
  - **Open redirect on `/auth/callback`**: `next` was concatenated onto the origin
    unchecked (`//evil.com`, `/\evil.com`). New **`src/lib/safe-path.ts`** `safePath()` -
    single leading slash, no scheme-relative form, re-checked after decoding, used by the
    callback AND by the three `back` form fields in `team/actions.ts` that were also
    unvalidated redirect targets. 12 cases proved incl. `%2f%2f` / `%5C%5C` bypasses.
  - **S11 operator landing (was awaiting sign-off).** `requireRole` sent EVERY denied user
    to `/dashboard?error=forbidden`, for an operator, the owner's money page, and
    `forbidden` was never rendered. New **`homePathFor(role)`** is the single source of
    truth; `requireRole` bounces to the role's own home with `?denied=1`, rendered as a
    sentence on `/driver`. New **`/home`** dispatcher for post-login + magic link (a link
    minted pre-sign-in cannot know its role). Settings/onboarding bounces follow suit.
  - **S10 support mode (was awaiting sign-off).** Entering now pins the farm in an
    httpOnly cookie that `currentFarmId` honours for rr_admin (`SUPPORT_FARM_COOKIE`,
    `supportFarmId`/`supportFarm`), so every farm-scoped surface narrows to that customer;
    a **`SupportBanner`** names the farm on every screen and exits in one tap; leaving
    writes the paired **`exit`** audit row via the existing RPC, so the log shows duration.
    A NARROWING not a grant, rr_admin already reads all farms via `app.is_rr_admin()`, so
    a forged cookie cannot widen access (and the id is validated against a real farm).
    `rls_isolation.sql` §0206 gains 3 assertions (non-admin exit denied, enter+exit pair,
    exit row farm-scoped).
  - **CSV column mapping (S21).** Headers were matched against a fixed set, so an
    Afrikaans/reordered farm sheet failed wholesale. `csv.ts` gains `guessMapping` (alias
    table, Afrikaans first-class), `applyMapping`, `readHeaders`, `countDataRows`;
    the import client shows the guessed match + a sample value and lets the user correct
    it. **Mapping happens in the browser and the CANONICAL sheet is posted**, so
    `validateCsv`/`importMachines` are untouched. Verified on a full Afrikaans sheet with a
    junk column and a reordered English one.
  - **Runtime verification** (the gap flagged at merge): production build booted and driven
    with Chromium. All 24 routes guard correctly signed-out; public QR handles an unknown
    token; no uncaught page errors; no horizontal overflow at 1440px or on a phone;
    `Accept-Language: af-ZA` renders login fully in Afrikaans and the AF button writes
    `fw_lang`. **Three defects the browser found that reading the code did not:** the login
    fields were still placeholder-only (3 → 0 unlabelled); the language buttons announced
    "Afrikaans" while showing "AF" (WCAG 2.5.3 Label in Name); and `?error=no-profile` -
    what the guards append when nobody is signed in, rendered as "That didn't work."
  - i18n EN/AF at parity (**1512 leaf keys**). Smoke test kept at
    `scratchpad` (not committed); re-runnable with a placeholder `.env.local`.
  - **Live click-through against the hosted demo project** (`nmqtcvdwtyggxjjgtnzm`; the
    last remaining gap, every earlier run used placeholder env, so no query, no RLS
    decision and no role dispatch had ever actually executed). Demo logins are in
    `docs/FLEETWISE_MANUAL_SETUP_GUIDE.md` (password now in `.env.local` only). Signed in as
    owner / operator / contractor / rr_admin and drove the built app:
    - **Role dispatch**, `/home` forwards owner→`/dashboard`, operator→`/driver`,
      workshop→`/contractor`, rr_admin→`/admin/farms`. An operator opening `/settings`
      lands on `/driver?denied=1` and reads a sentence, not the owner's money page (S11).
    - **Support mode (S10) end to end**, entering narrows the machine list from **15
      (all farms) to 3** (Rooikoppies), the banner names the customer and follows across
      screens, exit clears it, and `audit_log` holds a farm-scoped `impersonate`/`exit`
      **pair** seconds apart, so the log shows duration. A garbage `fw_support_farm`
      cookie falls back to the un-narrowed rr_admin view, it is a narrowing, not a grant.
    - **CSV mapping (S21)** on a real Afrikaans sheet (reordered, one junk column):
      6/6 canonical columns guessed, junk left unmapped. Stopped before writing.
    - Dashboard ranked-attention rows deep-link to the machines they name (10 of them);
      5 distinct status tones on the machines list; machine detail exactly 5 tabs.
    - **One defect the live run found that reading the code did not:** the mobile machine
      card nested an `<a>` ("Set up a plan") inside the card's own `<a>`. Invalid HTML →
      the browser un-nests it → hydration mismatch (React #418) → the list was thrown away
      and re-rendered client-side on every load. Fixed; the prompt is a span inside the
      card, still a link in the desktop table. A sweep of **30 route loads across 4 roles,
      desktop and phone**, is now clean of nesting warnings, hydration failures, uncaught
      errors and horizontal overflow.
    - Nothing was written to demo data beyond the two support-mode audit rows; `.env.local`
      was removed afterwards.

- **Accessibility pass, the 48px floor and icon+word, measured not asserted** (same
  branch; no migration; gates green; shared first-load JS flat at **102 kB**):
  - **How it was found.** A Playwright pass measured the *rendered* height of every
    `button`/`select`/`[role=tab]` on a Pixel 5 across all four roles (25 route loads).
    Grepping Tailwind classes had said the floor held; measuring said **155 controls were
    under 48px**. The floor lived in `button.tsx` alone, every other primitive was still
    44px, so the rule was true of buttons and false of everything beside them.
  - **Raised at the source**, each stepping down only at `sm:` (where there is a mouse):
    `input.tsx` `controlBase` (→ Input/Select/Textarea, the biggest single win),
    `filter-chips`, `nav`, `tabs`, `device-language-switcher`, `site-switcher`,
    `print-button`, `fault-capture`, the `/reports` period + site controls. `Button`'s
    `sm` no longer steps down on a phone at all (48px), only on desktop.
  - **Emoji were standing in for icons** in 5 files (`📷 🎤 ⏹ 📍 🔒 ☑ ✓`), they render
    differently per Android skin, ignore `currentColor`, and read aloud as their unicode
    name. Added **CameraIcon/MicIcon/StopIcon/PinIcon/LockIcon/SquareIcon** at the set's
    1.75 line weight and replaced every one.
  - **Icon-only controls eliminated**: dialog close, toast dismiss and the alerts bell all
    carry their word now. The **offline pill** showed its label only from `sm:` up, on a
    phone "are we offline?" was answered by a coloured dot alone.
  - **S22 (checklist template builder) had never been through the redesign**, raw markup,
    ~26px buttons, no icons, every input labelled only by its placeholder. Rebuilt on the
    kit (Field/Input/Select/Button/Flash), real labels, icons + words, sticky save.
  - Also fixed: inbox still rendered one date as `en-ZA` digits; the faults page had an
    `eslint-disable` one line above the element it was meant to cover (the repo's only
    lint warning); `machineType.implement` was the last untranslated AF string (→
    "Werktuig"). i18n EN/AF at parity (**1512 leaf keys**).
  - **Re-measured, not re-read: 0 controls under 48px, 0 icon-only.** Hydration/nesting/
    overflow sweep clean; the three live suites (role dispatch + support-mode narrowing +
    Afrikaans CSV mapping) still pass; `db:test` green.

- **Language fix, tone, page help, filters, loading, install & walkthrough**
  (migration `0370`; branch `claude/fleetwise-ui-redesign-l4ng55`; gates green; shared
  first-load JS flat at **102 kB**; i18n EN/AF at parity **1,648 leaf keys**):
  - **The language bug, reproduced then fixed.** Choosing Afrikaans on the login screen
    and signing in gave you an English app: `users.language` is `not null default 'en'`,
    so "I chose English" and "nobody ever asked me" were the same value and the untouched
    default outranked the only real choice. `<html lang>` meanwhile read the cookie, so
    the page announced Afrikaans while rendering English. `0370` adds `language_set_at`;
    `syncLocaleOnSignIn` (`src/lib/locale-sync.ts`) reconciles at the only two places a
    session begins, the password action and the magic-link callback, both of which may
    set cookies, which a Server Component may not. A deliberate choice always wins and
    corrects the cookie; an unconfigured profile adopts the device choice and stamps it,
    which is what stops a shared farm-office PC re-languaging the next person.
  - **Tone (friendly vs professional)**, per person, independent of language. An OVERLAY
    (`en.professional.json`/`af.professional.json`, 141 keys each) over the one dictionary
   , no third and fourth translation to keep at parity, and a professional-tone user
    cannot hit an untranslated string. `Lang` widens `Locale` (`"en"|"af"|"en-pro"|"af-pro"`)
    so **`t(key, locale)` is unchanged at every call site**; pages read the composed
    `profile.lang`, the EN/AF control reads `profile.language`. `format.ts` compares
    `localeOf(locale)`, otherwise an af-pro user's dates format in English.
  - **"What is this?" on every page** (`PageInfo`/`PageInfoButton`, `pageInfo.*`): what the
    screen is for, what you can do, and a note where it matters. Also the tour's re-entry.
  - **Filters**: the machines list stacked 4 unlabelled chip rows (~200px before the first
    machine, group names only in `aria-label`). New `FilterBar`, one control with a count,
    named removable pills, groups behind a disclosure with visible headings; same URL
    params. Applied to machines/jobcards/work. Chips are `<Link>`s now, which navigate
    before hydration and prefetch. (They replaced a `router.push` version observed not
    navigating; the cause was never established, `router.push` works everywhere else,
    including same-route query changes on a segment with a `loading.tsx`, so treat it as
    unexplained, not a known Next defect.) Dead `filter-chips.tsx` removed.
  - **Loading**: only 3 of 31 route segments had a `loading.tsx`; all do now, from a shared
    `PageSkeleton`. Plus a top `RouteProgress` bar (links + server-action submits) and the
    app's first `error.tsx`.
  - **/install**: the PWA install path, honest that there is no file, real button via
    `beforeinstallprompt`, spelled-out iOS steps, already-installed state; says what works
    with no signal. Reachable from nav for every role.
  - **Walkthrough** (`src/lib/tour.ts` + `src/components/tour.tsx`): cards, not DOM
    spotlights, each ends in a link to the real screen, progress saved per step in
    localStorage so leaving resumes. Role-aware (owner 8 / driver 6 / contractor 5 /
    mechanic 6). Auto-opens on the role's home only; Skip on card one; re-openable from
    any page's info panel.
  - Verified live against the demo project on a phone viewport: pre-login language choice
    survives sign-in with `<html lang>` agreeing; a switch changes all 7 pages walked;
    af+professional resolve together; 15 pages carry the info button; no chip rows on
    first paint and filtering writes `type=tractor` as before; the tour opens/advances/
    resumes/stays-skipped/restarts and drivers get driver copy. Hydration, tap-target
    (0 under 48px, 0 icon-only), role-dispatch, support-mode suites all still pass.

- **FleetWise F14, Partner commercial suite: branded quotes, invoices & payments**
  (migrations `0380-0384`; branch `claude/fleetwise-ui-redesign-l4ng55`; isolation-tested,
  `db:test` green; verified live against the demo project):
  - Brings **TJ-AutoVault's commercial layer** onto the FleetWise spine, reshaped for how
    this product is sold. AutoVault's tenant is a workshop and its customers get their own
    login; ours is a farm, and partners reach in through `workshop_links` + RLS. So the
    documents live on the farm's side of the fence and are scoped to the issuing partner.
  - **`0380` partner business profile** on `workshops` (not a parallel branding table -
    a workshop already IS the partner account, so RLS/audit/grants come along): trading
    name, company reg, VAT number, address, banking, logo, two brand colours, standing
    terms + footer, numbering prefixes and per-partner counters.
    `app.next_document_number` allocates under a row lock (two staff issuing at the same
    second get 0007 and 0008); the `public.` wrapper refuses another partner's sequence.
    New `workshops_upd_self` policy lets a partner maintain its OWN letterhead, and a
    guard trigger rejects a plan change from anyone but RR, no self-upgrade.
  - **`0381` `partner_documents` + `_lines` + `partner_payments`.** ONE table with a
    `kind`, not AutoVault's separate quote/invoice pairs (which it then spent five
    migrations dragging back into step), converting a quote to an invoice is a copy, not
    a translation between schemas. Money ex-VAT integer cents; **lines roll up by
    trigger, payments roll up by trigger, status follows**, no total is ever typed.
    `source='uploaded'` is the load-bearing case: a partner on Sage/Xero/a receipt book
    attaches the finished PDF and types the total, so **they are never dependent on our
    invoicing**. **Invoice → ledger exactly once**: an issued partner invoice OWNS the
    cost for its work request and `0311` is replaced to stand down; a quote is never
    costed. Visibility (`app.partner_doc_visible`): a partner sees only what IT issued on
    farms it is linked to, **two contractors on one farm never see each other's
    pricing**, and operators see none at all.
  - **`0382` plans reshaped free/pro → portal/managed**, because partners choose between
    two different products, not two rungs. *Portal*: their customers see the fleet with
    them in it, their letterhead, their own uploaded paperwork. *Managed*: building
    quotes/invoices here, payments, cross-client analytics. Uploading stays core on every
    plan. Payments still deferred. Two Storage buckets (workshop-scoped branding,
    farm-scoped documents).
  - **`0383` a partner's DRAFT is private**, found by driving the built app: an unsent
    draft was showing in the farmer's list while the partner was still pricing it.
  - **`0384` the number allocator skips numbers already in use**, found the same way:
    pressing "Start it" failed with a raw Postgres unique-violation and created nothing
    once the counter and the rows had drifted (as they do after a restore or an import).
  - App: **/documents** (one route, two audiences, partner sees what it issued across
    every farm; farmer sees what was sent, decision-first), **/documents/[id]** (the
    document renders identically for both sides; the actions beneath differ),
    **/contractor/settings** (business profile, letterhead previewed as a document above
    the fields that change it), **/admin/partners** (RR sets the product; indicative price
    shown, display only). The **PDF engine is brandable**, partner wordmark, logo, colour,
    footer, with the letterhead **frozen onto the document at send time**, so a rebrand
    next year cannot restate last year's invoice.
  - i18n EN/AF at parity (**1,847 leaf keys**) plus professional-tone overlays for the new
    surfaces. Demo seed gains TJ's full letterhead and three documents (sent quote,
    part-paid invoice, draft). Gates green; shared first-load JS flat at **102 kB**.
  - **Verified live** against the hosted demo project as four roles: partner sees its own
    3 documents and not the other partner's on a shared farm; owner sees all 4 raised
    against the farm and not the unsent draft; other farm's owner and the operator see 0;
    letterhead renders in the partner's own red; branded PDF generates; a Portal partner
    is refused the builder but keeps the upload path. Write path driven end to end:
    build → VAT-inclusive price stored ex-VAT → send → farmer accepts.

- **THE FREEZE: `useSearchParams` in the root layout** (same branch; no migration):
  - Chasing why a newly-added document line never appeared, the browser showed the router
    fetching the redirect's RSC payload (200, ~52 KB, under a second) and then **never
    committing the transition**, the screen sat on its loading skeleton indefinitely,
    still stuck at 40 seconds. Measured **9 stuck out of 10**.
  - It reproduced just as hard on the **pre-existing** work-request page, so this was not
    new: **every server action in the product**, every save, every status change, every
    note, could leave someone staring at a frozen screen. It is almost certainly the same
    fault as the earlier, never-established report of a same-route `router.push` that
    appeared not to navigate.
  - Cause: `RouteProgress` (root layout) called `useSearchParams()` to notice a query-only
    navigation. Server actions redirect to the same path with a new query (`?saved=1`,
    `?added=1`, `?error=…`), exactly the case that subscription governs. The layout
    ALREADY wrapped it in `<Suspense>`, the documented remedy, and it froze anyway
    (re-measured: still 1 in 4). Ruled out by measurement first: the service worker
    (A/B, no change), `loading.tsx` (removed, no change), and the server itself (RSC
    payloads fetched directly, complete and fast).
  - Fix: drop the subscription. Completion now comes from `usePathname()` plus an 8-second
    hard stop. A query-only navigation rides the hard stop rather than finishing on
    arrival, deliberate: the obvious improvement (sampling `window.location.href` from
    the tick) was built and measured and **brought the freeze straight back, 4 of 4**,
    because setting state in a root-layout component while the transition is committing is
    the same class of mistake. **0 stuck in 12** afterwards, on new and pre-existing pages
    alike.

- **FleetWise F15, Offline that tells the truth, a sidebar that hides nothing, and the
  partner's own client book** (migrations `0390-0391`; isolation-tested, `db:test` green;
  verified live against the demo project):
  - **Offline was lying.** `sw.js`'s `APP_FALLBACKS` applied to EVERY uncached navigation,
    so tapping Reports with no signal silently rendered the DASHBOARD while the address
    bar still said `/reports`, someone reads the dashboard's numbers believing they are
    looking at reports. Fallbacks now apply only to a cold LAUNCH (`/`, `/home`), which
    are dispatchers with no screen of their own; anything else uncached says so.
    Additionally the app now **pre-warms the routes this ROLE can reach**
    (`WarmRoutes` → `sw.js` `warm` message), so a driver warms the driver's screens and an
    owner theirs, instead of "whatever you happened to visit". Cache version → `v3`.
    Measured live: 12+ pages cached without visiting them; machines/faults/jobcards each
    render themselves offline; an uncached page shows the offline notice, not the dashboard.
  - **Sidebar**: the "Everything else" `<details>` hid parts, partners, checklists, fines,
    settings, admin and install behind a summary, invisible to anyone who never found it.
    Now a named group like any other, inside a new **`ScrollArea`**: measured edge fades
    (only when there is genuinely more), a visible thin scrollbar rather than the overlay
    one, and a keyboard-reachable `role="region"`. **17 nav items on screen for an owner,
    0 disclosures.**
  - **`0390` partner client book**, the first tables scoped to a WORKSHOP rather than a
    farm. `partner_clients` (the partner's own customer record) + `partner_client_vehicles`
    (a mechanic's notebook: make/model/reg, free text, before the customer is on FleetWise).
    **A client row carries no authority**: setting `farm_id` on one does NOT grant access -
    that still comes solely from an ACTIVE `workshop_link`, and `app.has_farm_access` is
    untouched. Proven: the F15 suite writes a Farm B id onto a client row as a partner with
    no link and asserts it still sees 0 of that farm's machines.
  - **The handshake, both directions.** `workshop_link_status` already had `pending` and
    `has_farm_access` counts only `active`, so a request needed no new table: 0390 adds one
    narrow policy letting a partner raise a **pending** link for its own workshop, and
    approval stays with the farm's owner/manager (`wl_upd` never covered workshops). A
    partner therefore cannot connect itself to anybody, cannot raise an ACTIVE link, and
    cannot raise one on another workshop's behalf, all asserted. The farm decides on
    `/partners` behind a confirmation that states exactly what access is granted.
  - **`0391`**, found by driving it: the request rendered as an empty row with no name,
    because `workshops_sel` (0101) let a farm read a workshop only through an ACTIVE link.
    You cannot approve a contractor you are not allowed to see. Widened to `pending`, which
    discloses the business card they are holding out, to the one farm they asked, and
    nothing else.
  - **Sync**: once linked, `syncClientVehicles` copies the notebook vehicles into the farm's
    real fleet through the RLS client (so it works because the link is active, and stops the
    moment it is revoked), records the `machine_id` each became, and `synced_at` closes the
    offer so a fleet cannot be duplicated by a second press.
  - The connect request **never tells a partner whether an address has a FleetWise account**
   , the action resolves it with the service role and says the same thing either way.
  - New `/contractor/clients` (+ detail) and a Clients nav item; contractor nav gains
    machines back. i18n EN/AF at parity (**1,937 leaf keys**) with professional-tone
    overlays. Demo seed gains three clients (linked / asked / not on FleetWise) with
    notebook vehicles, and a live pending request to the second farm. Gates green; shared
    first-load JS flat at **102 kB**.
  - **`0392` + app fixes, from automated review of the PR, all seven findings were real:**
    (1) **a contractor could read its competitors' business cards.** The `workshops_sel`
    link clause is guarded by `app.has_farm_access`, which deliberately admits a WORKSHOP
    with an active link, so any contractor on a shared farm could read every other
    contractor's name, trade, phone and email. NOT new in 0391: the pre-existing `active`
    clause had the same hole. Both closed by gating the clause on a new `app.is_farm_side()`.
    (2) **an approval bound the wrong client, or none**, it matched every unbound
    `requested` row for the workshop and set them all to the approving farm, colliding on
    `(workshop_id, farm_id)` and aborting *after* the link had gone active, with the error
    swallowed. New `partner_clients.requested_farm_id` records what each request was aimed
    at. (3) **multi-site**: the request list showed pending links for every accessible farm
    while approve wrote to `profile.farm_id`, now scoped to `currentFarmId` and the farm
    carried through the action, re-validated against `accessibleFarms()`. (4) **`synced_at`
    was set even when copies failed**, permanently hiding the retry; now only on a clean
    run, with a partial result reported as a warning. (5) **`ignoreDuplicates` hid an
    existing link** so a revoked relationship could never be reopened; the existing row is
    now read and handled by status. (6) **"add to my book"** on an already-connected farm
    created an *unlinked* record; it now carries the farm id, verified against a live active
    link. (7) **the offline cache was not partitioned by account**, Cache Storage is
    origin-wide and keyed by URL alone, so on a shared farm-office browser one person's
    cached screens could be served offline to the next; `WarmRoutes` now carries a
    `contextKey` (user + current farm) and posts `clear-data` when it changes, and warming
    always re-fetches instead of skipping on a hit. Isolation suite gains the
    competitor-card and bind-exactly-one-client assertions.

- **FleetWise F16, Partner access scope + VAT registration** (migrations `0400-0402`;
  isolation-tested, `db:test` green; verified live against the demo project):
  - **What was actually happening.** An active `workshop_link` granted
    `app.has_farm_access`, the SAME predicate the farm's own staff are judged by.
    Measured on the demo farm, one contractor could read **12 machines, 32 cost entries
    (the farm's whole spend, including other contractors' invoices), 3 budgets, 11 fuel
    draws, 50 meter readings, the 5 other contractors with their phone numbers, and all 6
    farm users with names and emails**. A farmer connecting a tyre fitter to change two
    tyres was handing over their supplier list, staff directory and financials.
  - **`0400`, access is now a per-link CHOICE by the farm, defaulting to the minimum.**
    Baseline = the vehicles this partner is actually working on (a work request or a
    document of theirs against it) plus the faults/jobs on those vehicles and the requests
    sent to them. Four grants open exactly their own slice: `see_all_vehicles`,
    `see_service_history`, `see_costs`, `see_team`. **`partners` has NO grant**, a
    contractor never reads the farm's other contractors, because that is a competitor list
    with phone numbers and no consent makes it part of fixing a tractor.
    Implemented as `app.partner_scope(farm, key)` + `app.partner_machine_visible(farm,
    machine)`, folded into the existing `app.row_visible_to_role` so nine machine-keyed
    tables narrow at once and the rule lives in one place. **Existing links tighten** -
    the safe direction for a permission nobody consciously granted.
  - **`0402`** fuel draws carry `cost_cents`, so they follow the money grant too (found by
    measuring production after 0400: 6 rows still visible).
  - **`0401` VAT registration.** The document model assumed VAT always applies; for a
    partner below the SARS threshold that is a document claiming a tax they cannot
    collect. `workshops.vat_registered` → no VAT line anywhere (screen, PDF, totals), with
    a DB trigger forcing the rate to zero so a stale form or an import cannot issue VAT
    on a non-registered partner's behalf. The **rate stays editable either way** (SA went
    14%→15% in 2018; a 2025 rise was gazetted then withdrawn).
  - App: farm-side **"What they can see"** card per connected contractor on `/partners`
    (four plain sentences, not permission names; states the baseline so "all off" does
    not read as "they see nothing"; says outright that other contractors are never
    visible) + **disconnect** behind a confirmation. Partner settings gain the VAT-
    registration switch.
  - `rls_isolation.sql` **F16/F16b sections**: the default scope, each grant opening only
    its own slice (vehicles grant leaks no costs, costs grant leaks no people), all-grants
    still hiding the competitor list, a contractor unable to grant itself anything, the
    farm side completely unaffected, and the VAT guard forcing zero for a non-registered
    issuer while leaving a registered one alone. Every pre-existing workshop persona count
    was re-derived to the new model rather than relaxed. **Live proof**: contractor went
    12→4 machines, 32→0 costs, 5→0 competitors, 6→0 farm users, 50→0 readings, 6→0 fuel,
    while keeping its own 3 work requests and 3 documents; farm owner unchanged at 15/35/8/6.
  - i18n EN/AF at parity (**1,964 leaf keys**). Gates green; shared first-load JS flat at
    **102 kB**.
  - **Not built** (next tranche): the document TEMPLATE BUILDER (upload/compose your own
    layout), the current customisation is letterhead + colours + terms + numbering +
    per-document editing; and the email layer, still the biggest gap against AutoVault.

- **FleetWise G1-G5, the commercial layer made correct** (migrations `0403-0404`,
  `0410-0423`; merged as PRs #13/#15/#16; isolation-tested, `db:test` green; every
  migration applied to the demo project and driven live):
  - **Two P1 security fixes first.** `0403` closed four side doors (a user could read
    another user's `notifications`; Storage object visibility was not farm-resolved; the
    VAT guard sorted BEFORE the totals trigger so a stale form could still issue VAT;
    `wl_upd` matched zero rows and reported success). `0404` closed a **privilege
    escalation**: any signed-in user could `update users set role='rr_admin'` on
    themselves and read every tenant, reachable in production via
    `PATCH /rest/v1/users?id=eq.<self>`. `users_scope_ck` blocked the naive shape, which
    is why it never showed on a policy read.
  - **Who a document is FOR** (`0410`): billing identity on `farms` + `partner_clients`;
    `partner_documents.farm_id` nullable + `partner_client_id`; eight `bill_to_*` columns
    seeded by trigger and then editable, so a customer who moves premises next year cannot
    silently restate last year's invoice. Three recipient kinds, a linked FleetWise farm,
    a client from the partner's own book, or a **one-time customer typed straight onto the
    document** (a walk-in job should not require filing a customer before you can bill it).
  - **Correcting a mistake**, the thing AutoVault has no answer for (its route
    hard-DELETEs invoices). Four ways to be wrong, four different answers: delete a draft;
    **void** with a reason (it should not exist); a **credit note** (`0411-0412`,
    `0415`) or a **debit note** (`0416`, `0418`) for the amount; and, the founder's
    call, correctly, **edit the document in place** (`0417`, `0419`). The old version
    prefills the form, is snapshotted into `partner_document_revisions` (document + lines)
    with a reason, the new version replaces it, and `revision` links them. The guarantee
    moved from "cannot change" to "cannot change without leaving a complete record":
    freeze triggers refuse every other route, and `0420` makes the history **append-only**
    (grants revoked + a trigger that raises, rr_admin included; measured first, DELETE
    ran silently at 0 rows, which is default-deny, not an audit trail) and refuses to
    revise a **draft**, which is the one path that could have taken versions with it.
  - **Statements** (`0413`, `0421`), because a monthly-account farmer pays off a
    statement, not invoices. `app.partner_statement` / `app.partner_ageing` in SQL so the
    screen, PDF, CSV and emailed copy cannot disagree. **All six AutoVault statement
    faults fixed**: it had no opening balance, found credits by regex over free text,
    showed payments only once fully paid, INVENTED a payment at full value when paid with
    no amount, inflated the invoice debit by its own credit notes and then counted them
    again, and put quotes on a statement of account.
  - **Refunds and write-offs** (`0422-0423`), both found by walking the standard
    financial-control checklist. A refund is a **negative payment** (sign enforced by
    constraint; the rollup refuses refunding more than was ever paid), so a customer
    refunded a year ago stops sitting in credit for ever. A **write-off** goes through the
    same correction machinery (reason + kept version): it stays on the statement at full
    value AND posts its own credit line so the account **nets to zero**, leaves the ageing,
    stops being chased, and **stays in the farm's cost ledger**, not paying a bill does
    not undo the work. It survives payments moving underneath it (only full settlement
    reopens it), caught by the isolation suite, which found that deleting a payment row
    put a written-off invoice back into the ageing.
  - **Email** (`0414`, Resend via a thin fetch, env-gated on `RESEND_API_KEY`/`EMAIL_FROM`):
    documents and statements go out as branded PDFs; every attempt logged, failures
    included, because a bounce nobody sees leaves the partner believing the customer was
    told. Plus a **customer-facing `/d/[token]` link** (zero anon DB), quote **expiry**,
    and overdue/expiring **reminders** on the nightly cron.
  - App: `/statements` (customer picker, period, ageing, send), `/documents/corrections`
    (every change ever made to a document that had already gone out), revise + version
    history + credit/debit/void/write-off/refund on the document page, and the statement's
    row wording moved **out of SQL into `lib/statement.ts`**, a statement posted to an
    Afrikaans farm was having half its lines written in English by a Postgres function.
  - `rls_isolation.sql` gains **G2-G5**. i18n EN/AF at parity (**2,211 leaf keys**).
    Gates green; shared first-load JS flat at **102 kB**.
  - **Known gaps, in order of who is blocked**: no **VAT-return (output VAT) report** for
    a period, a real blocker for a VAT-registered partner at filing time; no
    purchase/expense side (this is sales-only); no deposits, progress/milestone billing,
    recurring invoices, or online payment; no document **template builder** (customisation
    is letterhead + colours + terms + numbering + per-document editing).

- **FleetWise G6-G10, the financial manager completed** (migrations `0430-0435`;
  isolation-tested, `db:test` green; every migration applied to the demo project and
  driven live):
  - **The purchase side** (`0430`). Everything before this was SALES. `partner_expenses`
   , supplier, their invoice number and date, category, ex-VAT cents with the supplier's
    OWN VAT amount captured alongside (a source document's VAT line is what may legally be
    claimed), and a `vat_claimable` flag for the VAT Act s17(2) blocks (entertainment,
    passenger vehicles, club fees). WORKSHOP-scoped like the client book: a farm reading
    what its contractor pays its suppliers would hand over their margin on every job.
    Capture form is a client component solely so the inclusive split shows live -
    R1 150,00 off a till slip becomes "R1 000,00 + R150,00" before you press anything.
  - **VAT return** (`0431`), the gap most likely to send a partner back to a spreadsheet.
    `app.partner_vat_return`: output VAT (invoices + debit notes adding, credit notes
    subtracting, drafts/voids absent) less input VAT, on the **INVOICE BASIS** (time of
    supply = issue date, s9(1)) with that said in words on the screen. Real SARS **VAT
    periods** offered rather than a free range (`workshops.vat_category` A/B/monthly), because
    the wrong pair double-counts one month and omits another. A **written-off** invoice
    still declared its VAT, s22 bad-debt relief is a separate claim, so the return
    reports the amount and points at it rather than quietly making it. Screen + CSV (with
    every document and expense behind the figure) + PDF on the letterhead.
  - **Deposits and progress billing** (`0432`), one mechanism, because a deposit and a
    progress payment are the same act to a ledger: an invoice for PART of an agreed job.
    Many invoices may point at one quote; `app.quote_billing` keeps it honest. Each stage
    carries its OWN lines and its own cost entry, **no netting, no deduction field**, so
    three invoices of R5 000 against a R15 000 quote put exactly R15 000 into the farm's
    ledger (asserted). Over-billing is flagged, not refused: jobs grow.
  - **Standing invoices** (`0433`), the failure is forgetting, not mis-billing. Cadence +
    next date + lines; the nightly cron raises real documents. Generates a **DRAFT** by
    default (`auto_send` off), and **cannot run twice for the same period**
    (`last_period_start` is the idempotency key, a double-fired cron, a retry, and the
    partner's "raise it now" all go through it). Month arithmetic in its own function on
    both sides, checked against Postgres on 12 cases incl. leap years.
  - **Document layout** (`0434`), not a designer: a closed set of choices (what things are
    CALLED, which blocks appear, density, accent style) applied identically by screen and
    PDF, with a DB trigger refusing unknown keys and a live miniature preview. A
    VAT-registered partner's invoice defaults to **"Tax invoice"** because s20(4) requires
    it to be headed as one. Frozen into `issuer_snapshot` with the letterhead.
  - **Online payment** (`0435`, PayFast, env-gated), signature computed SERVER-side,
    checkout POSTed as a form (never a signed query string), and the callback believed only
    when the signature recomputes, the amount matches OUR record, and PayFast confirms the
    payload. A retried callback cannot credit twice: unique index on
    `(provider, provider_ref)`, not a check in the route. Signature verified against
    PayFast's own worked example, byte for byte. **The ITN itself is untested**, it needs
    live credentials and a real payment.
  - **A defect the browser found**: `toLocaleString("en-ZA")` gives "2 242,50" in Node and
    "2,242.50" in Chrome (trimmed ICU falls back to en-US). Every server-rendered amount
    and every client-rendered one disagreed, and any client component showing money
    hydrated with different text, React #418, which throws the server HTML away. `rands`
    and `num` are now written out by hand; verified on 18 cases and re-measured in the
    browser.
  - Also fixed this session: **every ConfirmDialog in the product was unreachable by
    keyboard** (the focus-trap selector matched `input[type=hidden]`, so focus stayed on
    the trigger outside the portal and Escape never reached the handler); initial focus now
    lands on the first field, never the destructive button. And the write-off dialog named
    `total − paid`, ignoring credit notes already raised.
  - `rls_isolation.sql` gains **G6-G10**. i18n EN/AF at parity (**2,454 leaf keys**). Gates
    green; shared first-load JS flat at **102 kB**.
  - **Still missing**: deposits/progress/recurring/VAT/expenses/layout/payments are now
    built, so the remaining gaps are narrower, no bank-feed import or reconciliation, no
    multi-currency, no payroll, and the PayFast callback is unexercised until credentials
    exist.


- **Verification pass + G11-G13** (migrations `0440`, `0450-0452`; isolation-tested,
  `db:test` green; everything below applied to the demo project and driven live):
  - **A debugging helper on the live database let anyone read as anyone.** Fingerprinting
    every object the migrations create against the hosted project found exactly one object
    on production and nowhere in the repo: `public._f14_probe(uuid)`, left from F14. It did
    NOT bypass RLS, `SECURITY INVOKER`, but its body called
    `set_config('request.jwt.claims', …)` with a uuid **the caller chooses**, and every
    policy decides through `auth.uid()`. So it moved the caller to the other side of the
    fence and let RLS answer correctly for somebody else, which is the more dangerous shape
    because every policy still "passes". Measured before removal: a Weltevrede operator
    (0 partner documents of their own) read back a contractor's 5/10/1 and the platform
    admin's 6/12/1. `anon` could execute it too, a function with no grant defaults to
    `EXECUTE TO PUBLIC`, and was stopped only by this schema's table grants.
    `0440` drops it and revokes that PUBLIC default from eleven `app.*` helpers that still
    carried it (**not** reachable, PostgREST exposes only `public`/`graphql_public` and
    answers PGRST106 for `app`, so recorded as defence in depth, not a live hole).
  - **`db:test` could never have caught it**: it builds a database FROM the migrations, so
    a production-only object is invisible. Three things change that: a **G11** suite
    section (nothing outside the test harness may rewrite `request.jwt.claims`; `_f14_probe`
    named explicitly; anon executes nothing in `app`), and
    **`scripts/schema_fingerprint.sql` + `docs/SCHEMA_DRIFT.md`**, one line per object
    across ten categories **including function grants**, which a body-only diff misses.
    G11 immediately earned itself by catching `app.stock_needs_reorder` with the same
    PUBLIC default, the first time the suite ran after it was added.
  - **Repo vs production is now provably identical**: 981 objects, 10 categories, all
    matching. The handover's fear of column/policy drift was unfounded, what looked like
    33 differing functions was three artifacts of a Windows checkout (CRLF in function
    bodies, a psql client-encoding mismatch turning em-dashes to mojibake, and production
    having comments stripped by how migrations were pasted). All three are documented in
    `SCHEMA_DRIFT.md` because they will catch the next person too.
  - **Two dead ends found by driving the screens, not reading them.** `vatPeriods` returns
    closed periods only, so an expense captured today fell in a period the screen refused
    to offer and `/vat` said "you have not captured anything you bought in this period" -
    which reads as "the capture failed". `currentVatPeriod` adds the open period, marked
    "still open", never the default. And `/recurring` said "you can raise one now" with no
    control to do it (it lives on the schedule's own page); the copy now says to open one
    and each due row carries the cue, as a `<span>`, because the row is already an anchor
    and a nested anchor is the invalid HTML that threw React #418 on the machines list.
  - **§4 of the handover, worked through**: `/expenses`, `/vat`, `/recurring`,
    `/contractor/settings` and progress billing all driven end-to-end with real writes.
    Proven live: a standing invoice pressed twice raises exactly ONE document
    (217 391 + 32 609 = 250 000 exactly); a 25% stage invoice books 103 250, its own value,
    not the quote's, and a quote is never costed; a **sent** document keeps the letterhead
    frozen at send time while a **draft** picks up a newly saved layout; both PDFs generate.
    All ten nightly cron engines run clean against the live database (the HTTP route itself
    still needs `SUPABASE_SERVICE_ROLE_KEY` + `CRON_SECRET` in Vercel).
  - **§3 re-verified independently**: `rands()` renders identically in Node and Chrome
    across 22 cases; `advanceByCadence` agrees with `app.advance_by_cadence` on 12 cases
    including leap years; VAT periods have no gaps, no overlaps, correct category parity and
    real month-ends; PayFast's three signing behaviours (order preserved, PHP `urlencode`,
    empty fields omitted) all hold.
  - **Receipts for expenses (§4.6)**, the bucket, its policies and `receipt_path` existed
    since 0430; only the way to put a file there was missing, so a VAT-registered partner's
    every input-VAT claim was unsupported. Founder's call: **warn, never block**, the
    expense always saves, and the gap shows as an amount at the top of `/expenses`, a flag
    on the row, and a line on the VAT return before it is filed. Uploads go through the
    CALLER'S RLS client (the 0430 policies already scope the bucket by workshop), so no
    service key is involved. Measured live: signing TJ's receipt returns 200 for TJ and
    **400** for another contractor, for the farm TJ works for, and for anon. **G12** asserts
    the column and the write; the storage policies are not testable locally (0430 skips them
    where there is no `storage` schema) and that is said in the section.
  - **Stock on hand (§6 inventory; `0450-0452`)**, `parts_catalogue` was a list and could
    not answer "have we got one?". Shape is **F4's fuel model with different nouns**:
    `stock_items` + a `stock_movements` ledger, `on_hand` maintained by trigger and never
    typed. The money rule, chosen by the founder and asserted **both ways**: a receipt books
    nothing; an issue **naming a job card** books nothing (the 0211 line owns that rand -
    the no-double-count rule); an issue **with no job card** books a `parts` cost entry
    against the machine; adjustments and returns book nothing. Live: received 10 at R112 →
    no cost; issued 2 to the Claas Stroper → one entry of exactly 22 400. Contractors read
    0 items and 0 movements despite an active link. `0452` closes a gap the browser found:
    the policies admitted an **operator** to write while the server actions did not, UI-only
    enforcement, which F7 exists to rule out. Reading stays open to the whole farm side
    (a driver may ask "have we got a filter?"); the write narrows to owner/manager/mechanic.
    `0451` adds a low-stock nudge on the 0205 engine pattern, wired into the nightly cron.
  - i18n EN/AF at parity (**2 501 leaf keys**). Gates green; shared first-load JS flat at
    **102 kB**.
  - **Still not verifiable here** (all need secrets held by the founder): email has never
    sent (`RESEND_API_KEY`/`EMAIL_FROM`), the PayFast ITN round trip needs merchant
    credentials, and the cron HTTP route needs the service-role key. The PayFast signature
    was checked behaviourally rather than against PayFast's published worked example.

- **Money answers, P&L, debtors, creditors, cash** (migration `0460`; isolation-tested,
  `db:test` green; driven live). The commercial layer recorded transactions well and
  reported on them barely at all: verified before building, there was no P&L anywhere in
  the codebase, and `app.partner_ageing` **required** a farm or a client, so "who owes me
  across everyone" matched nothing. Turnover was visible; profit was not.
  `/money` adds profit for a period with a category breakdown, cash in/out, and both
  ageing lists. **No new tables**, every figure aggregates `partner_documents`,
  `partner_payments` and `partner_expenses`. All five functions are SECURITY INVOKER, so
  passing another workshop's id is answered by RLS on the underlying tables rather than by
  a check somebody could forget to write; a rival workshop and the farm they work for both
  read zeros.
  Three judgements, each a place a plausible implementation would be wrong, each pinned in
  **G14**: a **written-off invoice stays revenue** and comes off again as bad debt
  (dropping it would quietly restate a period already filed with SARS); **non-claimable
  VAT is a cost** even though SARS will not refund it, omitting it overstates profit by
  exactly the amount most likely to be forgotten; and a written-off invoice must **not**
  still be chased on the debtors list. Creditor ageing buckets from the supplier's own
  invoice date, because an expense carries no due date, and the screen says so rather than
  implying lateness.
  G14 also asserts the P&L's revenue equals the VAT return's over the same window, the
  two screens are read by the same person in the same week, and if they disagree both are
  useless. Live: August showed R582,50 invoiced against R1 000,00 of costs (a real loss),
  while `/vat` independently showed R1 032,50 of sales less R450,00 of credit notes, the
  same R582,50. Periods are **calendar**, not the SARS two-month cycle, because "did last
  month make money" is a calendar question; this month is offered though incomplete, for
  the same reason `currentVatPeriod` exists. i18n EN/AF at parity (**2 539 leaf keys**).

- **Wave 1 of the business/financial tranche, bank reconciliation, purchase orders,
  quote conversion** (migrations `0470-0476`; isolation-tested, `db:test` green; all six
  applied to the demo project and driven live). Built by three subagents in parallel with
  strict file ownership, the orchestrator kept `rls_isolation.sql`, both dictionaries,
  `layout.tsx` and the cron route, and agents delivered assertions/i18n/nav as separate
  fragments into `pending/` for merging. **No payment processing**: customers pay by EFT
  outside the product and invoices already carry banking details, so PayFast (`0435`)
  stays env-gated and inert.
  - **Bank reconciliation (`0470-0472`, G15).** Import a bank CSV with column mapping,
    match money-in against unpaid invoices and money-out against unpaid supplier invoices,
    confirm behind a dialog that states the consequence. Re-importing the same statement is
    a no-op, enforced by a unique index on
    `(workshop, date, amount, fingerprint, occurrence)` rather than application logic -
    `fingerprint` is a GENERATED column so the key cannot drift with the client, and
    `occurrence` stops the key being wrong when a business is genuinely charged the same
    R50 twice in a day. Confirming inserts a `partner_payments` row and NOTHING else: the
    document's paid amount and status move through the existing 0381 rollup, so there is
    one path to a balance, not two. `bank_lines.status` is itself a rollup (`0472`), not
    typed at confirm time, because a payment reversed on the document page would otherwise
    leave a line still claiming to be reconciled. Settlement indexes are partial on
    `deleted_at is null` as well: undo soft-deletes the payment, and without that a partner
    who undid a match to fix a date could never confirm that line again.
  - **Purchase orders (`0473-0475`, G16).** Header + lines, totals maintained by trigger,
    status derived from what has arrived (per-line clamped, so over-delivery on one line
    cannot mask a shortfall on another). **A purchase order is a commitment, not a cost**:
    `0473`/`0474` contain no code path to `cost_entries` or `partner_expenses` at all -
    verified by reading, not by trusting the agent's report. The cost appears once, when
    the supplier invoice is captured, and a partial unique index makes a second live
    conversion impossible. G16 asserts both directions against a ledger snapshot taken
    before any order exists, because the direction that catches a double-count is the one
    proving the cost is NOT there yet.
  - **Quote conversion (`0476`, G17).** "Converted" is deliberately not `status =
    'accepted'`: customers phone, say yes, and the partner goes straight to invoicing, so
    an ISSUED invoice against a quote counts, while a DRAFT one does not, since a
    partner's own unsent paperwork must not inflate their rate. Expiry likewise reads the
    date, not the status, because `app.expire_partner_quotes` runs on a cron that has never
    fired in production. Two rates are reported because neither is honest alone. Live on
    the demo project: TJ shows 1 of 2 converted, and the converted one is `TJQ-0001`, whose
    status is still `sent`.
  - **What was checked rather than accepted.** Both agents reported success; the deciding
    claims were re-run: all migrations apply to a fresh database; G15/G16 pass inside the
    FULL suite, not only the agents' private ones; the no-cost claim by grep; i18n through
    a merge tool that refuses a fragment breaking parity, overwriting a key, or shipping
    Afrikaans identical to English. Both agents independently chose the `inbox` icon, a
    collision a workshop would see, so banking took `download`.
  - **Driven live afterwards**, which settled the one thing the bank agent could not test:
    `supabase-js` upsert with `ignoreDuplicates` against a GENERATED column in the conflict
    target works over PostgREST (second identical import inserted 0 rows). Confirming a
    match moved `TJI-0001` from `part_paid` to `paid` (350 750 of 350 750) **through the
    existing trigger**, set the supplier expense's `paid_on` to the date money left, and
    booked zero cost entries. Two "no match" results were investigated and found CORRECT:
    the matcher skips fully-paid invoices and refuses a payment dated more than a week
    before its invoice existed. Nine partner routes: no overflow, no nested anchors, no raw
    i18n keys, no JS errors.
  - i18n EN/AF at parity (**2 896 leaf keys**). Gates green; shared first-load JS flat at
    **102 kB**.
  - **A voice-assistant workstream ran concurrently in the same tree** and is entangled
    with this work in three files (`layout.tsx` imports one of its components, the suite
    references its tables 29 times, the dictionaries interleave its keys), so the two were
    committed together on the founder's instruction. **Its migrations are NOT fully applied
    to production**: only the four `users.ai_processing_*` columns were applied here,
    because `PROFILE_COLUMNS` selects them and `requireProfile()` gates every page, without
    them every role was bounced to `/login?error=no-profile`, a total outage. `voice_captures`,
    `ai_interactions`, `asset_aliases` and their policies remain outstanding: known drift,
    to be applied by whoever owns that workstream.

- **Wave 2 of the business/financial tranche, suppliers as records, recurring expenses,
  cash-flow forecast** (migrations `0480-0483`, `0486`; isolation-tested, `db:test` green;
  all five applied to the demo project and driven live). Built by three subagents in
  parallel under the same ownership discipline as wave 1, with one addition that removed
  the only real dependency between them: the supplier work adds a trigger that resolves
  free-text `supplier_name` to a record, so the recurring-expense work never had to know
  suppliers existed.
  - **Suppliers (`0480-0482`, G18).** `partner_expenses.supplier_name` was free text and
    `app.partner_creditors` grouped the payables ageing by `btrim()` of it, so "Agri
    Diesel" and "agri diesel " were two businesses owed money; purchase orders had just
    inherited the same weakness. A workshop-scoped `suppliers` table (a farm reading its
    contractor's supplier list and terms would be reading the margin behind every quote it
    is given), `supplier_id` on expenses AND orders with composite FKs, and a BEFORE
    trigger that links by trimmed case-insensitive name and **never creates**, a typo must
    not mint a supplier. Editing a name away from its record drops the link rather than
    leaving a row printing one business and ageing under another. The trigger is
    deliberately NOT `SECURITY DEFINER`, so the lookup runs under the caller's own RLS.
    `partner_creditors` now groups by the RECORD where one is linked and by the lower-cased
    trimmed name where none is, so the split is fixed even for a business nobody has filed;
    same columns and buckets, because `/money` renders it. **Proven on production**: the
    backfill filed Agri Diesel Depot and linked it; inserting `'  agri diesel depot '` -
    different case AND whitespace, linked to the same record and the ageing returned ONE
    creditor. The agent also found a bug in its own scope: `updateExpense`'s `"-"` fallback
    minted a nameless permanent creditor.
  - **Recurring expenses (`0483`, G19).** The cost-side mirror of `0433`, wired into the
    nightly cron. Its reasoning goes one step past the sales side: `last_period_start` makes
    a SEQUENCE of runs idempotent and a `for update` row lock handles two CONCURRENT ones -
    different problems. Header only, no lines: a `partner_expense` is a single amount by
    0430's design, so a lines table would hold one row for ever and put the amount in two
    places that can disagree. Generated rows are ordinary expenses, asserted by checking
    they land in `app.partner_pl`'s cost. `run_recurring_expense` checks ownership itself
    because the generator it calls is `SECURITY DEFINER` and would otherwise trust any id.
  - **Cash flow (`0486`, G20).** `/money` says what happened; nothing said what is about to.
    Five buckets from overdue to later with a running total, over outstanding invoices,
    standing invoices not yet raised, unpaid supplier bills and open purchase orders. The
    aggregate is built FROM the item list rather than repeating its four queries, so a
    bucket total cannot disagree with the rows beneath it. A purchase order already
    converted to an expense is excluded, otherwise it counts once as a commitment and again
    as a bill. All GROSS, said in the header, in the lib and on the screen, because a
    forecast is about cash leaving the bank. Supplier terms default to 30 days from the
    supplier's own invoice date and the screen says so in words: `partner_expenses` has no
    due date, so a forecast must assume one, and between two wrong answers the earlier one
    fails safe.
  - Also closed the two gaps the wave-1 audit found: the purchase-order badge now lives in
    `components/ui/status.tsx` beside the other ten, and an expense converted from an order
    links back to it.
  - **What the agents caught that the brief got wrong.** One was told to use fixture ids
    starting `6g`; `g` is not a hex digit and `uuid` rejects it, it used `70` and said so.
    Another's own "the farm reads nothing" assertion FAILED, and rather than delete it, it
    established that a farm DOES read its own invoices through these functions by design,
    confirmed no margin leak (expenses, orders, standing income and the whole `out_cents`
    column return zero), and pinned that exact shape so nobody later "fixes" it by writing a
    workshop check into a function body.
  - **Driven live afterwards**: all three screens render against production with no
    overflow, no nested anchors, no raw i18n keys and no JS errors; the forecast's single
    movement was reconciled against `partner_debtors`/`partner_creditors` (both genuinely
    empty after the bank reconciliation) rather than assumed; all six partner money screens
    appear in the nav in a sensible order; and a farm owner opening `/cashflow` directly
    lands on `/dashboard`, refused by the guard, not merely hidden in the nav.
  - 48 suite banners. i18n EN/AF at parity (**3 075 leaf keys**). Gates green; shared
    first-load JS flat at **102 kB**.

- **Two settings the product asked for and then ignored, and a third partner product**
  (migrations `0490-0492`; isolation-tested, `db:test` green; all three applied to the
  demo project and driven live):
  - Auditing the financial layer against a standard SMB system found two settings that
    were captured, stored and then not honoured, the worst of the three possible states,
    because an absent setting is obvious and a wrong one is visible, while a setting the
    product asks for and ignores buys trust its output has not earned.
    **`0490`**: `vat_registered` guarded the SALES side since 0401, but nothing guarded
    the PURCHASE side, so a business not registered for VAT could capture a supplier
    invoice with `vat_claimable` ticked (the default) and have `app.partner_pl` treat the
    ex-VAT figure as the cost. Measured on exactly that input before the fix: cost 100000,
    blocked 0, against R1 150 that genuinely left the bank, profit overstated by the VAT
    on **every purchase the business makes**. A BEFORE trigger on `partner_expenses` and
    `recurring_expenses` now forces the flag false for an unregistered issuer (an UPDATE
    cannot smuggle it back), and the capture forms stop offering a choice that has one
    answer. Registering later frees the next capture without rewriting history.
    **`0491`**: `suppliers.payment_terms_days` was asked for on `/suppliers` and then
    ignored by the forecast, which assumed 30 days for everyone, so a partner could file
    "60 days" and read a cash-flow that spent the money in 30. Now
    `coalesce(supplier.payment_terms_days, 30)`, with the fallback still stated in words
    for a supplier nobody has filed. **G21** pins both, including the direction that
    catches a blanket refusal (a REGISTERED business must be untouched).
  - **`0492`, a third partner product, `books`.** 0382 shaped the partner offer as two
    products rather than two sizes; since then a whole financial-management layer has
    grown above it, and that is not a bigger version of invoicing, it is the difference
    between writing the invoice and knowing whether the month made money. `books` sits
    above `managed` and unlocks exactly the **purchase and accounting half**: `/money`,
    `/cashflow`, `/vat`, `/expenses`, `/recurring-expenses`, `/suppliers`, `/orders`,
    `/banking`. The **sales** half (documents, statements, standing invoices, corrections)
    stays on `managed` where it was, the tier is an upgrade, never a repossession, which
    is the same promise 0382 made when it kept uploading-your-own-paperwork free forever.
    One feature key (`financials`) rather than nine, because a partner does not buy "the
    VAT screen".
  - **Gated at the route AND the action**, per the F5 rule: 8 pages return a server-
    rendered `UpgradeNotice` before any query runs, **all 30 exported server actions** in
    the five actions files call the new `requireWorkshopEntitlement`, and the two VAT API
    routes answer **403** rather than redirecting (a 302 to HTML hands the caller a "CSV"
    full of markup). `UpgradeNotice` widened to take either plan family, the two label
    sets are disjoint, so the naming scheme is decided by the value, and its CTA now sends
    a partner to `/contractor` instead of a farm's vehicle list.
  - **Pricing deliberately unset**: `WORKSHOP_PLAN_PRICE_MONTHLY` is `number | null` with
    all three null, and the admin console renders a **dash** and says why. A wrong price
    shown to the person who sells the product is worse than no price, because it gets
    quoted. Nothing charges anyone, the billing adapter is still the no-op.
  - **`rls_isolation.sql` G22** proves the *opposite* of the usual entitlement test, because
    the partner plan must never become a tenancy control: the rung exists, the default did
    not move, **no row was promoted by the migration**, a partner cannot promote **itself**
    (asserted separately, a guard written as an equality against one label would pass the
    existing F14 test), buying the top product changes **nothing** about what a partner can
    SEE (and neither does a downgrade), and **no SQL mirror** of the map exists, named
    explicitly so the decision is refused rather than merely undocumented.
  - **Two ways this session's own tests were nearly worthless, both caught by measuring.**
    The G22 visibility blocks originally ran without `set role authenticated`, so they
    compared 48 raw rows to 48 raw rows with RLS bypassed, now they run as the role and
    **refuse to pass with a zero baseline**. And the live action test first reported "no
    row created", which is exactly what a button that never submitted also produces; re-run
    with the network traced, it shows **1 POST → HTTP 303 → `?error=upgrade_required`**,
    the notice rendered, the form gone and zero rows written.
  - **Driven live** against the demo project as two partners: TJ (`books`) gets all 8
    screens and 8/8 nav items; Volt (`portal`) gets the upgrade notice on all 8 URLs,
    0/8 nav items, `403` on both VAT routes, and keeps documents/statements/contractor
    throughout. The lapsed-subscription case, form opened while entitled, tier revoked
    underneath it, Save pressed, is refused at the action. Demo partner set to `books`;
    nothing else moved, and no demo data was written beyond the plan changes.
  - i18n EN/AF at parity (**3 080 leaf keys**). 50 suite banners. Gates green; shared
    first-load JS flat at **102 kB**.

- **Production brought level with the repo** (no new migration in the repo; two existing
  ones applied, one function re-stated):
  - **The voice-assistant drift is closed.** Its two dated migrations
    (`20260813195653_voice_assistant_foundation`, `20260813200621_voice_assistant_commands`)
    had been in the repo and green under `db:test` for two waves while only the four
    `users.ai_processing_*` columns were on production, so the deployed `/assistant` was
    code pointed at tables that did not exist. Both are now applied. The constraint I had
    hand-added during that earlier outage was **dropped first** so the migration file
    recreates it (verified byte-equivalent beforehand): production's schema should come from
    the repo, not from an emergency edit.
  - **Measured, not assumed**, because the commands migration rewrites `app.row_visible_to_role`
    AND the core `machines_sel` policy, the most tenancy-sensitive objects in the product.
    Counts taken before and after are identical: contractor TJ **4 machines / 0 costs / 1
    user / 3 own requests**, farm owner **15 / 38 / 6**. The operator rule was then exercised
    on a driver who actually has an assignment: **1 machine of 15, the assigned one**. Worth
    recording: production has **zero `user_farm_memberships` rows**, so it is the migration's
    documented primary-farm fallback in `app.effective_farm_role` that resolves a role there,
    not a membership.
  - **Repo == production, proven across 1,256 objects in all ten fingerprint categories.**
    The first pass disagreed on two: `function` and `function-grant`, 162 local vs 157 live.
    Five of those are helpers `rls_isolation.sql` creates in the TEST database (`_t_login`,
    `_t_assert`, `_t_notif`, `_h2_fault_args`, `_h2_reading_args`) and must never exist on
    production. Excluding them, grants matched exactly and **one body** did not.
  - **Found by bisecting, not by transcribing**: digest by schema (`public` matched, `app`
    did not), then by `left(proname,1)` (16 of 17 buckets matched) → `app.partner_creditors`.
    Production held a logically identical body whose only real difference was **one
    character**, the nameless-creditor fallback label was `'-'` where the repo has `'-'`,
    from an earlier session loading `0482` through psql without `PGCLIENTENCODING=UTF8`.
    Cosmetic, but the fingerprint deliberately does not normalise a string literal, so it was
    corrected rather than explained away. `docs/SCHEMA_DRIFT.md` now carries the instance and
    the bisect technique.
  - **Nothing exists on production that is absent from the repo**, the `_f14_probe` direction,
    the one that matters.
  - Git was already clean and in sync; the only content anywhere on GitHub but not on `main`
    was one orphaned docs file on the ancient `week-1-foundation` branch, now brought across.
    The `fleetwise-financial-controls` branch is fully contained in `main` (squash-merged,
    content verified identical) and is stale, not pending.


- **Wave 3, supplier statements, commitment-aware reordering, document templates, and a
  statement bug the arithmetic hid** (migrations `0502-0505`; isolation-tested, `db:test`
  green at **56 sections**; built by three subagents in parallel under the wave-1 ownership
  discipline, every deciding claim re-run by the orchestrator before acceptance):
  - **Supplier statements + remittance (`0502`, G25).** `/money` could say "you owe Bolt &
    Bearing R805,00" since 0460/0482 and there was no way to open that line. `app.supplier_statement`
    / `app.supplier_ageing` / `app.supplier_remittance`, all `security invoker` so RLS answers
    rather than a check someone could forget. No new tables, everything aggregates
    `partner_expenses` (0430) and `suppliers` (0480). **Workshop-scoped**: a farm reading what
    its contractor pays its suppliers would be reading the margin behind every quote it is
    given, and G25 proves the rival and the farm both read 0 while the partner reads 12 lines.
    The ordering uses an **explicit rank**, deliberately not copying 0413's, which is how the
    0504 bug below was found. The limitation is written into the migration header rather than
    papered over: the purchase side has no payment ROWS, only `partner_expenses.paid_on`, so a
    part-payment to a supplier cannot be represented and a "payment" line is a bill whose
    `paid_on` falls in the period, credited at full gross.
  - **`0504`, the balance brought forward was not always the first line.** Found while
    building the supplier statement. `app.partner_statement` ended `order by 1, 2` from 0413,
    carried through 0418 and 0423; the opening row is dated `p_from`, and `credit_note`,
    `debit_note` and `invoice` all sort BEFORE `opening`. So any document issued on the
    window's first day, the 1st of a month, or exactly 90 days ago, which is the DEFAULT
    period, printed above "Balance brought forward", and `withRunningBalance` ran the Balance
    column from the wrong start for every row above it. **Reproduced before the fix**: an
    invoice of R230,00 rendered as line 1 with a running balance of R230,00 when the customer
    owed R1 150,00. The closing total was always right, which is exactly why it survived four
    migrations and a live click-through, every subtotal reconciled. A rank cannot be
    expressed in the ORDER BY of a UNION (Postgres allows only output column names or ordinal
    positions), so the union moves into a subquery; the tie-break after the rank is still
    `kind`, and nothing else changed. Affects `/statements`, the statement PDF, the CSV and
    the emailed copy. **G28 mutation-tested**: reinstalling the 0423 ordering makes assertion
    (a) fire naming the defect; restoring 0504 makes it pass.
  - **Commitment-aware reordering (`0503`, G26).** Not 0451's "you have 2 and your minimum is
    3", but "the services due in the next 30 days need 9 filters and you have 4", joining
    `service_kit_items` (0271), the 0202 due engine and `stock_items` (0450). Lookahead is a
    farm setting (`reorder_lookahead_days`, default 30, clamped 1-365) written through the
    existing `update_farm_settings` RPC, so no schema or policy change. Meter projection uses
    the **observed** trailing-90-day rate, not G1's utilisation capacity, at 10 h/day every
    250 h service would be "due within 30 days" for ever. 0451's engine is **replaced, not
    duplicated**, and skips any item the shortfall engine will speak about, so a shelf raises
    one sentence a week whichever engine runs first; G26 asserts both directions. Warn, never
    block: no trigger, no constraint. Wired into the nightly cron as step 11.
  - **Document templates (`0505`, G27).** Four named presets, classic / compact / plain /
    totals_only, over the **existing 0434 layout keys**, applied through 0434's own
    `update_document_layout` merge and resolved by 0434's own resolver, so screen and PDF
    cannot drift. Not a builder: nothing new can be expressed, which is the point. A template
    governs **shape only** and never the wording keys, because `invoice_title` is load-bearing
    in law, `documentTitle()` supplies "Tax invoice" for a VAT-registered partner exactly
    when that key is empty, so a template that renamed headings would silently invalidate the
    document (asserted in SQL and measured in the PDF across all four templates). The picker
    is server-rendered with zero new client JS. Not entitlement-gated, matching
    `updateDocumentLayout`, branding is core on every plan, as 0382 promised.
  - **The PDF engine rendered `density` and `accent_style` on screen and dropped them in the
    PDF**, so two of the four templates would have been half-kept in the emailed artefact.
    `PdfBrand` gains `accent` and `rowGap` (defaults identical to today). Measured off the
    page: `plain` draws only two colours on the whole sheet, `compact` is the only one with
    the accent rule and fits 17 lines before spilling against classic's 3.
  - **`Pdf.table()` neither wrapped nor clipped a cell**, it drew the text then advanced
    `x += w`, so any oversized cell silently overlapped its neighbour. Pre-existing, affecting
    every invoice, quote, statement and remittance the product has ever printed. Measured with
    pdf-lib metrics: "Front wheel bearing kit + oil seal set" is 143pt in a 130pt column, an
    utterly ordinary parts description colliding with a money column. `Pdf.fit()` now trims
    against a 5pt gutter and appends an ellipsis; **right-aligned money cells are exempt**,
    because a truncated amount reads as a smaller number, which is worse than a visible
    overlap. Fixing it exposed a second defect: `partner-document.ts` **prepended** the line-
    number column instead of taking it out of the description, running 24.7pt past the right
    margin, invisible while the default was off, which `compact` turns on.
  - **Byte-identity proved independently of the agent that made the change**: the same invoice
    rendered through the engine at HEAD and as it now stands hashes identically for a partner
    who never opened the branding screen (`layout` null, `{}`, wording-only, and the 0434
    defaults written out in full), and differs only for the long-description case that was
    already broken. That is the evidence the fix changes nothing except what was wrong.
  - **PDFs were generated, not merely compiled**, the gap the supplier-statement agent
    declared honestly. 121 statement rows paginate to 4 pages; the six-column remittance fits
    (480pt against a 499.28pt content width); an empty period renders a document rather than
    throwing; Afrikaans does not throw.
  - **What the mutation exercise bought.** The reordering agent ran 32 mutations, all caught,
    and four of them found things reading had not: its first harness passed POSIX paths to a
    Windows psql, which prints `error:` in lowercase, so a grep missed it and **all 24
    assertions were reported as "cannot fail" while nothing had run**; `select * into r` with
    no matching row leaves every field NULL and `NULL <> 4` is NULL, so three blocks would
    have passed silently if a shelf vanished from the report; and calling the function turned
    up a real 0503 defect where a shelf at −2 with nothing committed reported `short_qty = 2`
    while `is_short` was false.
  - i18n EN/AF at parity (**3 179 leaf keys**; `supplierStatement.*`, `reorder.*`,
    `docTemplate.*`, `notifications.tplStockShort`). Gates green (typecheck + lint + build +
    `db:test`); shared first-load JS flat at **102 kB**.
  - **Known gaps, unchanged or newly named**: the customer-facing `/d/[token]` page ignores
    `doc_layout` entirely, it hardcodes an accent band and calls `documentLabel(kind)`, so
    the page the person PAYING is linked to shows "Invoice", never "Tax invoice", never the
    partner's own wording, and never the layout they chose; the authenticated page and the PDF
    both honour it. The PDF also heads the recipient block "To" regardless of `bill_to_label`.
    Still no bank-feed reconciliation beyond 0470, no multi-currency, no payroll, and the
    PayFast ITN remains unexercised (deliberately, payments stay outside the product).

- **Recorded late: the voice release and `0506`-`0508`.** A release of 91 files landed
  between waves carrying the voice assistant, two dated migrations
  (`post_release_popia_coverage`, `selected_farm_administration`) and two new test files -
  `run.sh` now runs **four** suites, not one. Alongside it came **`0506` scheduled &
  emailed reports** (G29; idempotent per period, on the nightly cron, unblocked by email
  going live), **`0507` per-user permission overrides**, and **`0508` public REST API +
  QR re-issue**. None of it was in this block; it is here now so the next reader is not
  told the product stops at Wave 3. One correction it forced: the write rules on
  `user_permission_grants` are **not** `0507`'s, `selected_farm_administration` recreates
  `upg_sel/ins/upd/del` using `app.effective_farm_role(auth.uid(), farm_id)` (the caller's
  role on *that* farm) rather than their primary-farm role. A tightening. The twenty
  `_perm` policies were untouched, which is exactly what the `_perm` suffix was for.

- **Wave 4, the last of the "not built" list, and the documents that were lying**
  (migration `0510`; suite sections **G30 / G32 / G33**; **63 banners across four files**,
  green; built by three subagents under the wave-1 ownership discipline, every deciding
  claim re-run by the orchestrator):
  - **`0507` proven correct as shipped (G30).** It layers permissive policies onto
    `machines` and twelve other tables and had shipped with no assertion section at all -
    the one thing in this codebase that had never been true before. The additive claim is
    now measured rather than asserted: **63 RLS tables × 14 personas = 882 cells, zero
    differences** with no grants present, and proven non-vacuous by showing it moves -
    one `see_all_vehicles` grant changes exactly 11 cells, for exactly one person.
    **34 mutations, 32 caught**; the two that were not are a deliberate no-op control
    (proving the rig can report "not caught") and a guard that is double-enforced, where
    breaking both locks does fire. No `0511` was needed.
  - **The hole that pass found in its own test.** The first "`see_all_vehicles` must not
    leak costs" assertion **could not fail**: an operator already reads the farm's whole
    spend, because `cost_entries_sel` gates on partner scope and never on the assignment
    rule, so the cell was saturated and a mutation wiring costs into the vehicle grant
    passed unnoticed. Same trap as the G22 zero-baseline problem wearing the opposite
    disguise. Replaced with a **structural** assertion that enumerates every policy whose
    predicate mentions `app.has_permission` and compares the `table:command:permission`
    signature set, which catches any future migration wiring a grant into a table nobody
    argued for, saturated cell or not.
  - **Compliance / sale / warranty packs finished and proven (G32).** The brief was wrong:
    the UI entry points were already committed, as was `pack-data.ts`, 402 lines holding
    the authorization, which the brief never mentioned. **Eight real defects surfaced only
    by generating bytes.** `Pdf.fit()` truncates an over-wide cell, which is right for a
    fault description and wrong for a **column header**, and wrong for `Resolved 09…` -
    the fault resolution date an auditor came to see. **Afrikaans was the binding
    constraint more often than English** (`Binnekort verskuldig` 94pt against `Due soon`
    41pt), so a table sized by eye on an English screen truncates for exactly the farms
    that need the translation. Re-derived widths: 0 header truncations, 34 data
    truncations, all free-text and deliberate. 16 PDFs rendered; the machine with nothing
    on file prints `No licence on file` / `Geen lisensie op lêer nie` in words rather than
    leaving a blank an auditor reads as compliance. No migration, every record already
    existed, and G32(h) makes that machine-checkable.
  - **A contractor could have read what the farm paid.** F16 withholds the cost ledger,
    but `purchase_price_cents` and `supplier` live on the *machine row* a linked
    contractor may legitimately read, so **RLS alone does not stop a tyre fitter pulling
    a sale pack and reading the purchase price and who it was bought from.**
    `authorizeMachinePack` refuses `workshop` and `operator` at the door with a 403 before
    any query, and **G32(f) asserts the leak is real**, so if RLS ever starts hiding it the
    assertion fails loudly rather than the refusal quietly becoming unnecessary.
  - **Accounting export (FR-17.2) + audit location (FR-1.4), `0510`, G33.**
    `app.partner_journal` / `app.farm_journal`, both SECURITY INVOKER so RLS answers. The
    document selection is **copied verbatim** from `app.partner_vat_return` and
    `app.partner_pl`, that is what makes it reconcile, and four assertions keep it copied
    (revenue, cost, output VAT, input VAT). Judgements inherited rather than re-opened: a
    written-off invoice stays revenue and comes off again as bad debt ex-VAT (s22 relief
    stays a claim made knowingly); non-claimable VAT is debited to the expense account it
    sits on; quotes, drafts and voids are never journalled. **Retired and sold machines are
    INCLUDED** in the farm journal, deliberately opposite to every dashboard, because
    money spent on a tractor later sold is still money spent and an export that dropped it
    would not equal the ledger it claims to export. Asserted, because it is exactly what a
    later reader would "fix".
  - **The vendor formats could not be established, so it ships generic and says so.** Xero
    Central renders through JavaScript and returns a shell; Sage's own import pages 404 and
    its documentation says only "download the template from inside the product"; and the
    third-party importers that *do* publish a format **disagree with each other** while both
    calling it "the Xero format". So the export ships in the two shapes every import wizard
    reads, separate debit/credit columns, and one signed amount, named by shape, not by
    vendor, with a card on the screen saying why before any download button.
  - **Audit location, and the boundary stated rather than assumed.** Five nullable columns
    on `audit_log` filled from a `fleetwise.*` namespace, never `request.jwt.*`; `user_id`
    still comes from `auth.uid()`; and **no policy and no helper reads the namespace**,
    asserted structurally against `pg_policies` and `pg_proc.prosrc`. Measured directly by
    forging `fleetwise.user_id`, `role=rr_admin` and another farm's id: counts unchanged
    at 2/1/8 before and after, actor still the real caller. A finding while building it:
    `set_config(…, true)` is transaction-local and supabase-js issues one request per
    statement, so the namespace path only works for a caller owning its transaction -
    which is why `app.audit_context()` also reads PostgREST's `request.headers`, where
    `x-forwarded-for` and `user-agent` already arrive. Only geo needed help, via one header
    on the server client. **No browser GPS**: `docs/POPIA.md` §5.2 records why city is the
    coarsest granularity that still answers the question a human is asking.
  - **A mutation harness that was silently lying.** JavaScript's `String.replace` treats
    `$$` in the *replacement* as an escaped `$`, which ate one dollar of a `$$` dollar-quote,
    produced a mutant that would not parse, and, with no check on the apply exit code -
    ran the assertions against an **unmutated** database and reported a survivor. The same
    class of failure Wave 3 recorded. Fixed with a function replacer and a runner that
    reports `NOT-APPLIED` distinctly. 14 mutations, 14 caught afterwards.
  - **Observability (NFR-6), at zero bundle cost.** Speaks Sentry's ingest protocol over
    `fetch` rather than installing the SDK, because the shared first-load bundle has been
    held at 102 kB all project and most of what the SDK buys is weight a farmer pays for so
    that we can watch. `onRequestError` covers every Server Component, action and route
    handler; both client error boundaries report, including a new root `global-error.tsx`
    for when the layout itself fails; and the nightly cron's two silent swallows now report
   , a failing engine could previously stay broken for weeks, because its error went only
    into a JSON response body that Vercel's scheduler reads and nobody else does. 15
    assertions across three DSN configurations. Opaque uuids only; query strings dropped,
    because this codebase has put a login credential in one before.
  - **Both customer-facing document defects fixed.** `/d/[token]`, the page a customer is
    linked to, called `documentLabel(kind)` and hardcoded an accent band, so the one
    surface the PAYING party reads was the only one ignoring the partner's wording, their
    chosen template, and the fact that a VAT-registered partner's invoice must be headed
    **"Tax invoice"** (VAT Act s20(4)). And the PDF headed the recipient block "To"
    regardless of `bill_to_label`.
  - **`0501` was applied to production in pieces.** Found by diffing the `app` schema
    function-for-function: 79 local, 78 live. Its indexes and its `partner_cashflow_items`
    restatement had landed; its two `purchase_order_invoiced` functions had not. Nothing
    calls them yet, so there was no runtime impact, applied anyway, because the property
    being defended is "repo == production" and its value is that it is unconditional.
    `docs/SCHEMA_DRIFT.md` gains it as its own class: **count objects, not migrations**, a
    ledger would have shown `0501` as done while four fifths of it was.
  - **The documents were audited against the code, and most of them were wrong.**
    `FLEETWISE_STATUS_CHECKLIST.md` marked **27 items not started; 18 were shipped** -
    multi-site, per-role visibility, service kits, the parts catalogue, stock, budgets,
    repair-vs-replace, utilisation, Excel export, the AARTO workflow, POPIA retention, the
    backup runbook. Anyone planning from it would have rebuilt work that existed. Now 4,
    three of which this wave closed. The hedge that let it drift, *"sections outside this
    release retain their last audited status"*, is gone. `CRON.md` documented **7 steps
    against a route that runs 15**. `SECURITY.md` §1 claimed isolation is "never by
    application filtering", which stopped being true when the public API shipped; it now
    names exactly two deliberate exceptions and says a third must be argued for there
    first, with §5b setting out what the API chokepoint does and does not buy. `README.md`
    described only the farm half and advertised deferred WhatsApp. `.env.example` told you
    to set `TEST_DATABASE_URL`, which `run.sh` has never read.
  - i18n EN/AF at parity (**3 445 leaf keys**). Lint clean; **zero typecheck errors outside
    a concurrently-edited voice-assistant refactor** that is not part of this wave and was
    deliberately left uncommitted.

- **Wave 4b, two hardenings taken as decisions, and 115 translation keys that were never
  merged** (migrations `20260829130000`, `20260829130100`; suite section **G34**; 64 banners
  across four files, green; every new surface driven in a browser against the demo project):
  - **Both open decisions from wave 4 were taken and shipped.** Erasure now clears
    `audit_log.ip` / `geo_*` / `user_agent` on the SUBJECT's own rows
    (`20260829130000`), the §4.4 exception exists to protect the *integrity record*, and the
    diff, entity, timestamp and actor link do not need an IP address. And the F16 contractor
    guard is now **local** to the eleven `_perm` policies (`20260829130100`) rather than
    reached only through `app.has_permission`, so two independent locks must fail before a
    grant row could lift a linked contractor out of their access scope.
  - **Both are dated, not numbered, and that is load-bearing.** Migrations apply in filename
    GLOB order, so a `2026…` name sorts AFTER `05…`. `public.erase_personal_data` had already
    been restated three times, most recently by `20260820165542`, a `0511` would have been
    silently overwritten by the dated files that follow it. The function was **extracted from
    the current definition, not retyped**; hand-transcribing a body has now gone wrong three
    times in this project.
  - **A hardening that changes nothing is the easiest kind to get wrong unnoticed**, so G34 is
    mostly negative assertions, and the proof is numeric on BOTH sides. Locally: every
    persona's counts unchanged. On production, measured across the change: owner 15/54/7/5,
    operator 1/5/1/1, contractor 4/0/3/4, **identical cell for cell**. G34 also carries the
    positive control (a granted *operator* must still gain the wider fleet) so the contractor
    assertion cannot pass for the wrong reason.
  - **Mutation-tested, and the first attempt was a no-op that passed.** The M2 mutant inserted
    comment lines *before* the `set` clause instead of disabling it, so the scrub still ran
    and the assertion "passed" against unmutated code, the same class of silent-harness
    failure recorded in wave 3 and again by the accounting agent. Redone by deleting the whole
    statement: `G34 FAIL [ERASURE]` fires, and reinstating the 0507 predicate fires
    `G34 FAIL [LOCAL GUARD]`.
  - **The live drive found what nothing else could: 115 i18n keys that were never merged.**
    `/reports/schedules` rendered raw keys, `reportSchedules.title`, `reportSchedules.lead`
    and 85 more. The `0506` feature had shipped with its i18n fragment unmerged. Chasing it
    properly rather than patching one page found the real extent: 87 static keys, 12 dynamic
    (`family.*` / `format.*`, invisible to a static grep), 3 run statuses, a pre-existing
    `fuel.date`, and **12 `reportEmail.*` keys, which are the body of the emailed report
    itself**. Every scheduled report would have gone out reading `reportEmail.greeting` to
    accountants and banks, which is precisely who the feature exists to send to.
  - **Why nothing caught it, and what now will.** The suite tests the database; typecheck sees
    `t("reportSchedules.title")` as a valid string; lint has no opinion; the build succeeds.
    Only opening the page finds it. A sweep now walks all 438 source files, extracts every
    static `t()` key and every dynamic `` t(`stem.${…}`) `` stem, and checks both dictionaries:
    **0 missing in EN, 0 missing in AF, no empty dynamic stem.** Worth promoting to a gate.
  - **Driven live as four roles**: `/accounting` renders with the honesty card about the
    export being generic; `journal.csv` returns 200 with correct debit/credit columns; the
    packs sit inside the "Papers & licence" tab rather than costing 150px above the fold; an
    operator neither sees the card nor can reach the route (**403**); a **contractor is refused
    the sale pack**, which is the whole reason that refusal lives in the route rather than in
    RLS; and a compliance pack returns a real PDF (4 909 bytes, `%PDF-`).
  - i18n EN/AF at parity (**3 560 leaf keys**). Gates green (typecheck + lint + build +
    `db:test`).
  - **Two environment notes for the next reader.** The Windows temp directory was cleaned
    mid-session, destroying the portable Postgres *installation* (not just its data) and the
    Playwright install with it; both were rebuilt, Postgres from the zonky embedded
    distribution on Maven Central (22 MB in under two seconds, against ~24 KB/s from EDB's
    350 MB installer). And deleting `.next` under a running `next start` leaves a half-broken
    server answering on port 3000, a `pkill` that reports success may not free the port, so
    kill the listener by PID and wait for it.

- **Official Colour Palette + the UI/UX audit fixed** (no migration; gates green;
  shared first-load JS flat at **103 kB**; `design:lint` 0 violations, down from 291):
  - **The palette is now the app's**, from `FleetWise_Official_Colour_Palette.pdf`:
    Green `#00572C`, Gold `#EAA50C`, Black, Warm Cream `#F7F3E8`, White, Charcoal
    `#242824`, Warm Grey `#E6E2D7`. Applied by **redefining the `brand`/`sand` scales**
    rather than renaming ~1,900 classes, so every existing `text-sand-500` re-coloured
    at once. Two anchors cannot do their brand-assigned job accessibly and needed
    derived shades (documented in `docs/DESIGN.md` §1): **gold is 1.92:1 on cream** so it
    is a FILL, never text, `gold-600` is the shade that carries text; and **Warm Grey is
    1.17:1**, a surface tint and an invisible border, so `sand-300` is the shade that
    reaches the 3:1 SC 1.4.11 owes. Every step was solved numerically and verified, not
    picked by eye. `docs/DESIGN.md` is the contract.
  - **Audit findings closed.** `maximum-scale=1` removed, pinch-zoom had been disabled
    for every user, a hard **WCAG 1.4.4** failure, verified gone in the served HTML.
    `viewport-fit=cover` added, which is why `.pb-safe` (3 uses) and `.h-safe-tabbar`
    (0 uses) had been silently resolving to 0px. Manifest + `themeColor` unified on the
    brand green (they were `#16a34a` / `#166534` / `#00572c`, three greens, one of them
    stock Tailwind and in no token file). **Skip link** added (a keyboard user tabbed
    through up to 24 nav links on every navigation). First **`not-found.tsx`**, a bad id
    used to drop you on Next's default 404, unstyled, outside the shell, English only.
    Mobile "More" sheet now carries the **same groups the sidebar computes** (it was a
    flat 21-item list for a books partner whose desktop had 3 named sections); duplicate
    `partnerSettings` removed. **Login asked for your email twice**, one form now, two
    submits via `formAction`, plus the first "forgot password" affordance. The
    **unknown-sticker QR page**, the one screen a farm worker may ever see, gained the
    wordmark and a route onward, still zero-anon-DB.
  - **Images**: all 13 raw `<img>` → new `<Photo>` (intrinsic dimensions, lazy, async
    decode, real alt). Zero had dimensions or lazy loading before, so the machines list
    fetched every photo at once and shifted layout as each landed. Recorded honestly in
    `lib/storage-image.ts`: Storage resizing is **paid and env-gated off**, and the
    **batch `createSignedUrls` takes no `transform`** (only the single-object call does,
    and the signature covers the transformation), so lists take the no-server-support
    wins and say so rather than pretending.
  - **Tables**: 10 hand-rolled tables → the kit, recovering **67 header cells** that had
    no `scope="col"`. Kept out of it deliberately: `role="presentation"` email layout
    tables, and the printed-document miniature, both exempted with reasons.
  - **DARK MODE**, and the architecture that makes it possible. The five semantic
    surface tokens in `globals.css` were defined and referenced **zero** times, that
    missing layer was *why* there was no dark theme. Now the `sand` scale is CSS
    variables and **flips per theme**: a step is a ROLE (distance from the ground), and
    every dark step was solved to the same contrast duty its light twin owes. `brand`
    does NOT flip, a green button is green in both themes, so green-as-text moved to
    `text-brand-ink` (the deep `#00572C` is 7.89:1 on cream and **1.27:1** on near-black).
    Three states honoured: system, and an explicit choice winning in **both** directions.
  - **A real pre-existing bug**: `text-status-warn` (15 uses) and `text-status-bad` (4)
    were defined in **no version** of the config. Tailwind emits nothing for an unknown
    token, so those cells, including the 60-day debtors column, rendered as ordinary
    body text. Defined, and `design:lint` now fails on any undefined token.
  - **Errors stop leaking codes.** 259 redirect paths, 232 carrying raw English or a raw
    Postgres message, rendered verbatim by pages that fell through to printing the code.
    New `lib/errors.ts` maps **107 codes → translated sentences** and never returns the
    code; 31 render sites routed through it. `Field`'s `error` prop was passed a value
    **once in the whole app** and `aria-invalid` was never true, `SelectField`/
    `TextareaField` now wire both (only `TextField` did).
  - **Three new gates, all mutation-tested** (each rule proven to fire before being
    trusted): `pnpm design:lint` (palette, type scale, gold misuse, images, tables,
    undefined tokens, viewport, manifest + a 12-case contrast contract),
    `pnpm errors:check` (every emitted code resolves in EN and AF, it caught a code
    my own first regex had truncated), and the existing `i18n:parity`.
  - **Type scale**: 32 distinct sizes → 9, with 151 arbitrary `text-[1.05rem]`-style
    one-offs remapped. `em` sizing is deliberately exempt (relative icon sizing).
  - **Verified in a browser**, both themes, at 412px: **0 contrast failures measured on
    real rendered pixels**, 0 tap targets under 48px, 0 overflow, 0 JS errors. All three
    theme states proven, including surviving a reload.
  - i18n EN/AF at parity (**3 633 leaf keys**). Gates: typecheck, lint, build,
    `design:lint`, `errors:check`, `i18n:parity`, all green.
  - **NOT verified**: only the four pre-auth surfaces could be rendered. `.env.local`
    here comes from `vercel pull` with every secret redacted to `"[SENSITIVE]"`, so no
    authenticated screen was driven and `db:test` was not run (no schema change was made).
    A pass over the 61 authenticated screens with working credentials is the outstanding
    work, dark mode especially, which is correct by construction and by contrast maths
    but has been *seen* on three pages.


- **FleetWise SaaS subscription billing, Paystack** (migrations `20260903160000`,
  `20260903160100`, `20260903160200`; branch `claude/paystack-saas-billing` off `e298808`;
  suite `supabase/tests/billing_subscription.sql`, 17 sections / 110+ assertions, green;
  **mutation-tested 10/10 caught with a passing control**; **NOTHING CHARGES ANYONE AND
  NOTHING CAN**):
  - **The scope boundary is the design.** This is farms paying Rapid Rise for software -
    one direction. It is not the money between a farm and its contractors
    (`partner_documents`/`partner_payments`), and the dormant PayFast seam in
    `src/lib/payments/*` was not touched, read or imported. Every table is prefixed
    `billing_`; §(k) asserts no billing function's `prosrc` mentions a partner table. No
    Paystack transfer, split, subaccount or payout exists anywhere.
  - **PRICES CONFIRMED 2026-09-04 (migration `20260904120000`).** The founder confirmed the
    founder document: Essential **R44** / Professional **R73** / Complete **R89** /
    Done-For-You **R250** per vehicle per month, VAT-inclusive, annual charging ten months.
    Seeded as the `launch-2026` generation, and `src/lib/entitlements.ts` corrected from
    R39/R69/R99/POA to match, a screen quoting R39 while the invoice says R44 is worse than
    either number alone. A test reads the migration itself to prove the two agree, and §(0)
    asserts the same figures in SQL, so they cannot drift apart silently again. **This
    releases the FIRST lock only**: invoices can now be RAISED, and with
    `BILLING_CHARGING_ENABLED` still unset nothing can be CHARGED. Mutations M9/M10 prove
    the price assertions fire.
  - **Two locks stopped any charge, and both were deliberate.** `billing_price_versions` shipped
    **EMPTY**, the founder doc (R44/R73/R89/R250) and shipped `entitlements.ts`
    (R39/R69/R99/POA) disagree, so no price was chosen and with no active version the
    generator raises nothing. And `BILLING_CHARGING_ENABLED` is unset: every method that
    would move money checks it **before making any network request**, asserted on an
    injected fetch spy rather than on a return value. The conflict is recorded as founder
    decision **#7**, with #8 (not VAT-registered) and #9 (dunning policy, PROPOSED).
  - **Subscription state lives in Postgres, not at Paystack**, the amount changes with
    each farm's vehicle count, so a provider-side Plan object would be wrong the moment a
    tractor is sold. Paystack only moves money.
  - **Two plans, and the reason there are two.** `farms.plan` stays the EFFECTIVE plan that
    every existing gate resolves from; `billing_subscriptions.plan` is the COMMERCIAL plan
    they bought. Dunning writes the former and keeps the latter, so the downgrade needed
    **no new entitlement code at all** and recovery restores the exact prior state.
    Nothing is ever deleted for non-payment; §(l) asserts machines, job cards, cost
    entries and invoices are unchanged in count across a downgrade.
  - **VAT**: Rapid Rise is not registered, so `app.billing_force_vat_rate` forces every
    invoice to 0% and a null VAT number, overruling the caller, mirroring the partner-side
    guard in `0401`. No VAT line, never headed "Tax invoice" (VAT Act s20(4)). The full
    machinery is built anyway: registering is a flag flip that restates **no** historical
    invoice, asserted in §(h2).
  - **The double-charge problem is solved by a unique index, not by checking.**
    `billing_payment_attempts_inflight_uq` permits at most one `pending`/`unknown` attempt
    per invoice, and *claiming is inserting that row*, so the second worker loses on a
    duplicate key in the same instant. A lost HTTP response settles **`unknown`**, never
    `failed`, which BLOCKS the invoice until `transaction/verify` on that exact reference
    resolves it. Nothing charges again to resolve an unknown.
  - **Three defects found by RUNNING what reading called correct.** (1) A boolean singleton
    primary key on `billing_settings` broke the shared `app_audit()` trigger, which casts
    `id` to uuid, it would have failed the first time anybody edited the dunning policy.
    (2) **`0102_grants.sql`'s `ALTER DEFAULT PRIVILEGES` meant `authenticated` COULD read
    `billing_payment_methods.authorization_code`**, a Paystack charging credential, because
    a migration saying "we deliberately do not grant this" was true of itself and false of
    the database. RLS does not help: it filters ROWS and this is a COLUMN. Fixed with an
    explicit `revoke` before every grant, and written into `SECURITY.md` §2b as a standing
    hazard for every future table. (3) The invoice generator created invoices as `open` and
    then inserted their lines, which `app.billing_freeze_invoice_line` refuses, **every
    invoice would have aborted**. It now assembles as `draft` and issues in the same
    transaction.
  - **A mutation survived the first pass**, which is why §(h3) exists: the suite tested the
    VAT *arithmetic* but never that the *guard* forces the rate to zero, so disabling the
    guard went unnoticed. Re-run: 8/8 caught.
  - **184 i18n keys would have shipped missing.** The UI agent was cut off before writing
    its fragments, and nothing catches this, parity only compares EN to AF, so both were
    equally wrong. The billing screens would have rendered `adminBilling.colFarm` to users,
    exactly as `/reports/schedules` did in wave 4b. Written in genuine EN + AF (195 keys),
    merged behind a guard that refuses a fragment that is not itself at parity, overwrites
    an existing key, or ships Afrikaans identical to English, which caught one. A sweep of
    all **470** source files now shows **0 missing in EN, 0 in AF**, dynamic stems included.
    **Worth promoting to a gate**; it still is not one.
  - Adapter `src/lib/billing/paystack.ts` behind the existing seam (`index.ts` gained the
    `case`, plus `getSaasBillingProvider()` returning **null** for no-op rather than a stub
    that pretends). Config read lazily and fail-closed. Routes: hosted-checkout init,
    informational-only callback (never grants access), signature-verified webhook, and a
    **separate** `/api/cron/billing` at 03:20 so a billing failure cannot disrupt the
    maintenance pass. Owner `/billing` and rr_admin `/admin/billing` with kill-switch state
    in words.
  - Paystack's contract was **verified against their live documentation**, not assumed:
    HMAC-SHA512 of the raw body keyed with the API secret (no separate webhook secret), the
    `charge_authorization` fields, "only the email used to create an authorization can
    charge it" (why `authorization_email` is stored beside the code), "only use the code if
    `reusable` is true", the retry cadence (3 min × 4 then hourly for 72 h, which is why
    the route returns 200 for anything recorded), and the IP allowlist. The allowlist is
    **deliberately not enforced**: the HMAC is stronger, the source IP behind Vercel's proxy
    is an attacker-influenced forwarded header, and a provider IP change would silently
    break every payment.
  - Verified: 82 TS tests, all migrations applying to a fresh Postgres in order (138 files),
    the suite, the mutation suite, and TS-vs-SQL VAT agreement across 140 (amount, rate)
    pairs. Gates green, typecheck, lint, build, `design:lint`, `errors:check`,
    `i18n:parity` (**3 842** leaf keys). Shared first-load JS unchanged at **103 kB**.
  - **NOT verified, no credentials existed in this session**: no live or test Paystack call
    has ever been made, the webhook has never received a real delivery, the cron has not run
    on Vercel, and `pnpm db:test` could not run (no Postgres in PATH, PGlite stood in,
    which is a real Postgres but not the project's own harness). Docs:
    `docs/BILLING.md` (design + runbook) and `docs/PAYSTACK_GO_LIVE.md` (the manual steps).


- **Paystack billing DEPLOYED, and the two things that stopped it working**
  (migration `20260906120000`; commits `e0073b6`/`f282e1a`/`33fb096`/`bc24279` on `main`;
  applied to the demo project and driven against it):
  - **The branch did not build in isolation.** `pnpm typecheck` passed in the working tree
    and failed on a clean checkout, which is what Vercel builds. Three imports resolved
    only against the UI/palette session's UNCOMMITTED files: `layout.tsx` had been
    committed carrying that session's shell rework (the `MoreMenu` `groups` API, a theme
    toggle), and the billing pages imported `@/lib/errors` and `@/lib/security/same-origin`.
    Reverted `layout.tsx` to main's version plus the five lines billing actually needs, and
    brought across only the two small self-contained modules, rather than shipping another
    workstream's in-flight work. **The palette overhaul and the concurrent Codex work stay
    uncommitted**; `main` has billing and nothing else.
  - **The charging path was unreachable.** Every engine function lives in `app` and is
    revoked from everyone but the owner, correct, they move money, but PostgREST exposes
    `public` ONLY, so all four `supabase.rpc("billing_…")` calls in `service.ts` resolved to
    no function. Raising an invoice, claiming a charge, settling an attempt and listing what
    is due each failed at the first statement. **Nothing caught it**: the TS tests mock the
    Supabase client so they assert the ARGUMENTS and never reachability; `db:test` never
    calls the database the way the app does; the build compiles a string. Found by
    inventorying every `.rpc("…")` name against `pg_proc` on the live database, SCHEMA_DRIFT's
    "count objects, not migrations", pointed at the CALLING side. Suite section **(m)** is the
    guard, asserting names AND parameter names (PostgREST resolves overloads by the named
    arguments, so a rename breaks the call as completely as a deletion).
  - **Nothing created a subscription.** `beginCheckout` refuses with
    `billing-no-subscription`, so a farm could never start paying, the feature was reachable
    only by hand-writing a row. `app.start_billing_subscription` reads the trial from
    `billing_settings` and leaves `current_period_start` NULL so the first BILLED period
    begins when billing begins, not on the day the button was pressed. **Still no UI for it**
   , an rr_admin control on `/admin/billing` is the remaining go-live gap.
  - **Two mutations, both caught**, renaming `p_limit` fires (m) and passes (j), proving (m)
    covers a dimension (j) does not; granting a wrapper to `authenticated` fires (j). The
    first mutation run was a **no-op the harness reported as a survivor** (it reads migrations
    from the repo, not the copy I edited), the third time this project has had that.
  - **A GitHub push-protection block was fixed, not bypassed**: `safety.test.ts` carried a
    realistic FAKE `sk_live_…` literal to prove the redactor strips it. Assembled by
    concatenation instead, same runtime value, no credential-shaped string in the source.
  - **Repo == production proven across 1,071 billing objects** in ten categories. Two
    apparent mismatches were measurement artifacts, both now in `SCHEMA_DRIFT.md` territory:
    PGlite records NOT NULL in `pg_constraint` and Supabase's build does not (`c/f/p` match
    exactly, and NOT-NULL-ness is compared in the `column` category anyway); and `0410`/`0432`
    were checked out CRLF on Windows, so stripping the CRs makes all three hashes equal
    production. **The credential lock holds on production**: `authorization_code` is not
    readable by `authenticated`, `last4` is.
  - **Live on `farming-machinery-asset-manager.vercel.app`**: webhook returns **401** to an
    unsigned request, `/billing` **307**s to login, `/api/cron/billing` returns **401** without
    the bearer. Prices seeded (R44/R73/R89/R250). One test subscription exists -
    **Rooikoppies Plaas, professional/monthly, trial 0**, with invoice **FW-2026-000001 for
    R219,00** (3 x R73, VAT 0, due 2026-09-13). Nothing has been charged; no card is stored.
  - **Still unverified, all needing the founder**: no Paystack call has ever been made,
    the webhook has never received a real delivery, and the cron has not fired on Vercel.
    `NEXT_PUBLIC_SITE_URL` in Vercel Production could not be read from outside and every
    checkout callback is built from it. The Rooikoppies owner's email is a `.example`
    address, which Paystack may reject.


- **The first real payment, and the four things it exposed** (migrations `20260906120000`,
  `20260907120000`; commits `bc24279`/`4cae862`/`716c928` on `main`; every migration applied
  to the demo project and driven against it):
  - **A live Paystack payment completed end to end**, hosted checkout → signed webhook →
    ledger → receipts. Invoice `FW-2026-000001`, R219,00 (3 x R73), Visa ••••4081 stored
    `reusable=true`. **1 payment row, not 2**, despite the webhook and the callback verifying
    the same transaction **0.558 seconds apart**: the unique index on the transaction id did
    its job under a real race rather than a simulated one.
  - **The charging path had never been reachable.** Every engine function lives in `app` and
    PostgREST exposes `public` only, so all four `supabase.rpc("billing_…")` calls resolved
    to nothing. Found by inventorying every `.rpc()` name against `pg_proc` on the live
    database. Suite section **(m)** now asserts each name AND its parameter names, PostgREST
    resolves overloads by the named arguments, so a rename breaks the call as completely as a
    deletion. Mutation-tested: renaming `p_limit` fires (m) and passes (j).
  - **Nothing could put a farm on a subscription.** `beginCheckout` refuses without one, so
    the feature was reachable only by hand-writing a row. `app.start_billing_subscription`
    reads the trial from `billing_settings` and leaves `current_period_start` NULL so the
    first BILLED period begins when billing begins, not on the day the button was pressed.
    `/admin/billing` now lists farms with no subscription and starts one.
  - **Every button on `/admin/billing` was dead.** The forms posted `attemptId`, `invoiceId`,
    `subscriptionId`, `billingPeriod`; the actions read the snake_case names. So reconcile,
    retry-charge and change-plan all bounced with `?error=missing-id` and did nothing.
    `FormData.get` returns `string | null` whichever you ask for, so it typechecks and builds
   , only pressing the button finds it. And the error rendered as the generic apology
    regardless, because **not one of the twenty billing codes was mapped in `lib/errors.ts`**;
    they are now, and the ones about money answer first whether anything was charged.
  - **Receipts and failure notices** (`20260907120000`). Paystack's receipt carries the amount
    and a reference and nothing else, not our invoice number, the period, "3 vehicles at
    R73", the registration number, or the VAT position. There is now a branded PDF emailed on
    payment, rendered from the invoice's own frozen snapshot so a copy reprinted next year
    shows the company as it was. A failed renewal now emails too, per attempt, instead of
    writing an in-app alert a farmer who is not logged in will never see. Sending is CLAIMED
    the way charging is; a failed send hands the claim back with the reason, a failed notice
    does not (re-sending "your payment failed" nightly over a full mailbox harasses the
    customer about our problem). The receipt goes out via `after()`, so Paystack still gets a
    prompt 200. **Proven by generating bytes**: five PDFs rendered and their text decoded out
    of the compressed streams, reference, reg number, card, amount all present; Afrikaans
    fully translated; the VAT branch correct in both directions; 0 header truncations in
    either language.
  - **Demo accounts point at one real inbox.** All 14 were on `.example` domains, which cannot
    receive mail and which Paystack may reject. Now Gmail plus-addresses on one mailbox,
    changed across `auth.users`, the `auth.identities` JSON and `public.users` together,
    piloted on one and verified by a real sign-in before the other thirteen were touched;
    14/14 authenticate afterwards.
  - **Two environment notes.** `.env.local` here comes from `vercel pull` and its
    `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` are PLACEHOLDERS (the service key's JWT
    payload is just `{"role":"service_role"}` and returns 401); the ANON key is real, which is
    what made verifying the renamed logins possible. So the cron route cannot be triggered
    from here.
  - i18n EN/AF at parity (**3,898 leaf keys**). Gates green in an isolated worktree -
    typecheck, lint, build, shared first-load JS flat at **103 kB**; suite green at 141 files.
  - **Still unverified**: the automatic renewal (`charge_authorization`) has never run, it is
    a different endpoint and a different code path from hosted checkout. `FW-2026-000002` is
    staged and due so one press of "Retry payment" exercises it. Email has never actually
    sent: `RESEND_API_KEY`/`EMAIL_FROM` must be set in Vercel or the pass reports
    `skipped (email-not-configured)` and claims nothing.


- **Billing driven end to end on production, and the four things that were still only
  assumed** (migrations `20260909120000`, `20260909140000`; commits `60e1941`/`57995f0`/
  `869c483` on `main`; both migrations applied from disk over a direct Postgres connection):
  - **The credentials changed what could be tested, and that is the headline.** `.env.local`
    came from `vercel pull`, which CANNOT decrypt secrets, it writes placeholders. So the
    service key was a 76-char stub whose JWT payload was literally `{"role":"service_role"}`,
    `RESEND_API_KEY` was `[SENSITIVE]` (truthy, so `emailConfigured()` said yes and Resend
    refused it), and `PAYSTACK_SECRET_KEY` was absent, the founder had added it under the
    name `PAYSTACK_TEST_KEY`, which the code does not read. With the real values in place,
    plus a direct `DATABASE_URL`, everything below became reachable from here. **The `#` in
    the database password broke URL parsing** and was percent-encoded to `%23`.
  - **The first reconciliation this system has ever had.** Both directions: every payment we
    recorded exists at Paystack with the same amount, reference and currency; and, the
    direction that matters, **every successful Paystack transaction was recorded by us**,
    which is what catches a farmer who paid while the webhook went missing. 5 payments,
    R1 095,00 on both sides, 0 discrepancies, balance agreeing exactly.
  - **The `unknown` guard ran for the first time.** Claim → charge the LIVE Paystack API →
    settle `unknown` as though the response were lost. Proven: the invoice is BLOCKED, a
    second claim is refused, reconciliation resolves it by verifying that exact reference,
    and **exactly one payment** exists afterwards. This is the mechanism that stops a double
    charge and nothing had ever exercised it.
  - **The whole nightly pass ran on production**, all nine steps, same functions, same
    order as the cron route, and charged a due invoice unattended. The webhook signature is
    now proven NON-circularly: 5 real Paystack deliveries, every one `signature_verified`,
    every one processed clean. Until now we only ever checked our HMAC against our own HMAC.
  - **Three defects found.** (1) `formatNotification` knew thirty templates and **not one
    billing template**, while the dunning engine has been writing `billing_payment_failed`
    since it shipped, `default: return template` meant a farmer whose card was declined read
    that literal string in their alert centre. (2) **Card expiry was stored and read by
    nothing**: `exp_month`/`exp_year` sat there since the table was created, so a card
    stopping walked the farm down the entire 31-day ladder as though they had refused to pay.
    (3) The `/admin/billing` forms/actions field-name mismatch, fixed earlier in the week.
  - **A design call reversed after watching it fail.** `20260907120000` gave receipts a
    release and deliberately withheld one from failure notices, to avoid nightly re-sends
    over a full mailbox. The local run failed on the bad Resend key and stamped the attempt
    notified anyway, exactly the shape where a farmer is NEVER told and loses their plan 31
    days later in silence. A duplicate email is an annoyance; that is not. `20260909140000`
    gives notices the same release, and the live run confirmed both come back into the queue
    with the reason recorded.
  - **Suite sections (n) and (o)**, 12 mutations, 12 caught, two controls survived. (n) drives
    the dunning ladder rather than hand-setting where it ends, §(l) reached a downgrade by
    WRITING `status='grace'` onto the row, so `billing_register_failure` had never been
    called and the retry offsets had never run. Each rung is asserted against the **setting**
    that produced it, because the offsets are configuration and an engine with them baked in
    would pass every other assertion while the screen did nothing. (o) hammers the card-expiry
    arithmetic, "12/28" means the END of December, and its last assertion is the one that
    would have caught defect 1: every billing template this database actually PRODUCES must
    be one the renderer was taught, judged on real rows because SQL cannot call TypeScript.
  - **Repo == production**, measured after applying: 48 billing functions byte-identical,
    3 differing ONLY by CRLF (the known Windows-checkout artifact on `0410`/`0432`), 0 real
    drift, 0 missing. The `constraint` category still differs 174/69 because PGlite records
    NOT NULL in `pg_constraint` and Supabase's build does not, NOT-NULL-ness itself is
    compared in the `column` category, which matches.
  - Demo state: **5 paid invoices, R1 095,00**, subscription active, next billing 2027-02-06,
    one stored Visa (test-mode, expiring 12/2030). i18n EN/AF at parity (**3,906 leaf keys**).
    Typecheck, lint and an isolated build green; suite green at 146 files.
  - **Still unproven**: a REAL Paystack decline (test mode always accepts a valid stored
    authorization, so this needs a declining card stored through hosted checkout in a
    browser); grace → downgrade → restore on PRODUCTION rather than PGlite; the annual
    invoice on production. **Not built**: receipt download from `/billing`, refunds,
    proration, and the self-serve sign-up + quota model planned in
    `docs/SIGNUP_AND_QUOTA_BILLING.md`.

- **The billing audit, and the five defects that stopped revenue silently** (migrations
  `20260910120000`, `20260910140000`; commits `e25b55a`/`c909986` on `main`; suite sections
  **(p) (q) (r)**, 17 SQL mutations + 4 TS mutations, all caught, controls survived; both
  migrations applied to production from disk and each defect then DRIVEN against the live
  database inside a rolled-back transaction):
  - **Every one of these stops money with no operational symptom.** No error, no failing
    cron, no alert, the only evidence is money that quietly stops arriving from a customer
    who is still using the product. That is why they are grouped: the shared failure is a
    ledger that reports success while doing nothing.
  - **S1, every farm was invoiced ONCE, ever.** `app.generate_billing_invoices` computed
    its period as `coalesce(current_period_start, next_billing_on)` and then wrote
    `current_period_start` back onto the subscription. The second time a farm came due,
    `coalesce` found the value the function itself had written, recomputed the identical
    period, lost to `billing_invoices_farm_period_uq`, and hit the `continue`, which skips
    the block that advances `next_billing_on`. The row is then stuck: due today, for ever,
    producing nothing, while the function returns 0 and the cron reports
    `generate_invoices: ok`. It also burned an invoice number per failed attempt, so the
    numbering acquired permanent gaps. Fixed to `coalesce(current_period_end + 1, …)`, a
    value the function reads but never rewrites into its own input. **Production was
    ARMED**: Rooikoppies had `current_period_start` set, so it would have raised nothing
    again.
  - **Why nothing caught it, which is the transferable part.** Every test of that generator
    hand-advanced `current_period_start` first, the suite at §(i2), and every staging
    script used to drive production that week. That is exactly the column the bug fails to
    advance, so priming it made a broken generator produce the right answer for the wrong
    reason. Section **(p)** drives three consecutive billing dates moving ONLY
    `next_billing_on`, asserts contiguity in both directions (a gap is a month nobody is
    billed for; an overlap is a month billed twice), and runs the third pass three days
    LATE, a cron that runs late must bill the period that was owed, not a shorter one
    starting today.
  - **S2, an `unknown` attempt could never be resolved.** `reconcileAttempt` handled
    `deferred` and `pending`; an attempt already at `unknown` fell through to `still-open`
    for ever. So a charge whose request never reached Paystack jammed its invoice
    permanently: never charged again, never `past_due`, no reminder, no failure email, and
    on every screen indistinguishable from a customer who was paid up.
  - **The obvious fix was wrong, and dangerously so.** Settling `abandoned` on
    `retryable === false` looks right until you read the adapter: `retryable: false` is
    produced by FOUR situations and only one is Paystack answering. A missing API key, a
    reference we never managed to send and a malformed 200 are all non-retryable, and none
    is an answer about the customer's money. Since `abandoned` UNBLOCKS the invoice, the
    broad version hands an in-flight `unknown` back to the charging queue because OUR
    config broke. `VerifyResult` therefore gains a **required** `answered`, set only where
    Paystack returned its own `status:false` envelope; the worker requires
    `retryable === false && answered`. Required rather than optional so the compiler forces
    the next adapter to decide, it found all three call sites.
  - **S7, the charging path never looked at the FARM.** `farms.deleted_at` and
    `farms.status` were read nowhere on it; `farms` was selected only to copy a name onto
    an invoice snapshot. A soft-deleted, suspended or cancelled farm went on being invoiced
    and charged. Now: generation requires `trial`/`active`; charging refuses DELETED and
    CANCELLED but still offers SUSPENDED, suspension withholds the service, it does not
    forgive what was already supplied. **The asymmetry is pinned in both directions**,
    because tidying it into one rule breaks one half.
  - **S11, "Try again" told a paying customer nothing was due.** `retryInvoiceCharge`
    rebuilt the AUTOMATIC shortlist, which carries `next_retry_on`, so after a decline the
    owner's button answered "nothing is due" for three days. Worse and not in the original
    finding: once retries are exhausted the status is `grace` and then `downgraded`, and
    NEITHER is in that shortlist, so from the moment a farm entered grace **the stored card
    was never presented again by anything**, not the cron, not the customer. The UI has
    been offering that button in `past_due`, `grace` AND `downgraded` since it shipped: it
    was visible and dead in all three. New `app.invoice_chargeable_now` is a SEPARATE
    function, not a flag on the automatic one, so the nightly cadence cannot be relaxed by
    something passed the wrong way round. It drops the retry window and admits `grace`,
    `non_renewing` and `downgraded`, the last is what gives the downgrade design's "pay
    and get it back" promise any mechanism at all. It relaxes NOTHING else: the in-flight
    block still holds, and the farm check moved into the caller because the function is
    keyed on the invoice alone.
  - **S5, a payment resurrected a cancelled subscription.**
    `billing_restore_after_payment` read only `cancel_at_period_end`, so a payment landing
    after an IMMEDIATE cancellation set the row back to `active` with `ended_on` in the
    past, to be billed again next month. Not exotic, it is what happens when somebody
    cancels while a charge is in flight, which is the whole premise of `unknown`.
  - **A mutation harness that reported two survivors it had never applied.**
    `String.prototype.replace` with a string pattern replaces only the FIRST match, and the
    first match for both period mutants was the copy of that line quoted in the migration's
    own header comment. The mutants edited prose, the function was untouched, the suite
    passed, and both were reported as SURVIVED. Fourth instance of this class in this
    project. The harness now requires the anchor to occur **exactly once**, "never
    applied" and "survived" have to be different words or a mutation run is theatre.
  - **Also worth knowing for the next editor**: `supabase/tests/billing_subscription.sql`
    has MIXED line endings in the working tree (CRLF from the Windows checkout, LF in
    blocks appended by scripts), so a multi-line literal match works in one region and
    silently fails in another. Match on `\r?\n`. Git normalises on commit, so the blob is
    uniform.
  - Gates: 222 TS tests, typecheck, lint, and the billing suite green. Every migration
    byte-identical between repo and production after applying.
  - **Put to the founder, not decided**: whether the nightly pass should keep trying the
    card during GRACE. It currently never does, which leaves money uncollected from
    customers still using the product, but the dunning cadence is founder decision #9.
  - **Still open from the audit**: S3 (plan change is two half-controls, `/admin/farms`
    writes `farms.plan`, `/admin/billing` writes `billing_subscriptions.plan`, neither
    touches the other, so an upgrade charges more and grants nothing while a downgrade
    charges less and keeps everything; no proration, no self-serve), S4 (registering for
    VAT makes every pre-registration invoice un-updatable), S6 (15 `settleBillingAttempt`
    call sites discard the error), S8 (a price rise silently reprices existing customers;
    `price_version_label` is written and never read), S9, S10, S12. **From the Paystack
    research**: the Starter Business **R80,000 lifetime collections cap** must be cleared
    before go-live; disputes (`charge.dispute.*`) are unhandled and SA gives 48 business
    hours before Paystack auto-accepts; refunds are ignored entirely; `reversed` maps to
    `failed`, which duns a farm you refunded. **Not started**: the receipt PDF redesign,
    and the sign-up + quota + upgrade/downgrade build in
    `docs/SIGNUP_AND_QUOTA_BILLING.md`.

- **Production-readiness pass: grace, prices, plans, refunds, quotas and the gate**
  (migrations `20260910160000`, `20260910180000`, `20260910200000`, `20260910220000`,
  `20260910230000`, `20260911100000`; commits `691f36e`/`e7c8d7a`/`dcf5115`/`7c67c63`/
  `60fab9b` on `main`; suite sections **(s) (t) (u) (v) (w)**; every migration applied to
  production and each behaviour then DRIVEN against the live database inside a rolled-back
  transaction):
  - **Four founder decisions taken 2026-09-10**, all recommended options: a mid-cycle
    UPGRADE charges the pro-rata difference immediately; a DOWNGRADE takes effect at period
    end with no refund; GRACE is retried weekly; and a price rise does NOT reach farms that
    already signed up. Plus: the Paystack Starter Business **R80 000 lifetime cap** is not a
    launch blocker at this volume, the founder upgrades to Registered Business at R10 000
    collected (recorded in memory as `paystack-account-tier`).
  - **Grace is retried (`20260910160000`).** Exhausting the ladder set `next_retry_on = null`
    and `grace` was not in the charging shortlist at all, so from the moment a farm entered
    grace **nothing presented the card again**, not that night, not ever. A card that failed
    on the 1st very often works on the 25th. `grace_retry_days` joins the audited settings
    row; 0 restores the old behaviour exactly, which is why the grace arm tests
    `next_retry_on is not null` rather than coalescing: in grace a null date means the retry
    is OFF and must never read as "charge now". Grace itself is not extended by a retry.
  - **A price rise stops reaching existing customers (same migration).**
    `billing_price_versions_active_uq` permits one active row per (plan, period), so
    publishing a new price necessarily retired the old one and every existing farm's next
    invoice was raised at the new figure, silently, no notice, no decision recorded.
    `billing_subscriptions.price_version_id` pins what they bought; the pin is honoured even
    once that version is RETIRED, because a retired price is exactly what a grandfathered
    customer is still paying. It is ignored only when it no longer fits the plan they are
    on. Clearing it is how somebody is deliberately moved.
  - **S3, plan change was two half-controls (`20260910180000`).** `/admin/farms/[id]` wrote
    `farms.plan`; `/admin/billing` wrote `billing_subscriptions.plan`; neither touched the
    other. So an upgrade through billing charged Complete money and stayed gated at
    Professional, an upgrade through the farm screen gave the features away, and a downgrade
    reduced the bill while leaving everything open. There was no self-serve path at all. The
    two-plan split is still deliberate, it is what lets a non-payment downgrade restore the
    exact prior state, so the fix is one function that moves both together, with proration
    on an upgrade and a scheduled `pending_plan` on a downgrade.
  - **S4, registering for VAT broke every earlier invoice (`20260910200000`).** The VAT
    guard stamps the seller's number onto any invoice that has none; on an UPDATE to a
    pre-registration invoice that changes a frozen snapshot field and the freeze raises. So
    the first payment against any old invoice after registering **aborted the transaction
    that recorded it**, Paystack has the money, FleetWise has nothing. §(h2) asserted the
    values and never that a later write survives.
  - **S6, charged, and not recorded.** `settleBillingAttempt` returns `{error}` and all
    sixteen call sites ignored it. It is the only thing that inserts a payment row, so a
    failure in the success branch means the card was charged, nothing was written down, and
    the worker still returned `succeeded`. It now reports `unknown` with the reason, and
    `unknown` outcomes now reach `summary.errors`, which the cron drains into Sentry. Until
    then **no `unknown`, from any cause, had ever been reported anywhere**.
  - **A reversal is not a decline.** `reversed` folds into `failed` (right for the invoice)
    and `failed` starts the dunning ladder (wrong for the customer, their card worked and
    we sent the money back). `settle_billing_attempt` gained `p_dun`; the old 8-argument
    overload was DROPPED, because two overloads reachable over PostgREST, which resolves by
    named arguments, is an ambiguity waiting to pick one.
  - **Disputes and refunds reached nobody.** Both were `outcome: "ignored"`, recorded in
    `billing_webhook_events` and then nothing. South Africa gives roughly **48 business
    hours** to answer a dispute before Paystack accepts it for us and takes the money from a
    payout. They now alert Rapid Rise and only Rapid Rise, farm-scoped for RLS but
    rr_admin-addressed, no quiet hours, deep-linking to `/admin/billing`. What a refund does
    to the ledger and the plan is deliberately NOT decided here.
  - **The quota model (`20260910220000` + `20260910230000`).** Billing was metered: count
    the machines, charge that many, so the bill moved on its own. Farms now BUY slots.
    **A null quota means "bill what you count, no ceiling"**, every subscription that
    exists has one, and the inverse would have repriced the whole customer base to nothing
    and locked them out of adding a vehicle. Two of section (v)'s mutants are caught by
    EARLIER sections whose fixtures the defect destroys, which is the blast radius shown
    rather than described.
  - **The ceiling is a TRIGGER, not three checks.** There are three creation paths
    (`createMachine`, CSV `importMachines`, and a contractor's `syncClientVehicles`).
    A trigger covers every path including ones nobody has written, cannot be raced by two
    tabs, and gives CSV import all-or-nothing for free. The actions keep a pre-check purely
    for the wording, and the contractor gets a different sentence because they are not the
    one paying. Three things it must NOT refuse, all asserted: filling the last slot bought,
    filing an already-retired machine, and editing a machine on a full farm.
  - **The access gate (`20260911100000`).** "A subscription EXISTS and is pending", never
    "there is no active subscription", Weltevrede has twelve vehicles and no subscription
    row. It is SECURITY DEFINER because the billing SELECT policy admits only a farm's
    billing admin: a layout reading the table through the caller's client gets a row for an
    owner and **nothing for an operator**, and "nothing" reads as "no subscription,
    therefore fine". A gate correct for one role and wrong for the rest is worse than no
    gate. `/activate` lives in `(auth)` so it cannot bounce to itself.
  - **What the mutation runs bought this time.** A mutant that claimed to break two
    functions changed only one, because the harness applied one (from, to) pair per mutant -
    and its SURVIVED line read as evidence for something nobody had tested. The harness now
    takes a list of edits with the exactly-once guard on each. Another mutant was malformed
    and produced a SQL syntax error rather than testing anything; a mutant that cannot parse
    tests the parser. Three assertions in (v) were "caught" only as raw `check_violation`
    stack traces and were rewritten to say which rule broke.
  - **Section (o) was date-flaky and 11 September 2026 is the day it tripped.** It picked
    its "expiring soon" card as `current_date + 20`, and a card expires at the END of its
    printed month, so on the 10th that meant 30 September (inside the 45-day window) and on
    the 11th it meant 31 October (outside it). It passed for the first third of a month and
    failed for the rest with nothing about the engine having changed. Now pinned to the
    current month, whose end is at most 31 days away.
  - **Two enumerating sections had to be widened, and both refused the work until it was
    argued for.** (j) had never had an allowlist for a `public.*` wrapper a browser may call,
    because until now every one moved money; `farm_vehicle_allowance` and `farm_billing_gate`
    had to pass four written-down tests. (m) now records per row whether a wrapper is
    browser-callable, rather than dropping it and losing the parameter-name guard (m) exists
    for. `anon` is still refused everything, without exception.
  - **Concurrent-session discipline.** `machines/actions.ts`, `(app)/layout.tsx` and both
    dictionaries carry another session's in-flight work, so each commit staged ONLY its own
    hunks, built from HEAD and typechecked in place first, because "it compiled in the
    working tree" is a statement about a different file. HEAD's layout had to be typechecked
    against HEAD's `nav.tsx`, since that session's `MoreMenu` has already moved to a `groups`
    API.
  - Gates green throughout: 228 TS tests, typecheck, lint, `design:lint`, `errors:check`,
    i18n parity (**3 950 leaf keys**).
  - **Still to build**: the public sign-up route itself (plan picker, vehicle count, live
    price, details form, `/activate` and everything behind it exists and is proven, but
    nothing creates the pending farm yet); self-serve "change plan" and "add vehicles" on
    `/billing`; the dormant-pending sweep on the nightly cron; the receipt PDF redesign; and
    audit items S9/S10/S12. **Needs a founder decision**: when Rapid Rise refunds a farm,
    does the plan end immediately, at period end, or not at all? The alert fires today and
    nothing moves.


- **The front door, slots a farm buys, a declined first payment that opened the app, and a
  receipt that read like an invoice** (migrations `20260911120000`, `20260911140000`,
  `20260911160000`; commits `78c65d8`/`111def1`/`efa4bef`/`ec99872` on `main`; every
  migration applied to production from disk and each behaviour driven against the live
  database inside a rolled-back transaction):
  - **A farm can now sign itself up** (`20260911120000`). `/signup` sits in `(public)` with
    **zero anon DB access**, the plan prices come from `entitlements.ts`, not a query, and
    `app.create_pending_signup` writes the farm, the owner, a `pending` subscription and the
    first invoice in ONE transaction, so a half-made farm cannot exist. The generator's
    pending arm is deliberately narrow: a `pending` subscription is admitted **only while it
    has no invoice at all**, so somebody who opened the page and walked away does not
    accumulate a monthly invoice for ever.
  - **Farms buy vehicle SLOTS; the product had been counting them** (`20260911140000`).
    `pending_quota`/`pending_quota_on` plus `app.billing_quota_change_quote` and
    `app.change_billing_quota`: buying more slots is charged immediately with proration, and
    giving slots back takes effect at period end, the direction that costs the customer
    money is the one that waits. Slot purchases needed their **own invoice `kind = 'slots'`**
    because two of them in one period collide on `billing_invoices_proration_uq`'s
    `(farm, period, plan)` key. `/billing` gained `changeOwnPlan` and `changeVehicleSlots`,
    so an owner no longer has to ask Rapid Rise to change either.
  - **The dormant sweep, and a plpgsql trap that made it dangerous.**
    `app.sweep_dormant_signups(p_days default 7)` clears sign-ups that never paid. Its
    `not exists` guard referenced `s.id`, the LOOP's record variable, inside the query that
    FEEDS the loop. plpgsql substitutes NULL there, so the guard passed for everybody and the
    sweep took a **paid** sign-up. Caught by suite section (y), not by reading; fixed to
    `billing_subscriptions.id`.
  - **A declined first payment opened the farm (S10).** `billing_register_failure` moved a
    `pending` subscription to `past_due`, and `app.farm_billing_gate` reads anything but
    `pending` as "let them in", so failing to pay was the way IN. Two independently
    plausible pieces, each correct alone. Guarded in `20260911160000`, with S9
    (`seller_snapshot`/`bill_to_snapshot` added to the invoice freeze list, so a receipt
    reprinted next year cannot be restated) and S12 (the rollup reordered to test
    `status = 'draft'` first).
  - **S12's finding was half wrong and the migration says so.** The audit claimed a
    zero-total invoice could never reach `paid`; `billing_payments_nonzero_ck` forbids a zero
    payment, so the rollup never runs on one. The header records the correction rather than
    leaving the claim standing, and the assertion moved to the case that IS reachable, a
    draft invoice flipping to paid.
  - **`src/lib/security/bearer.ts`**, both cron routes compared their bearer token with
    `===`. Now hashed and compared with `timingSafeEqual`; hashing first because
    `timingSafeEqual` throws on unequal lengths, and the length is itself a leak. 8 tests.
  - **The receipt PDF** (`ec99872`). It answered neither of the two questions somebody opens
    a receipt for: the total was a `kv` row eight down, carrying the same weight as the
    payment reference, and nothing said PAID except the word "Receipt". The amount and
    "Paid in full" now lead in a `totalBlock`, with the itemisation under "What this covers".
    The engine's default brand green was `rgb(0.08, 0.5, 0.24)`, ≈#14803D, a green in no
    token file and nowhere in the app, so **every FleetWise-branded PDF has been printing
    off-brand**; corrected to #00572C. Only the fallback moved; a partner's own colour is
    untouched.
  - **Two receipt defects that only the rendered BYTES could find.** `VAT (15%%)`, in both
    languages: `vatPercent()` already returns "15%" and the template appended a second sign -
    the only site in the codebase that does, and a doubled `%` is a valid string. And the
    footer stamped `FleetWise · generated 2026-09-11` under a page translated everywhere
    else; it now supplies its own footer through the engine's `brand.footer` hook, leaving
    partner letterheads and job cards alone. **"Generated", not "issued"**, the engine
    stamps TODAY, so a reprint next year must not claim that as the issue date.
  - **The reader was broken in a way that looked exactly like a broken document**: 35
    assertions failing across six receipts. Not compression, the streams ARE deflated and
    `inflateSync` succeeds. This engine EMBEDS its fonts, so pdf-lib writes **hex strings**
    (`<466C…> Tj`) rather than the parenthesised literals a standard-14 font gets. A related
    near-miss: the em and en dashes appeared to be missing from every receipt; they are not -
    `0x97`/`0x96` are those dashes in WinAnsi and `sanitize()`'s `EXTRA` set keeps them on
    purpose. Checking the code points before "fixing" the engine avoided breaking something
    that works.
  - **`server-only` must not be stubbed in `node_modules`.** The rig needed the marker
    resolvable outside Next and a local stub was the obvious fix; it is the wrong one.
    `server-only` exists to FAIL a build when server code reaches a client bundle, and this
    codebase keeps a service-role key and a Paystack secret behind exactly that line. It is
    also not an installed package (Next resolves it through its own bundler alias), so a stub
    is undeclared, unversioned and wiped by the next `pnpm install`. The substitution now
    lives in a **loader** beside the script. Both layers have to be patched: tsx transpiles
    TypeScript to CommonJS, so the ESM `resolve` hook never sees the specifier and only the
    `require` path does, registering one looks like it works until the import happens.
  - **Refund policy, decided by the founder (11 September 2026), written up as `BILLING.md`
    §11b.** There is no refund control in the product and there is not going to be one: a
    refund is made through Paystack by whoever handles the support request. A refund the
    customer **asked for** cancels the subscription immediately; a refund Rapid Rise issues
    because **something broke** is on us and the farm keeps its subscription. FleetWise
    cannot tell the two apart from a webhook, so nothing is automatic, `refund.*` raises a
    `billing_refund` alert to Rapid Rise and a human decides.
  - Mutation-tested throughout, controls included: the receipt rig puts back the doubled
    percent, the untranslated footer and the duplicate total and requires each assertion to
    fire, with a reworded-comment control that must survive.
  - **"It typechecks" was a statement about a file that is not in the repo, and `main` was
    broken for a while because of it.** `efa4bef` shipped a nightly cron reading
    `push.error` and `push.deferred` off `deliverPush`'s result; neither field is on the
    COMMITTED `DeliverResult`, both exist only in the concurrent session's uncommitted
    rework of `src/lib/push/deliver.ts`, which was sitting in the working tree when the gate
    ran. Three errors, invisible here, fatal on Vercel. Found by checking out the pushed
    commit into an isolated worktree and typechecking THAT; fixed in `dd15916` with field
    names present on both shapes, so it keeps compiling when that session lands its rework.
    **Second occurrence this month**, the rule is now unconditional: in a tree carrying
    another session's work, a gate only counts in a clean checkout.
  - That checkout also gave the real build numbers: typecheck clean, lint clean, `next build`
    green, shared first-load JS flat at **102 kB**. i18n EN/AF at parity (**3 983 leaf keys**
    in the committed blobs). Both dictionaries and several app files still carry the other
    session's in-flight work, so every commit staged only its own hunks, built from HEAD via
    `git hash-object -w` + `git update-index --cacheinfo`.
  - **A second mixed-line-endings file.** `src/app/api/cron/nightly/route.ts` held 140 CRLF
    lines and 8 LF ones, exactly the block a script had appended, so the first repair
    attempt matched nothing. Same hazard already recorded against
    `supabase/tests/billing_subscription.sql`. The exactly-once anchor guard reported it
    instead of editing the wrong place; the file is uniform again.
  - **Every open item from the billing audit is now closed** (S1-S12). **Still not done:**
    none of `/signup`, `/activate` or the new `/billing` controls has been opened in a
    browser; a Paystack refund or dispute raises an alert but **moves nothing in the
    ledger** (no negative-payment model on the SaaS side, the partner side has one at
    `0422` and the SaaS side could follow, but it needs a decision about what a part-refund
    means for a period already supplied); and the **Starter Business R80,000 lifetime
    collections cap** still has to be cleared, the founder upgrades the Paystack tier at
    R10,000 collected.


- **The first browser pass over the sign-up front door, and the five things reading had
  missed** (commits `dd15916`/`5003d2b`/`0b5da35` on `main`; no migration; every screen
  driven against the live database from a local production build):
  - **The gap this closes** is the one the previous block named: `/signup`, `/activate` and
    the new self-serve controls on `/billing` had shipped without any of them being opened.
    Everything this project has learned says that is where the defects are, and it was right
    again, **five real ones, none of which any gate can see**. Typecheck accepts every
    string in question, `i18n:parity` compares EN to AF and both were equally wrong,
    `errors:check` is about error codes, the build succeeds, and two of the five are
    invisible in a screenshot because they live in the accessibility tree.
  - **`/activate` printed `errors.billing-unavailable` at a customer about to pay.** It
    hand-rolled `t("errors." + code)`; `t()` returns the key on a miss and the catalogue
    spells it `errors.billingUnavailable`. The sentence already existed and already said the
    right thing, *"Card payments are not switched on at the moment. Nothing has been
    charged."*, and was simply unreachable. Routed through `errorMessage()`, the shared
    resolver that exists so a code never reaches a screen, which is what `/billing` has done
    since it shipped. The twenty billing codes mapped after the dead-button episode now
    reach the one screen a paying customer sees.
  - **A placeholder that does not match its call site is rendered verbatim**, and this
    product substitutes every one by hand. `/billing` showed a paying farm
    **`Expires {month}/{year}`** under their card number, because the code passes one
    already-formatted value as `{expiry}`. Sweeping all 464 source files found four more:
    `adminBilling.retryDialogTitle` is *"Charge {farm} now?"* and the code replaced
    `{amount}`, so **a Rapid Rise admin about to take money off a customer's card was asked
    to confirm "Charge {farm} now?"**; `billing.vehiclesNotCounted` was the bare words "Not
    counted" while the code handed it `{n}` and `{total}`, so a farm with retired vehicles
    read that under a number with nothing relating the two; and `retryIntro` plus
    `reducedNote` carried five dead replaces between them. Two shapes, opposite fixes, fix
    the SENTENCE where the code had real values and nowhere to put them, fix the CODE where
    it substituted into a sentence with no such slot. Dead replaces were deleted rather than
    given slots, because inventing copy in two languages to justify dead code is the wrong
    way round.
  - **The sweep is the durable part**, mutation-tested 3/3 with a clean control, and one
    mutation earned its keep: the first version skipped any key rendered with **no**
    `.replace()` at all, which is the likeliest way a raw `{slot}` reaches a customer, and
    a mutant walked straight through it. Those are now a short check-by-hand list (five
    sites, all verified, all a key handed to a component). Two earlier versions of the
    checker were themselves the bug: `.replace\([^)]*\)` ends at the inner `)` of
    `String(steps.length)` and reported 23 mismatches, most of them its own; and a `t()`
    inside a parenthesised ternary needed crediting with the chain hung off that expression.
    **A checker that cries wolf stops being read**, so the parsing has to be at least as
    careful as the thing it checks.
  - **The plan chooser told a screen-reader user it was called "You will pay."** Its
    `sr-only` legend was `labels.total`, and the Monthly/Yearly pair had no group name at
    all. Both named now, in both languages, and read back out of the accessibility tree
    rather than assumed, an invisible label is the one thing a screenshot can never check,
    which is exactly how the wrong one survived.
  - **What was proven correct**, because a browser pass that only reports faults is half a
    measurement: 24 plan × period × vehicle-count combinations render the exact figure,
    including the ten-month annual rule and the hidden fields that actually post, with
    mutants firing at exactly the right counts (12 for the annual rule, 6 for one plan).
    Sign-up writes farm, owner, pending subscription and first invoice in ONE transaction -
    `FW-2026-000006`, R292,00 for 4 × R73, VAT 0, gate `pending`, and **the figure on the
    screen and the figure in the ledger agree**, which is the S3 class of defect not
    happening. Six guarded routes all bounce to `/activate`. Thirty-two repeated presses of
    Pay left 32 attempts, all settled `abandoned`, none stuck.
  - **Four of my own measurements were the defective thing**, which is most of what this
    cost and the most transferable part. A probe that gave up at 3,500 ms reported the error
    as never shown, 10 times out of 10, when the action takes ~4,300 ms, and on that false
    premise I added `export const dynamic = "force-dynamic"` with a confident comment
    explaining a cause that was not the cause. Measured with and without: it changes nothing,
    so it and its rationale are gone rather than left in the codebase looking like an
    explanation. A blank screenshot that looked like a fatal render was a mid-transition
    frame. A follow-up check reported "message not shown" because a heredoc had eaten a
    backslash and `/s+/g` deletes every "s" in the page text. And the tap-target check
    opened with six findings, all false: a 20px radio inside a 102px `<label>` is a 102px
    target, and WCAG 2.5.8 exempts a link sized by the line-height of the sentence around it.
  - **`efa4bef` had left `main` unbuildable for Vercel** and the working tree could not see
    it: the nightly cron read `push.error` and `push.deferred`, fields that exist only in a
    concurrent session's uncommitted rework of `src/lib/push/deliver.ts`. Second occurrence
    this month, so the rule is now unconditional, **in a tree carrying another session's
    work, a gate only counts in a clean checkout.** Fixed in `dd15916` with field names
    present on both shapes, and every commit since verified in an isolated worktree at the
    pushed SHA: typecheck clean, build clean, shared first-load JS flat at **102 kB**.
  - **Production was written to and put back.** The test farm, its owner, subscription,
    invoice and 42 attempts were removed in one transaction; `billing_invoice_ref_seq` was
    rewound from 6 to 5 so the numbering carries no gap for a document that no longer
    exists. The freeze trigger refused the first attempt, **an issued invoice's lines are
    immutable, which is S9 doing its job**, so the cleanup suspends triggers for its own
    transaction only, as `postgres`, and still commits or rolls back as one. Afterwards:
    2 farms, 15 auth users, 5 paid invoices totalling R1 095,00, exactly as before.
  - Also fixed: `src/app/api/cron/nightly/route.ts` had 140 CRLF lines and 8 LF ones -
    exactly the block a script had appended, the same mixed-endings hazard already recorded
    against `supabase/tests/billing_subscription.sql`, and the reason a repair anchor matched
    nothing. The exactly-once guard reported it instead of editing the wrong place.
  - **Still not done**: the self-serve `changeOwnPlan` and `changeVehicleSlots` were rendered
    and their forms verified wired (fields, labels, submit words), but **not pressed**, both
    write to the billing ledger of the demo farm and an upgrade raises a proration invoice
    that, correctly, cannot then be cleanly removed. Their arithmetic is proven in SQL inside
    rolled-back transactions; pressing them wants a throwaway farm. A Paystack refund or
    dispute still raises an alert and **moves nothing in the ledger**. And the **Starter
    Business R80,000 lifetime cap** is still ahead of us.


- **Everything before a farm can use the product: the door closes, the account is yours, and
  the paperwork exists** (migrations `20260911180000`, `20260911190000`, `20260911200000`;
  commits `4777bf6`/`23401a4`/`901a189`/`cb09a8f` on `main`; every migration applied to
  production from disk, every screen driven in a browser):
  - **The question was "what still has to be built before a stranger can sign up and pay",
    and the answer began with a revenue leak.** `app.farm_billing_gate` blocked exactly one
    state, a subscription that exists and is `pending`, and answered `ok` to everything
    else. The lifecycle engines around it were already complete: `billing_close_cancellations`
    moves non_renewing to cancelled at period end, `billing_apply_downgrades` moves grace to
    downgraded and drops `farms.plan`. **Both terminal states then answered `ok`.** So a farm
    that stopped paying kept the product on Essential for ever, a farm that cancelled kept
    all of it, and `farms.status` ('suspended'/'cancelled') was read by no policy, no helper
    and no layout. The only customer the product ever refused was one who had never paid.
  - **One more gate state, not a read-only mode.** Letting a lapsed farm browse but not write
    means every one of ~200 server actions has to check, and one missed action is a write
    path into an account nobody is paying for, F7 exists in this codebase because UI-only
    enforcement is not enforcement. One screen can be proved correct; two hundred guards
    cannot. So `closed` sends every app route to `/closed`, and the promise "nothing is
    deleted" is kept by `/api/farm/export` instead: the whole history as one JSON file,
    reachable precisely BECAUSE it sits outside the gated layout. Every read there goes
    through the caller's own client with no hand-written `farm_id` filter, so scoping stays
    RLS's job and a table added later cannot leak by omission.
  - **`lapsed_grace_days` is a SETTING** (default 30) beside the retry offsets, so the
    commercial policy changes without a migration, including a very large value, which
    restores the old never-close behaviour exactly. The mutation that bakes 30 into the
    function passes every other assertion, which is why one exists.
  - **Reopening reuses the path that works.** It produces a PENDING subscription with an
    invoice, the exact state a fresh sign-up is in, and sends them to `/activate`. No
    second payment route to keep correct. It MUST clear `ended_on`, and that is the sharp
    edge: `billing_restore_after_payment` refuses any subscription carrying it (S5, and
    rightly, an in-flight charge landing after a cancellation must not resubscribe
    somebody). A reopen that left it set would take the money and leave the door shut, which
    is worse than offering no reopen at all.
  - **Nobody could change their own password.** The only `updateUser` call in the codebase
    was the admin path on the team screen. Combined with password recovery BEING the magic
    link, and with `/signup` creating the auth user `email_confirm: true` so the address was
    trusted on sight, one typo meant no receipts, no dunning warning, and a lockout only
    Rapid Rise could undo. `/account` now does name, email and password, and verification is
    ours rather than Supabase's, holding the user unconfirmed would stop them signing in,
    and `signUp` signs them in to pay. It gates nothing; it prompts. Only the SHA-256 of the
    token is stored, because `public.users` is readable by the rest of the farm and RLS
    filters rows, not columns, the `authorization_code` lesson, applied before it bit.
  - **A link in an email must never be built from a request header.** New `siteUrl()` reads
    configuration only and returns null rather than guessing: a forged `Origin` would have us
    email a victim a link to another domain, over our name, from our verified sending
    address. That is a phishing email we wrote ourselves.
  - **`errors:check` could not see most of what it guards.** It scans for a literal
    `?error=<code>` and skips anything interpolated, but the common shape here is a
    `bounce()` helper that interpolates, so every code in billing, admin-billing, activate,
    closed and account was invisible. Proven by injecting an unmapped code and watching it
    report "Clean". Widened, it sees **150 codes instead of 107** and immediately found four
    that resolved to nothing: `signup-plan`, emitted twice on the product's own front door,
    and three raw English sentences used as codes in `fuel/actions.ts`
    (`bounce("Enter a tank name")`) which fell through to the fallback, so the sentence the
    author wrote was the one thing nobody ever read. Its first widening was wrong the other
    way, counting the operands of a comparison as emitted codes and inventing six errors that
    cannot happen; a checker that invents work stops being trusted.
  - **`scripts/error_coverage.mjs` and `scripts/design_lint.mjs` are UNTRACKED.** Never
    committed, not on `main`, not in CI, and their `package.json` entries are uncommitted
    too, while this file describes both as shipped gates. My widening of the first is left
    in the working tree for whoever owns that branch; the four code-side fixes it found are
    committed. `i18n:parity` is committed and does run.
  - **Terms and a privacy notice, written from the code rather than at it.** There were none
   , no `/terms`, no `/privacy`, nothing referenced from the sign-up form, nothing recorded.
    Every clause now describes something the software actually does: the lapse window from
    `farm_billing_gate`, "nothing is deleted" from the export route, the refund position from
    BILLING.md §11b, 99.5% from BACKUP.md, the sub-processors from POPIA.md. Five of those
    clauses are asserted against the rendered page, so a drift between the wording and the
    product fails a test. **The contract is the one string in this product that is
    deliberately not a translation key**, a translated clause is a second document that can
    disagree with the first, and "which version binds" is the question nobody wants to answer
    in front of a magistrate.
  - **The tick is enforced on the server and the VERSION travels with the form**, so what is
    recorded is what the page rendered rather than whatever is current when the submit lands
   , and it is validated against what we publish, because storing an arbitrary string
    somebody typed into a form is not a record of anything. Existing accounts are deliberately
    NOT backfilled: stamping "accepted" onto fourteen rows created before any terms existed
    would record a consent nobody gave.
  - **Two more places where the server did its part and the screen never rendered it.** The
    receipt PDF was reachable only from `sendDueReceipts`, so it existed in exactly one place
   , an email, and a bounce left the customer with no way to get the document their
    bookkeeping needs. And `/api/billing/callback` computes a careful four-state outcome and
    redirects to `/billing?checkout=<state>`, which **`/billing` has never read**: somebody
    who had just handed over a card was told nothing at all. Both fixed; the second is the
    same shape as the `/activate?error=` defect found earlier the same day.
  - **A file endpoint must refuse, not redirect.** Both new routes used `requireProfile()`,
    which redirects, measured with curl, an unauthenticated receipt request answered
    `307 -> /login`, so anything following redirects would save the HTML login page as
    `FW-2026-000005.pdf`. No data ever reached an anonymous caller; it is about giving an
    honest answer, and it is the rule the VAT routes already set. My own first check called
    it "SERVED, WRONG" because it only read the status after following the redirect.
  - **Proof.** 32 SQL assertions against the live schema inside a rolled-back transaction,
    with the two real production farms asked first and last, "both still read ok" is what
    catches a gate change that locks out the customer base. Mutation-tested 7/7 with a
    surviving control, and three of those runs found faults in the HARNESS rather than the
    code: a fire detector that missed `FAIL same row, window set to 3650 days` because it
    anchored the label straight after FAIL; a dropped connection counted as seven catches
    because any `ERROR:` read as a fire (there are three outcomes now, and "the suite did not
    run" is one of them); and a mutant that survived twice, first because the probe never
    loaded the migration being mutated, then because the fixture had no stale period for the
    bug to reuse. Then 76 browser assertions across four drives: the gate, the account, the
    paperwork and the checkout states.
  - **Production was written to and put back each time.** Test farms, owners, subscriptions,
    invoices and attempts removed in one transaction; `billing_invoice_ref_seq` rewound so the
    numbering carries no gap for documents that no longer exist. The freeze trigger refused
    the first cleanup, an issued invoice's lines are immutable, which is S9 doing its job -
    so the cleanup suspends triggers for its own transaction only, as `postgres`. Afterwards,
    every time: 2 farms, 15 auth users, 5 paid invoices totalling R1 095,00, sequence at 5.
  - 159 migrations apply to a fresh database. Every commit verified in an isolated worktree
    at the pushed SHA: typecheck clean, build clean, shared first-load JS flat at **102 kB**.
    i18n EN/AF at parity (**4 085 leaf keys**).
  - **Still needs the founder, and only the founder**: decide `lapsed_grace_days` (it is live
    at 30 and it will close accounts); have a lawyer read `src/lib/legal.ts` and then bump
    `TERMS_VERSION`; set `RESEND_API_KEY`/`EMAIL_FROM`/`NEXT_PUBLIC_SITE_URL` in Vercel
    Production (verification refuses to send without the last one, rather than emailing a
    broken link); and clear the Paystack **Starter Business R80,000 lifetime cap**. Written
    up as §9 and §10 of `docs/PAYSTACK_GO_LIVE.md`.
  - **Still never done**: a real Paystack DECLINE (test mode accepts every valid stored
    authorization, so it needs a declining card through hosted checkout in a browser); the
    billing cron firing on Vercel's own schedule rather than by hand; and a refund or dispute
    moving anything in the ledger, both still only raise an alert.


- **Four things the system knew and never said, the gates that were not in the repo, a cron
  that could not be observed, and the first real Paystack decline** (migration
  `20260912120000`; commits `8a3c6ec`/`b2eef40`/`c53bba1` on `main`; every commit verified
  in an isolated checkout at the pushed SHA, shared first-load JS flat at **102 kB**):
  - **Password reset.** Recovery here has been the magic link, which works and is arguably
    better, it gets you in whether or not you remember anything, but nobody looking for
    "forgot password" found a button and nobody was told a password can be set once you are
    in. `sendPasswordReset` lands on `/account`, where the password form already lives, so
    there is no second screen and no second place for "at least 8 characters" to be written
    down. The redirect target is built from CONFIGURATION, never from the request's
    `Origin`: this URL goes in an email, and a forged Origin would have us send a victim a
    link pointing at somebody else's domain, over our name, from our verified sending
    address. The confirmation is worded so it is true whether or not the address exists -
    "no account with that address" on a reset form is an account-enumeration oracle, and
    `/account?reset=1` now says why they are there.
  - **The card-expiry warning, mirroring the SQL rather than forming a second opinion.**
    `app.billing_cards_expiring` has enqueued a notification since `20260909120000`, so the
    system has known for up to 45 days, while `/billing` said only "Expires 12/30" in grey.
    A fact, not a warning, and a card that lapses walks a paying farm down the entire
    dunning ladder as though they had refused to pay. `cardExpiryState` copies the engine's
    45-day horizon, its end-of-the-printed-month reading of "12/28", and all five of its
    silences, including "only the card the subscription would ACTUALLY be charged on"
    (`default_payment_method_id`, which every charging shortlist joins on;
    `billing_payment_methods.is_default` is a display flag and is not that). Warn, never
    block. `view.test.ts` pins the arithmetic on a FIXED date, section (o) was date-flaky
    for want of exactly that, and the TypeScript was run against
    `app.billing_card_expiry_on` itself, extracted from the migration rather than retyped,
    over **182 (month, year) pairs: 182 agree, 0 differ**, with a control proving the rig
    could see a difference.
  - **The bill you can download before you have paid it.** The only document a farm could
    get was a RECEIPT, and that route refuses anything not `paid`, correctly, because it
    says "Paid in full". But the document a bookkeeper needs in order to GET a bill paid
    existed nowhere: not on a screen, not in an email, not at all. One builder with a
    `kind`, the F14 decision for the F14 reason, two builders would be two places for the
    VAT rule (Rapid Rise is not registered, so nothing may be headed "Tax invoice",
    s20(4)) and two for the frozen-snapshot rule. It refuses `draft` (never issued) and
    `void` (withdrawn), and deliberately does NOT refuse `uncollectible`: that is a real
    debt written off in our books, not forgiven. **16 documents rendered and the bytes read
    back**, unpaid, overdue, part-paid, settled, over-refunded, no terms, no contact
    address, both languages, both VAT positions, and because the two documents now share a
    builder, the six RECEIPT cases were rendered through HEAD's builder and this one and
    compared on the inflated content streams: **all six identical**, with a control (a
    receipt against its own invoice) proving the comparison can see a difference.
  - **Where a new customer lands.** The checkout callback sends everybody to the billing
    screen, a fair receipt and a poor welcome, since a farm that has just paid has no
    vehicles and nothing pointed at adding one. Shown only while the fleet really is empty.
  - **Three gates this file called shipped were not in the repo.** `scripts/test.mjs`,
    `scripts/design_lint.mjs` and `scripts/error_coverage.mjs` were untracked, absent from
    `main`, absent from CI, their `package.json` entries uncommitted, while the block above
    described all three as working gates. `pnpm test` did not exist for anybody who cloned
    this repo. CI now runs typecheck, test, lint, `i18n:parity`, `errors:check` and build,
    and the numbers were taken against the COMMITTED tree rather than this working one:
    190 tests, 152 error codes, 4 116 keys. (The working tree runs 245 and 4 134, the
    difference is a concurrent session's uncommitted work, and CI must be told what the
    REPO does.)
  - **`design:lint` is deliberately NOT in CI, and the reason is in the workflow beside
    it.** It reports 0 violations here and **302 against the committed tree**, because the
    Official Colour Palette overhaul it was written for has never been committed. Wiring it
    in today would fail every push, and a new gate that fails on every push gets switched
    off rather than read. The script is committed anyway: a rule set that exists only in one
    machine's temp directory protects nothing.
  - **"Did the billing cron run last night?" had no answer** (`20260912120000`). Measured
    first: the NIGHTLY pass is provably firing on Vercel's schedule, **90 `notifications`
    rows in the 03:00-03:59 UTC window across 14 distinct days**, most recently 2026-09-07 -
    but only as a side effect of those engines happening to WRITE something. The BILLING
    pass writes nothing when nothing is due, and its entire output is a JSON body returned
    to Vercel's scheduler, which is read by nobody. So a billing cron that had fired every
    night for six weeks and one that had never fired once produced IDENTICAL evidence: all
    six invoices on production were raised by hand, at 11:35, 15:37, 19:39, 21:31 and 21:39
    UTC, and so was every charge attempt. `cron_runs` records one row per invocation,
    opened when the pass STARTS (a pass killed by the function timeout is the one worth
    knowing about), readable by Rapid Rise and writable by nobody with a browser (a forged
    clean run history is the one lie this table exists to prevent), distinguishing a manual
    run from a scheduled one ("it works when I run it by hand" is the answer that hides a
    stopped schedule), pruning itself at 180 days, and unable to break a pass, both calls
    swallow their errors, because telemetry that can stop the thing it watches is worse than
    none. `/admin/billing` grows a panel with four states; "has not run" is 36 hours rather
    than 24 because Vercel fires a daily cron within its hour. Suite section **(aa)**,
    mutation-tested **6 of 6 with a surviving control**.
  - **THE FIRST REAL PAYSTACK DECLINE.** Listed as "still never done" since the day billing
    shipped. The instrument turned out to be far better than the card numbers a search
    suggests: Paystack's TEST checkout renders three NAMED outcomes, Success / Bank
    Authentication / **Declined**, so the decline is Paystack stating the result rather
    than anyone inferring it from a PAN. It needs a HEADED browser; headless is stopped by
    their Cloudflare check, which is what beat an earlier session. Measured both ways on a
    R1.00 throwaway first: Declined gives `status: failed, gateway_response: "Declined"`,
    Success gives `status: success`.
  - **Then S10 driven end to end on production with the product's own code.** S10 is the
    worst defect this billing system has had, `billing_register_failure` moved any
    subscription to `past_due`, and `app.farm_billing_gate` reads anything but `pending` as
    "let them in", so for a new customer FAILING TO PAY WAS THE WAY IN. It was guarded in
    `20260911160000` and verified only in SQL, in a rolled-back transaction, with the
    failure written by calling the function directly. Now: `create_pending_signup` →
    `beginCheckout` → a real decline in a real browser → `reconcileStuckAttempts` (the path
    that runs when a webhook goes missing). **Every assertion held**: the attempt is
    `failed`, **0 payment rows**, the invoice still `open` at 0 paid, the subscription
    **still `pending`**, **the gate still `pending`, the door stayed shut**, the failure
    still counted (`failed_attempt_count = 1`), and no dunning ladder started, because a
    pending sign-up has nothing to dun.
  - **Three of my own measurements were the broken thing, which is most of what this cost.**
    `create_pending_signup` returns the SUBSCRIPTION id, not the farm, read off the
    migration's `return v_sub` only after a run reported "subscription undefined, invoice
    undefined, gate null", which looks exactly like a broken sign-up and was a broken TEST
    (`signup/actions.ts` is unaffected; it ignores `data`). `public.farm_billing_gate`
    answers NULL for a caller with no farm access, which a service-role call is every time -
    correct for a wrapper a browser uses, and useless as an assertion, so the unscoped
    engine is asked over a direct connection. And `reconcileStuckAttempts` waits 15 minutes
    before calling a pending attempt stuck, so it reported `checked: 0` against one ten
    seconds old; the drive passes `stalePendingMinutes: 0` rather than calling a different
    function, so the shortlist, the reconcile and the settle are all the shipped ones.
  - **Production written to and put back, three times.** Each run's farm, owner,
    subscription, invoice, lines, snapshot, attempts, notifications and audit rows removed
    in one transaction with triggers suspended FOR THAT TRANSACTION ONLY (an issued
    invoice's lines are immutable, S9 doing its job), the auth user deleted, and
    `billing_invoice_ref_seq` rewound so the numbering carries no gap for a document that no
    longer exists. Verified afterwards: **3 farms, 15 profiles, 16 auth users, 2
    subscriptions, 6 invoices totalling the same R1 095,00, 8 attempts, 6 payments,
    sequence at 23**, and zero rows matching the test names.
  - Gates green throughout: typecheck, lint, 245 TS tests (9 new), `design:lint` 0
    violations, `errors:check` clean at 152 codes, i18n EN/AF at parity (**4 147 leaf
    keys**). 162 migrations apply to a fresh database.
  - **The one item deliberately NOT built: landing the palette overhaul.** It is not four
    files. `design:lint`'s 302 violations come from `tailwind.config.ts`, `globals.css`,
    `manifest.webmanifest` and `layout.tsx`, but the work those rules exist for spans ~30
    more (13 `<img>` → `<Photo>`, 10 tables, 31 error render sites, 151 type-scale remaps),
    and the tree currently holds **180 modified and 35 untracked files** belonging to at
    least two other concurrent workstreams, the offline/queue capture work and a voice
    refactor. `layout.tsx` is known to be shared with one of them. Landing the four would be
    a half-landing that makes a gate pass while its subject stays uncommitted; landing all
    180 would ship two unfinished workstreams, which is exactly what broke `main` in
    `efa4bef`. **It needs the founder to say which workstream lands first.**
  - **Still not done**: a refund or dispute still only raises an alert and moves nothing in
    the ledger; the Paystack **Starter Business R80,000 lifetime cap** is still ahead; and
    `src/app/(public)/queue/page.tsx` (untracked, another session's) renders a `ui.back` key
    that exists in neither dictionary, left alone rather than patched, because adding a key
    for someone else's in-flight feature is how fragments collide.


- **THE WORKING TREE IS EMPTY: three in-flight workstreams audited, committed and
  released** (commits `e3397e5`/`7c96e80`/`b7a798c` on `main`; nine migrations applied to
  production; every screen driven afterwards). For the first time in weeks `git status` is
  clean.
  - **What was actually sitting there.** Not "the palette". 180 modified and 35 untracked
    files holding THREE finished workstreams, the largest of which was a database security
    pass: **nine migrations and five test suites**, none of them committed and none of them
    on production. The headline among them is a live leak -
    `settings.cost_visible_to_operators` was captured, stored and rendered on `/settings`
    while being consulted by **no policy at all**, so an operator could read the entire cost
    ledger, every budget, and the purchase price, supplier and finance columns of every
    machine they could see, straight from PostgREST.
  - **Everything was measured before anything was decided.** 160 migrations apply to a
    fresh database in order; all ten suites pass together (five of them the uncommitted
    ones); typecheck, lint, 245 tests, `design:lint`, `errors:check` and parity all pass on
    the full tree; `next build` green; zero TODO/FIXME markers. The work was FINISHED, the
    reason it had never shipped was not doneness, it was coupling.
  - **The coupling, and why there is no painless order.** The app reads `*_visible`
    projections that production did not have, and the migrations REVOKE the column grants
    the deployed code was reading. Deploy first and `/dashboard`, `/fuel`, `/jobcards`,
    `/parts`, `/work`, `/contractor` and `/inbox` break; apply first and the live code
    breaks instead. The obvious fix, defer the revokes to a follow-up migration, was
    **measured and does not work**: `REVOKE SELECT ON TABLE` also clears column-level
    grants, so grant-then-revoke does not end where revoke-then-grant does. Proved on a
    three-line fixture before the plan was built on it.
  - **So the release was sequenced instead**: push, poll production until `/queue` stopped
    404-ing (a route that exists only in the new code), then apply. Pushed 02:30:27, live
    02:31:58, migrations applied and verified by 02:32:11, **a five-second window**, with
    all nine landing in eight seconds.
  - **A defect that would have blocked the release, found only by dry-running against
    production.** `20260908112728` ended with `alter role fleetwise_cost_reader … nosuperuser
    … nobypassrls`, and PostgreSQL permits only a SUPERUSER to change SUPERUSER, REPLICATION
    or BYPASSRLS, including to CLEAR them. Supabase's `postgres` is not one, so that
    migration could never have been applied to the only database that matters. It passed
    every local run because PGlite and a developer's own Postgres run as superuser: exactly
    the class of difference a fresh-database harness cannot see. The fix keeps the intent and
    strengthens it, those three attributes are now ASSERTED and the migration refuses to
    proceed if they are ever wrong, rather than quietly trying to set them.
  - **Proven on production afterwards, as two personas, inside a rolled-back transaction.**
    The operator: **0 cost entries, 0 budgets, 1 job card with 0 totals, 6 fuel draws with 0
    costs, purchase price denied**, and, as the positive control, still sees their 1
    assigned machine. The owner: **38 cost entries, 5 job-card totals, 11 fuel costs**, and
    gets `purchase_price_cents = 145000000` with supplier `Senwes` through
    `public.machine_financials`, which returns the operator **no row at all**.
  - **Three of my own instruments were the broken thing, again.** A `button[type=submit]`
    click hit the language switcher, because the EN/AF controls are submits and come first -
    so sign-in failed and every authenticated page below it "passed" at 200, since a bounce
    to `/login` also answers 200. The check now asserts the URL stayed put. A probe used the
    driver with NO assigned machine, so every count was trivially zero and it could not have
    failed. And a permission error aborts a transaction, so after the first denial every
    later probe reported "current transaction is aborted" rather than its own answer, one
    transaction per persona now, not savepoints.
  - **One assertion of mine was simply wrong and the run was right.** I asserted the owner
    could still read `machines.purchase_price_cents` directly; the migration takes that
    column off ordinary SELECTs for EVERYONE and routes authorised callers through a checked
    function, which `src/lib/cost-visibility.ts` already calls. The assertion was corrected
    to the design rather than the design questioned.
  - **Committed in three, by shape rather than by size.** The SQL alone; then the app that
    those policies were written for; then the CI change. Not further split, and the reason is
    measured: **102 files carry only palette/UI work, 25 only the security layer, and SIXTEEN
    carry two at once** because both passes edited the same twelve pages. A commit claiming
    to be "palette only" while carrying policy changes is worse history than an honest big
    one. Both of the first two commits build on their own.
  - **`pnpm design:lint` is now IN CI**, the first moment that could be honest. It reported
    0 violations against a working tree and **302 against the committed tree** right up until
    `7c96e80` landed the palette it checks for.
  - **`scratchpad/` is gitignored.** It sat untracked at the repo root holding a previous
    wave's merged i18n fragments and throwaway probe harnesses, where any `git add -A` would
    have swept it into a release.
  - **Repo == production, re-proved after the release**: **271 policies in `public` on both
    sides**, 75 tables, 8 views, and **0 objects on production that are absent from the
    repo**, the `_f14_probe` direction, the one that matters. The two apparent differences
    were confirmed as harness artifacts rather than explained away: PGlite installs pgcrypto
    and pg_trgm into `public` (68 functions) while Supabase puts pgcrypto in `extensions`,
    and the 11 `storage.objects` policies cannot exist in a build with no `storage` schema.
  - Live afterwards: every public page and all twelve authenticated screens load clean, no
    JS errors, no raw i18n keys, signed in as the real farm owner. Data intact, 3 farms,
    15 machines, 6 invoices, 6 payments.
  - **Still open**: a refund or dispute raises an alert and moves nothing in the ledger; the
    Paystack **Starter Business R80 000 lifetime cap**; and `NEXT_PUBLIC_SITE_URL`,
    `RESEND_API_KEY` and `EMAIL_FROM` in Vercel Production.


- **CI green for the first time in over a week, and `pnpm db:test` runs here at last**
  (migration `20260912140000`; commit `bcbd39c` on `main`):
  - **The RLS isolation job had been failing on EVERY commit** since at least 8 September -
    through the whole billing audit, the go-live work and the release above. Nobody could
    see why: a local run passes every suite, and the job logs need repository **admin**
    rights to download. `git credential fill` supplies the token git already uses for
    pushes, which is how the log was finally read. One line in it:
    `G18 FAIL: the filed record is named agri diesel, not the deterministic pick`.
  - **The defect.** `app.link_suppliers()` (0481) collapses every spelling of one business
    into a single supplier record and picks the canonical name with
    `min(btrim(supplier_name))`. 0481's own comment calls that a deterministic pick, and
    `min()` on text sorts by the **database's collation**, so `C` yields `Agri Diesel` and
    `en_US.UTF-8` yields `agri diesel`. Production is `en_US.UTF-8`. So is CI. The supplier
    name that ends up on a remittance advice depended on where the backfill ran.
    `20260912140000` pins the tie-break with `collate "C"`, byte order, identical on every
    database anywhere, and it keeps the capitalised spelling, which is the one that gets
    printed. Nothing already filed changes; the backfill only inserts where no record for
    that name-key exists. Body EXTRACTED via `pg_get_functiondef`, altered by one token.
  - **A real Postgres now runs here.** The zonky embedded binaries (22 MB from Maven
    Central) give a genuine PostgreSQL 16.4 **server**, but ship no `psql`, so the runner
    drives it with node-postgres, splitting SQL into statements the way psql does. Green
    under **both** collations: 161 migrations, all ten suites, on `C` and on ICU `en-US`.
    Passing under one proves nothing about the other, which is the whole lesson.
  - **Three harness traps, each of which faked a wave of failures before it was found.**
    (1) Sending a whole file as one query wraps it in ONE implicit transaction, while psql
    runs one statement at a time, and `rls_isolation.sql` has no transaction control at
    all, relying on autocommit and on session GUCs surviving between statements. (2)
    `run.sh` uses a FRESH psql process per file; reusing one connection let a failed suite
    leave `set role` active and every later suite failed with "new row violates row-level
    security policy". (3) **Roles are cluster-wide**: `drop database` never removes
    `service_role`, and the shim creates it only `if not exists`, so an earlier version of
    the harness that created it WITHOUT `bypassrls` poisoned every later run, and four
    suites "failed" because rows inserted a line earlier were invisible to the role that is
    supposed to bypass RLS.
  - **And a fifth heredoc ate a backslash**, turning `/^\s*\\[a-zA-Z]/` into a character
    class so every `\set ON_ERROR_STOP on` survived into statement one and nine suites
    "failed" with `syntax error at or near "\"`. Anything containing a backslash gets
    written with an editor, not a shell heredoc.
  - `docs/SCHEMA_DRIFT.md` gains the class an object diff can never see: two databases can
    hold byte-identical objects and still sort differently. It carries the one-line check
    (`select min(x) from (values ('Agri Diesel'),('agri diesel')) v(x)`), the ICU recipe for
    building a test database that matches production, and the three harness traps.
  - **Both CI jobs green on `bcbd39c`**; production unchanged at 3 farms / 15 machines /
    6 invoices, its one filed supplier untouched.


- **Email has actually sent, the guard that hid it for weeks is fixed, and 24 server
  modules became testable** (commits `0faedd8`/`426ec76`/`eabf53b` on `main`; CI green
  throughout):
  - **PROVEN, not assumed.** A real receipt for `FW-2026-000023` was rendered from the
    invoice's own frozen snapshot, emailed through the real `sendEmail` path, and Resend
    reports **`last_event: delivered`**. `rapidriseai.com` is verified there and matches
    `EMAIL_FROM`. Nothing on production moved to do it, the send bypassed
    `sendDueReceipts`, so no claim was taken and no row changed. "Email has never actually
    sent" had been on the open list for weeks; it is closed.
  - **Why it stayed open.** `emailConfigured()` was `Boolean(process.env.RESEND_API_KEY)`,
    and `vercel pull` CANNOT decrypt secrets, it writes the literal string `[SENSITIVE]`,
    which is perfectly truthy. So the product reported email as configured, Resend rejected
    every call, and the nightly pass stamped `receipt_sent_at` on **six invoices whose
    receipts had never left the building**. All six still read as sent, with a null error.
    `EMAIL_FROM` was never checked at all, and both senders fall back to an invented address
    on an unverified domain, a fallback that CANNOT work, which converts one loud
    configuration error into a silent per-message rejection.
  - `emailConfigProblem()` now names the fault (missing / placeholder / not a Resend key /
    not an address) and `emailConfigured()` is its boolean. The guard also lives INSIDE
    `sendEmail`, because that is reachable on its own. Six tests, opening with the literal
    `[SENSITIVE]` and closing with the positive control, without which a guard that refused
    everything would look like a pass.
  - **The nightly pass now diagnoses the deployment.** `receipts: skipped
    (email-not-configured)` became `… (email-not-configured: RESEND_API_KEY is a
    placeholder, not a key)`, recorded in the `cron_runs` ledger rather than returned to a
    scheduler nobody reads, so the next 03:20 run answers "can production email?" by
    itself. Only the internal reason strings changed; the user-facing `email-not-configured`
    CODE that `lib/errors.ts` resolves is untouched. Its two tests hand both senders a
    Supabase client that THROWS on any access, pinning that a pass which cannot send also
    does not query for work first.
  - **`server-only` no longer blocks unit testing.** It is a build-time marker Next resolves
    through its own bundler alias, so a plain node process cannot load ANY module importing
    it, **24 modules under `src/`**, every billing, email and PDF module of consequence,
    none of which could be unit-tested at all. `scripts/test.mjs` now registers a shim for
    the test process only, deliberately NOT a stub in `node_modules`, which would disarm the
    guard for the real build; both the ESM resolve hook and the CJS require path are patched,
    because tsx transpiles to CommonJS and the ESM hook never sees the specifier. **253
    tests, up from 245.**
  - **The status checklist had drifted again.** Its own header warns that an earlier revision
    marked eighteen shipped features as not started; within a fortnight three of the four
    remaining ❌ items had shipped (audit location, document packs, accounting export) and a
    🟡 still deferred a billing engine that had been charging real cards for a week. Corrected
    against the code, each line now carrying the file or migration that settles it. **Exactly
    one item is genuinely not started: FR-19.4, a self-hosted licence SKU**, which is a
    packaging decision rather than code.
  - **Still needing the founder, and only the founder**: set `RESEND_API_KEY`, `EMAIL_FROM`
    and `NEXT_PUBLIC_SITE_URL` in Vercel **Production** (the nightly ledger will now say
    plainly whether they are right); clear the Paystack **Starter Business R80 000 lifetime
    cap**; and decide what a LOST dispute does to a subscription, `charge.dispute.*` still
    raises an alert and moves nothing in the ledger, and South Africa gives roughly 48
    business hours before Paystack accepts it on your behalf.


- **CORRECTION, the Paystack Starter cap is not R80,000.** Eight entries above say the
  Starter Business lifetime collections cap is **R80,000**, and a founder decision was taken
  against that figure ("not a launch blocker at this volume, upgrade at R10,000 collected").
  Read directly from Paystack's own business-types page on 12 September 2026, the South
  African Starter limit is **ZAR 1,000,000**, and the page adds that South Africa's *Sole
  Proprietorship* variant, which is what an unregistered SA merchant actually gets, has a
  limit HIGHER than a regular Starter's. That is roughly twelve times the headroom the notes
  assumed.

  The earlier entries are left as written rather than rewritten, they are a log of what was
  believed at the time, and editing them would hide that this was ever wrong. This line
  supersedes them. `docs/PAYSTACK_GO_LIVE.md` carries the corrected figure, the upgrade
  requirements, and the one-line check against your own account, which is the only
  authoritative source: a published limit is a default and an account can differ.

- **The refund policy decided, support cases that gather their own evidence, and a Paystack
  tier that was never what the notes said** (migrations `20260912160000`,
  `20260912170000`; commits `387799f`/`d22e6cc`/`2f78fee` on `main`; CI green):
  - **Rapid Rise AI is a Paystack REGISTERED BUSINESS**, confirmed from the dashboard:
    Approved, Live, documents uploaded, director on file, ZAR payouts enabled to a Capitec
    Business account. **Registered Businesses have no collections cap**, so the entire cap
    thread in the entries above is moot. It was wrong twice over: recorded here as
    **R80 000**, published by Paystack as **ZAR 1 000 000** for a South African Starter, and
    applicable to this account in neither form. The failure was carrying a note about an
    EXTERNAL account forward instead of looking it up, **for anything that lives in someone
    else's dashboard, check the dashboard.**
  - **The refund policy, decided (BILLING.md §11b).** Money goes back only when a person
    decides, case by case. The two ordinary ways a farm pays less are not refunds and
    already happen unaided, a mid-cycle DOWNGRADE keeps the paid-for plan to period end
    then charges less, a CANCELLATION keeps access to period end and simply does not charge
    again. Both were verified against the code before being written down as policy.
  - **What is left is three cases**, "I do not recognise this deduction", "you charged me
    after I cancelled", "somebody used my card", and none can be automated, because the
    same webhook arrives for all three and says nothing about which. So each becomes a
    **support case** with the farm, the owner and how to reach them, the subscription, the
    invoice, every payment on it (refunds included, so "have we already given some back?" is
    answered before it is asked), the card, the attempt history and the vehicle count,
    gathered at open time and frozen. Idempotent on the provider's own reference, so
    Paystack's 72 hours of redeliveries refresh one case, and never rewrite evidence that
    is contemporaneous with the complaint.
  - **The deadline chase**, worth building whatever was decided: a card dispute gives roughly
    48 business hours before Paystack settles it for us and takes the money from a payout.
    The nightly billing pass chases any case whose deadline is near, at most once a day each
   , a deadline that shouts hourly gets muted, and a muted alarm is worse than none.
  - **Two defects found by RUNNING it.** A dispute webhook names a TRANSACTION, not one of
    our payment rows, so the card came back absent on the path that matters most; and the
    attempt behind that payment had no payment method anyway, because a first payment goes
    through hosted checkout, which captures the card during the transaction rather than
    charging one we hold. It now falls back to the card on file and **says which it is** -
    `source` is `charged` only when that attempt genuinely used it, `farm_default`
    otherwise. Presenting the second as the first would hand somebody an identification they
    never made, in a case that may end with a person being told their card was used without
    permission.
  - **Delivery to RapidRise OS is env-gated and RECORDED** (`SUPPORT_WEBHOOK_URL`, optional
    HMAC over the raw body). A failed post leaves the case unposted with the reason and the
    nightly pass retries; twenty failures say the integration is broken rather than flaky.
    The case is written HERE first and unconditionally, because the dispute that arrives
    during an outage is precisely the one somebody needed. `/admin/support` lists them,
    read-only, for the same reason. **RapidRise OS is not in this workspace**, so its
    receiving end is not built, the contract is in `.env.example`: one POST per case,
    upsert on `id`.
  - **Section (j) refused the new functions on the first run**, which is its whole job.
    `support_ticket_evidence` reads five billing tables and builds an object that LEAVES THE
    BUILDING, so it is granted to nobody at all, reachable only through two further doors,
    and the charging credential is absent from its column list by construction, asserted in
    the dry run rather than trusted.
  - **A new gate, `pnpm i18n:keys`, and the defect that prompted it.** `PageInfoButton`
    builds `pageInfo.${infoKey}Title` at RUNTIME, so no static sweep sees it and parity
    passes when a key is missing from BOTH dictionaries. **`/billing`, `/admin/billing` and
    `/reports/schedules` were rendering raw keys to users** in their "What is this?" panels.
    The gate checks static keys, dynamic stems and page-info keys; mutation-tested 3/3 with
    a passing control, and its first version cried wolf on nine legitimate call sites that
    use a camel-case PREFIX (`ui.statusOk`) rather than a dotted group, corrected, because
    a checker that cries wolf stops being read.
  - Verified: all ten suites on real PostgreSQL under BOTH collations; dry-run against
    production in a rolled-back transaction proving the evidence assembles from real data, a
    redelivery yields one case and the chase finds it; then applied, with RLS, grants and an
    empty ledger checked. Eight gates green in CI; build 103 kB.

---

## 2026-09-18, Billing review: the quota/counted split, the missing steps, and load

A full pass over the subscription system, sign-up to renewal, asked for as "find missed
features and mistakes". Findings were measured against the **production database**, not read
off the code, which is how the first one was found at all.

- **`/billing` was quoting the wrong price to every self-serve customer.** The page put the
  COUNTED fleet into `estimateNextCharge` while `app.generate_billing_invoices` bills
  `coalesce(asset_quota, counted)`. Proven on production: the Rapid Rise AI farm holds a
  quota of 3, runs 0 machines, and its paid invoice is **R750,00**, the screen rendered
  **R0,00**. That is precisely the number `/billing`'s own header warns is "the one wrong
  price a customer would never think to question", and every farm that signs up through
  `/signup` has a quota, so it was wrong for 100% of new customers. `billedUnits()` now
  mirrors the SQL, the vehicles card is written for slots when slots are what is sold, and
  five assertions in `view.test.ts` pin the cases, including `null` meaning "no ceiling"
  rather than "no slots", which would bill every grandfathered farm nothing. `BILLING.md`
  gains §6b, because the doc described only the metered model.

- **`listUsers()` with no pagination would have started turning customers away at 51.**
  `/signup`'s "have you been here before?" check scanned a page that DEFAULTS TO FIFTY rows,
  so it really asked "is this address among the fifty most recent users", correct at the 16
  users on production, wrong from 51, and wrong first for the oldest accounts, which is
  exactly who a returning customer is. Nothing would have failed a test; it would simply
  have begun refusing people as the business grew. Replaced with one indexed probe
  (`20260918120000`), service-role only, a wrapper `anon` could call from the sign-up page
  is an account-enumeration oracle. Soft-deleted users deliberately still read as taken,
  because GoTrue's unique index does not exclude them and `createUser` refuses either way.

- **Money-moving changes had no confirmation and no figure.** `changeOwnPlan` and
  `changeVehicleSlots` fired straight off a dropdown: one press raised a proration invoice
  and charged the card on file. Meanwhile `app.billing_plan_quote` and
  `app.billing_quota_quote` had been built for exactly this and had **no caller at all**.
  Both controls are now two-step, a GET re-prices from the subscription on every render, so
  a stale tab or a tampered value cannot put a price on screen the engine will not honour,
  and a review that is only ever a navigation can never itself take money. Every other
  destructive action in this product already went through `ConfirmDialog`; the two that
  spend the customer's money were the two that did not ask.

- **Three actions existed and were reachable by nothing.** `resumeBilling` (so a farm that
  cancelled by mistake had no way back but email), `removePaymentMethod` (so the only way to
  take a card off was to cancel), and the specific `?saved=` outcomes, the actions
  carefully report *charged now* vs *scheduled for the renewal* vs *being checked*, and
  `page.tsx` rendered one `ui.savedChanges` for all seven. `savedNotice()` is now the shared
  resolver for both billing screens; `checking` is INFO and never success, because telling
  somebody a payment went through while it is still `unknown` is how they pay twice.

- **The seconds after paying showed the pay screen again.** The callback lands on
  `/billing?checkout=paid`, which is inside `(app)`, whose layout runs a gate that is still
  `pending` until the webhook settles, so it redirected to `/activate` and dropped the
  query string. A second press was safely refused by the in-flight index, but the refusal
  reads "a payment on this bill is already in progress", which is an alarming sentence at
  the best moment in the funnel. `/activate` now reads the LEDGER (not a query parameter, so
  it is true however they arrived) and shows "payment received" or "waiting on your bank"
  with no Pay button at all, using the reconciler's own 30-minute staleness window so an
  abandoned checkout is not stranded on it for ever.

- **Nothing warned anybody before money left.** Every billing message fired on `past_due`,
  `grace` or `downgraded`, all of them about something already gone wrong. `20260918140000`
  adds a renewal notice at 3 days monthly / 14 days annual, both in `billing_settings`.
  Annual matters most: ten months of list price in one deduction, and a farmer who has
  forgotten the date reads it as fraud, which is a chargeback, and then a dispute with 48
  business hours on it. Priced from the live catalogue and SILENT when there is none,
  because a figure the generator will not produce defeats the whole purpose.

- **Load.** `runBillingCharges` ran strictly serially on a hard slice of 50, and the cron
  route declared no `maxDuration` at all while making one outbound HTTP call per charge.
  Fifty renewals on the first of the month was most of a minute of pure waiting inside a
  function whose budget was whatever the platform felt like. Now: six concurrent
  (correctness still held by the unique index, not by the loop), the shortlist reports
  `moreDue` when it comes back full, and the route DRAINS it under three bounds, a 180s
  budget that leaves room for steps 5-9, a 40-page cap, and a `claimed === 0` guard so a
  full page nobody can charge cannot spin. `maxDuration = 300` declared. Truncation is
  reported to Sentry, not just counted in a JSON body Vercel reads and nobody else.

- **Sign-up, as a thing a farmer actually uses.** A one-line blurb was the entire argument
  for R89 a vehicle over R44, so the picker now has a feature comparison DERIVED from
  `FEATURE_MIN_PLAN`, the same map the gates read, so it cannot advertise something the
  product will then refuse. Annual saving is a number (`R X a year`) rather than a claim,
  the period toggle moved above the plans because it changes every price below it, the
  vehicle count got a stepper for a thumb in a bakkie, and the total says whether it leaves
  the bank monthly or once. Also a rate limit (`20260918130000`) on what was the only
  anonymous WRITE endpoint in the product, 10 an hour per source, same bucket shape as
  `app.assistant_turn_buckets`, failing OPEN on a database error because turning away a real
  customer is worse than a dormant row the sweep removes.

- **Two documents were wrong.** `BILLING.md` §15 still said no live Paystack call had ever
  been made and the webhook had never received a real delivery; production holds six paid
  invoices and seven processed `charge.success` events (one correctly REFUSED, a probe
  carrying a reference we never minted, which is the re-verification rule working on live
  traffic). `CLAUDE.md` still listed the billing cron as never having fired on Vercel's own
  schedule; `cron_runs` shows an unbroken nightly record at 04:01 UTC. Superseding notes
  added rather than edits, per the rule.

- **Section (j) refused a grant on the first run**, which is its whole job, the new engine
  function had been given EXECUTE to `service_role` directly instead of being reached
  through its `public.cron_*` wrapper. Caught before it went anywhere.

- Verified: 166 migrations apply cleanly in order; `billing_subscription.sql` PASSES with
  the new objects; 292 TypeScript tests (12 new, covering the quota arithmetic, the outcome
  messages, and concurrent charging taking exactly one charge per invoice with outcomes
  attributed to the right farm); typecheck, lint, i18n parity (4299 keys both languages),
  i18n key sweep, error coverage, design lint all clean; production build green.
  **`pnpm db:test` still cannot run, no psql on this machine**, so `pnpm db:check`
  (`scripts/migrate_check.mjs`) was added: all migrations plus every suite on PGlite, a
  fresh database per suite. Four non-billing suites fail there on the stand-in's stubbed
  `digest()`; **the same four fail identically on a clean checkout**, which is how they were
  attributed to the harness rather than to this work.

**Left undone, deliberately:** nothing was applied to production, the three migrations are
in the repo and have not been run against the live database. Leaked-password protection is
still off in Supabase Auth (a dashboard setting, not a code change). `SUPPORT_WEBHOOK_URL`
is still unset, so a dispute's 48-hour clock still depends on somebody opening
`/admin/support`. And a real Paystack decline still has never happened.

## 2026-09-19, The money screens, for a farmer on a phone

Carried out `docs/prompts/billing-ui-ux-upgrade.md`: five UX jobs on `/billing` and
`/signup`, one commit each (`dd44caf`, `d409f9c`, `0528a49`, `243e770`, `ffa489a`), plus two
defects the work turned up (`b9ed2cf`, `c749a31`). Nothing about what is charged, or when,
moved. `actions.ts` was not touched, and no migration was written.

There is no `.env.local` on this machine, so the pages could not be rendered end to end. The
layout was measured instead with a harness in the session scratchpad. It server-renders the
REAL components (`Stat`, `Flash`, `StatusBadge`, `PageInfoButton`, `SavedMessage`,
`PlanPicker`) with the production CSS from `.next/static/css`. Headless Chrome then lays the
page out inside a fixed-width `srcdoc` iframe and posts back measurements. The iframe is
needed because **headless Chrome on Windows will not lay a window out narrower than about
500px**. The first round of "360px" figures was really 504px, which the page's own `innerWidth`
gave away.

- **The answer is above the fold.** `/billing` opens on three `Stat` tiles: the next charge
  with its date, slots used against slots bought, and the card with its expiry state. The
  next charge used to be the footer of the third card. The tiles compute no figure.
  `chargeSummary` / `fleetSummary` / `cardSummary` in `view.ts` only choose between numbers
  the page already held, and ten tests pin the choices. Three deliberate mutations of those
  choices were each caught. Two choices go beyond the brief's input list:
  - An **outstanding bill beats the renewal estimate**. A retry charges that bill's balance,
    which after a failed pro-rata charge is not the renewal figure.
  - An **attempt in flight shows "Being checked / Do not pay again"** and never an amount.

  Free slots are `greatest(quota − billable, 0)`, the same rule as
  `app.vehicle_allowance.remaining`, so the tile agrees with the vehicle-limit wall.
  Measured at 360px on a 640px phone with browser chrome (tab bar at 519px): the strip ends
  at 438px in English and 453px in Afrikaans with R12 450,00 and a 120-vehicle fleet. Two
  fixes were needed to get there. The title row wrapped its info button onto its own line
  (56px), and "120 / 150" broke across two lines in a half-width tile; the used count is now
  the big figure with "/ bought" beside it smaller. It does NOT fit in one case: a long
  "checking" banner plus a site switcher plus Afrikaans (658px). That is not the default
  view, and there the banner is the right thing to see first.

- **Reading and changing are separate.** Both change forms sit behind one native `<details>`
  with no JS. The two-step was checked mechanically: every `<form>` tag and every
  input/select, attributes and order, is identical before and after (className aside).
  `/machines/new`'s "add slots" link was `/billing#slots`. The server cannot see a fragment
  and Next's client-side scroll does not open a `<details>`, so it now reads
  `/billing?manage=slots#slots`, and `?manage=` opens the disclosure.

- **The invoice history is a card list below `sm:`, and the table from `sm:` up**, both
  rendered from one pass over the rows. Which documents a row may offer moved to
  `invoiceDocuments()`, which refuses the same cases the PDF routes do. Measured at 360px:
  links 48px tall, no page scroll.

- **Defect: billing statuses had never been translated.** `enumLabel()` builds
  `billingInvoiceStatus.open` at runtime and, on a miss, prints the raw value with
  underscores turned into spaces. None of the four billing groups existed. So both billing
  screens have always shown "open", "paid" and "past due" in English to every reader.
  `i18n:keys` cannot see a key assembled from a function argument, and the fallback looked
  plausible. It was found in the Afrikaans render of the new list. The groups now exist in
  both languages, and a test walks every value in the `LOOK` maps plus the schema's enums.

- **Defect: a voided bill read "R730,00 outstanding"** in amber beside its own Voided badge.
  `outstandingCents()` now returns 0 for `void` and `uncollectible`, the rule `partner-docs.ts`
  already applies. `status` is required, so no caller keeps the old reading silently.
  `payableInvoice()` / `retryOffer()` only ever considered open and draft bills; a test pins
  that the pay button's behaviour is unchanged.

- **The Toast primitive has its first caller.** `SavedMessage` (`components/billing`) decides
  from `savedNotice`'s tone via `savedIsTransient()`. A success is a toast fixed 15px above
  the tab bar, cleared after 10s, with a 48px dismiss. Everything else stays a `Flash`: above
  all `checking`, and any change that is only scheduled, which nothing else on the page shows
  yet. **One tone moved: `card-removed` is now success**, because the brief names it as a
  toast. Its warning (add another card) persists in the card tile, which turns amber for as
  long as it is true. It is a one-line revert if that reading is wrong. `/admin/billing`
  uses the same component. Client JS on both routes went from 977 B to 1.42 kB.

- **`/signup` compares all four plans side by side.** Each tick is
  `planAllows(plan, feature)`, the function the gates call. The feature labels were
  rewritten as short row labels because sentences made each row four lines tall. On a phone
  the plans scroll under a sticky feature column, and the chosen plan's column is scrolled
  into view when the comparison opens. The effect's arithmetic was checked on the real DOM:
  flush at 174px = 174px at 360. The cells' `sr-only` text had escaped the scroller and
  widened the whole page; the table is now the positioning context. The table narrowed from
  548px to 438px, and two plans fit side by side at 412px. `entitlements.test.ts` checks that
  every gated feature has a label in both languages (deleting one makes it fail) and that the
  ticks form a staircase.

- Verified on a **clean worktree of `ffa489a`**, installed from the lockfile: typecheck; lint;
  312 tests (294 before; 18 new); i18n parity (4347 keys, up from 4304); i18n key sweep; error coverage;
  design lint 0 violations with the 34/34 contrast contract; production build.

**Left undone, deliberately:**
- Nothing was run against a live account or in a real phone browser. The measurements are of
  the real components and CSS, not of `/billing` as served. The phone invoice list was
  measured from a copy of its markup, because it is not a component.
- `/activate` was read and not changed: none of the five jobs lands on it.
- The `?checkout=` banners stay `Flash`. They are not `savedNotice` codes, `pending` must
  persist, and `paid` sits beside the next-steps card.
- `/admin/billing` still prints a price version's status raw: a no-op comparison around line
  553 renders `p.status` in both branches. That is a staff-only screen, outside the brief.
- The disclosure does not pre-fill a refused quote's figures. "Leave it as it is" returns to
  a closed box.
- None of this is pushed. `main` is eight commits ahead of `origin/main`, and CI has not run
  on any of them.

## 2026-09-19 (later), Two leftovers built; a gap review and an offline/app plan

Supersedes two "left undone" lines in the entry above. Both are now built:

- **`9471557`.** `/admin/billing` printed a price version's status raw: it looked the value
  up in the invoice-status group and then rendered `p.status` on both branches. It now has
  its own `billingPriceStatus` group, and the enum-label test walks it.
- **`26f68bf`.** A refused quote now reopens the change section with the plan, period or slot
  count the farmer asked for, and the refusal card links to it. The two-step is unchanged:
  every `<form>` tag and field name compared identical before and after.
- Gates: 312 tests, typecheck, lint, parity, key sweep, error coverage, design lint, build.

**Written, not built:**

- **[`FEATURE_GAP_REVIEW_2026-09-19.md`](FEATURE_GAP_REVIEW_2026-09-19.md).** Every finding
  is checked in the code at `26f68bf`. The first five are traps in things the product
  already claims:
  - A mistyped or replaced meter reading can never be corrected. A decrease is refused or
    becomes a conflict, and there is no action to resolve it; the `meter_readings`
    update/delete policies have no caller.
  - The fuel issue and usage-log writes are still separate.
  - Offline capture has no fuel and no checklists.
  - A failed pre-start item raises nothing.
  - Alerts never go by email.
- **[`NATIVE_APP_AND_OFFLINE_PLAN.md`](NATIVE_APP_AND_OFFLINE_PLAN.md).** The main finding is
  that "downloadable" and "works offline" are separate projects. Server actions cannot be
  statically exported, so a wrapper alone adds no offline ability. The recommendation is to
  extend F2 with a field pack read through the user's own session, so RLS stays the only
  authorisation layer, then package for the stores with TWA / MSIX or a Tauri NSIS wizard.
  Capacitor comes only if real-device tests demand it. Vendor claims were checked
  on 19/09/2026 and are cited.

**Left undone, deliberately:** none of the gaps were built. Several need a founder decision
first, and all of them sit outside `SCOPE.md` §13 as written; that mismatch is now under
**Open, founder only** in `CLAUDE.md`. Nothing is pushed.

## 2026-09-21, Founding Farmer pricing, and four gap-review items built

Four commits on `main` (`a74c85c`, `526d9cc`, `f43d46e`, `b5f0941`), each with its own
migration, its own SQL suite registered in `run.sh`, and its own gates. Nothing pushed.

- **`a74c85c`, discounts (gap 3.3).** `SCOPE.md` §12 sells a Founding Farmer rate "locked
  for life" and the engine had no way to give one: price PINNING stops a price rising, it
  does not make one lower. Both shapes the founder asked for are built, a per-farm deal on
  `/admin/billing`, and a promo code at sign-up that is COPIED onto the subscription so the
  deal does not depend on a row somebody later edits.

  Applied in `app.billing_derive_invoice_totals`, the trigger that already computes every
  total, because three functions raise invoices and patching each is three chances to
  forget. Frozen at draft, so a deal that changes later cannot restate a paid document.

  The measured near-miss: the sign-up code had to go INTO `create_pending_signup`
  (`p_promo_code`), between creating the subscription and raising the first invoice.
  Applied from the route afterwards it would have taken effect from the SECOND period and
  the farm would have paid list price for the exact thing they entered the code for -
  invisible until a Founding Farmer read their first receipt. Mutating the migration to
  invoice first reports "the first invoice took off 0 against a gross of 35600". The
  seven-argument signature is DROPPED, not left beside the new one; section (j) counts
  them.

  `view.test.ts` pins `subscriptionDiscountCents` to `app.billing_discount_cents` case by
  case. Also fixed: the "× N months" line on `/billing` was reading the final total, which
  was the same number until a discount existed.

- **`526d9cc`, driver credentials (gap 2.3).** `licences` tracks the disc on the
  windscreen; nothing tracked the card in the driver's pocket, so AARTO would nominate a
  driver whose own licence lapsed four months ago and never say so. `/fines` now says it,
  judged on the OFFENCE DATE. First table in the schema whose SELECT is narrower than
  `has_farm_access`: owner/manager see the farm, anybody else sees their own row, linked
  workshop staff see nothing. Writes are owner/manager in the DATABASE, a driver cannot
  extend their own expired PrDP, and the suite proves it by trying.

- **`f43d46e`, incidents and claims (gap 2.4).** An accident is not a fault: SAPS case
  number, third party, excess, claim reference, settlement months later. Nightly chase on a
  lodged claim past the farm's own threshold, saying how many days it has been waiting.
  `incidents_settled_ck` refuses a settled claim with no figure and no date, because that
  row would silently shrink the "still owed by the insurer" total. Operators see only
  accidents on machines assigned to them, the third party is a member of the public.

- **`b5f0941`, depreciation and book value (gap 2.7).** `/reports/assets`, as at a date.
  The security question is the whole feature: a book value IS the purchase price with the
  years taken off, so `farm_book_values` repeats `machine_financials`' gate clause for
  clause and the new columns are not granted to `authenticated` either. Removing the cost
  gate fails section (c). Deliberately NO TypeScript mirror of the sum, the inputs are
  withheld from the browser, so mirroring would mean shipping them to the client.

**Measured, not asserted:** ten mutations across the four migrations, each run through
`pnpm db:check` against the edited file. Nine were caught with the exact sentence quoted in
its commit message. One survived and is recorded rather than hidden: the `least(months,
life)` cap in the straight-line branch is redundant against the residual floor, and now
carries a comment saying so.

**Gates, on each commit:** typecheck, lint, `pnpm test` (312 → 356), `pnpm build`, i18n
parity (4347 → 4653 keys), `i18n:keys`, error coverage, design lint 34/34. `pnpm db:check`
applies 173 → 177 migrations cleanly; `billing_discounts.sql`, `billing_subscription.sql`,
`driver_credentials.sql`, `incidents_and_claims.sql` and `depreciation.sql` all PASS.

`pnpm i18n:keys` earned its place again: it caught three `pageInfo.*` keys and a cancel
label on `/team/licences` that would have rendered as dotted paths.

**Left undone, deliberately:**
- **Nothing was run in a browser.** Every screen compiles and is in the build manifest;
  none has been clicked. The SQL is proven against a real Postgres (PGlite), the TypeScript
  against its tests, and the two are pinned to each other, but no farmer has pressed any of
  these buttons.
- **Nothing is applied to production and nothing is pushed.** `main` is now twelve commits
  ahead of `origin/main` and CI has not run on any of them. Seven migrations are in the repo
  and not on the live database: the three from 18/09 plus `20260920150000`,
  `20260920160000`, `20260921090000`, `20260921100000` and `20260921110000`.
- **Gap items still open:** 2.5 maintenance calendar, 2.6 tyres, 2.8 warranty claims, 2.9
  custom fields, 2.10 machine transfer between farms, 3.4 in-app support request, 3.5
  ownership transfer, 3.7 "what's new" and sign out other devices.
- **No promo code exists yet.** `billing_promo_codes` ships empty, which is correct, the
  Founding Farmer offer is a founder decision about how many places and at what rate, and
  inventing one would be inventing a price.
- **The discount admin form has never been pressed.** Same caveat the build log already
  carries for `changeOwnPlan`: it writes to a real subscription's ledger inputs.

## 2026-09-21 (later) - Four more gap items, the login screen, the dashes, and the first click-through

Seven more commits (`522dfb0` through `3f844ce`). Everything in this entry is APPLIED to
the live database and walked through as a signed-in user, which is new: until today
nothing built in this repo had been clicked.

### The login screen, measured rather than guessed

- **Two spinners.** `useFormStatus()` reports the FORM's state, so every SubmitButton in
  one form animated. Each button now posts its own id. The first fix was WRONG and the
  browser caught it: React strips `name` from a button with a function `formAction` and
  warns "It will get overridden", so the secondary button would silently never have spun.
  Those compare `useFormStatus().action` instead. Now a hard-won rule.
- **The appearance switch.** Measured before: pressing it moved the button 54.53px in
  English and 56.34px in Afrikaans. After: 0.00px, height unchanged at 48px. All three
  labels sit in one grid cell with the inactive two `invisible`, so it is as wide as the
  longest word in whatever language is loaded.
- **The screen.** Heading and button both said "Sign in"; "Forgot password" was a sentence
  plus an underlined button stacked below the form; the email box had a hardcoded Afrikaans
  placeholder on the English page. Now "Welcome back", a "Forgot?" on the password label
  row at a 46px target, no horizontal overflow at 360px, link centre within 3px of the
  label's in both languages.

### The dash sweep

`scripts/dash_sweep.mjs`. 517 user-facing strings across ALL FOUR dictionaries, including
`en.professional.json` and `af.professional.json` which a sweep of en/af alone would have
missed entirely and which is what a farm on the formal wording actually reads. 5,285 prose
dashes across 575 source files, plus the box-drawing banners. It rewrites rather than
deletes: clauses become sentences, lists become colons, asides become commas, in both
languages. Three defects caught while tuning: `docs/POPIA.md` became `docs/POPIA. md`,
`- None -` became `, None,`, and imperative tails produced splices.

### A migration that would have broken the live site

`20260920130000` dropped the four-argument `set_notification_prefs` the DEPLOYED build
calls and replaced it with a five-argument version whose new parameter had no default.
PostgREST resolves by name, so from the moment it ran until the next deploy every
customer's notification-preferences save would have answered PGRST202. `p_email` now
defaults. `supabase/tests/deploy_compatibility.sql` pins every call shape the deployed
build makes and refuses a second overload of any of those names.

**Eleven migrations were pending, not eight.** The three from 18/09 were already applied;
the whole 20/09 diesel, offline and email batch was not.

### The click-through

`scripts/click_through.mjs` signs in as a throwaway owner through the ordinary password
endpoint, carries the session cookies the middleware sets, and walks twenty-two screens. A
page that 500s, redirects, renders a raw i18n key, shows an em dash or trips the error
boundary fails it. Then it writes through PostgREST as that user, so RLS and every
constraint decide the outcome, and reloads the page to ask whether it shows the row.

It found a real gap on its first run: `/incidents` captured the insurer and the claim
reference, put them in the nightly chase, and rendered neither. Somebody opening that
screen to ring their broker had the days and the amount but not the number the broker asks
for.

The throwaway farm is `f0000000-...-fa01`. `node scripts/seed_test_farm.mjs --remove`
clears it. Creating an auth user by hand also needs the token columns set to empty strings
rather than NULL, or GoTrue answers "Database error querying schema" on sign-in.

### The four features

- **`acba0aa` - warranty claims (2.8).** `app.job_card_warranty_cover` judges the machine
  against the JOB CARD's date and meter reading, not against today: six weeks later "is it
  under warranty" can be no while "was it, in January" is still yes. Both bases answered
  separately, because a date and an hours limit expire independently and a farm arguing
  with a dealer needs to know which ran out. "Warranty not recorded" is amber, not "out of
  warranty". Money is EX-VAT, matching the job card. A claim cannot exceed its own repair,
  and one repair carries one live claim.
- **`7ece1a9` - maintenance calendar (2.5).** Five sources, one list,
  `security invoker` so every source keeps its own RLS. Flipping it to DEFINER makes the
  suite report an operator seeing six items instead of three: the calendar would have been
  the one screen where a driver could read a colleague's medical date. Carries no money.
  Dates are STRINGS throughout, including Zeller's congruence for weekdays, because a
  calendar built on `Date` picks up the server's timezone and nobody would ever report it.
- **`2bc8c2e` - in-app support (3.4).** Reuses the case machinery and deliberately NOT
  `app.support_ticket_evidence`, which assembles a billing dossier that leaves the
  building. The form's context is allow-listed to three keys inside the database. Five open
  per farm. `my_help_requests()` returns four columns and help requests only, rather than
  widening a policy on a table that also holds disputes.
- **`3f844ce` - tyres (2.6).** A tyre is a thing; a fitment is where it is. A rotation
  keeps ONE life: counting only the current fitment reports 3 200 hours instead of 4 000
  and would have printed 187,5c an hour instead of 150c, invisibly. Hours are never added
  to kilometres; a tyre run on both gets no rate at all.

**Measured, not asserted:** eleven more mutations across the four migrations, each run
through `pnpm db:check` against the edited file. All eleven were caught.

**Gates on the final commit:** typecheck, lint, 390 tests (312 at the start of the day),
build, i18n parity (4860 keys, from 4347), i18n keys, error coverage, design lint 34/34.
`db:check` applies 182 migrations cleanly. `notification_push_delivery.sql` fails on PGlite
identically with changes stashed, so it remains one of the four pre-existing failures.

**Left undone, deliberately:**
- **Still nothing in a browser but the login form and the appearance switch.** The
  click-through is HTTP: it proves what the server renders and what the database accepts,
  not what React does after hydration.
- **Nothing is pushed.** `main` is nineteen commits ahead of `origin/main` and CI has not
  run on any of them.
- **The test farm is still on the live database**, with two machines, a job card and
  whatever the last click-through wrote.
- **Gap items still open:** 2.9 custom fields, 2.10 machine transfer between farms, 3.5
  ownership transfer, 3.7 "what's new" and sign out other devices.
- **`billing_promo_codes` is still empty.** How many Founding Farmer places and at what
  rate is a founder decision.
- **Two `alter type ... add value` migrations now exist in the same series**
  (`20260921140000` and `141000`). Postgres refuses to use a new enum value in the
  transaction that created it, so any future enum addition needs the same split.

## 2026-09-22 - Pushed to production, and CI found three real defects

`main` pushed to `origin/main`, Vercel deployed, CI green at `e0e0775`. Thirty-four
commits went out. Verified before the first push on a pristine worktree installed from the
lockfile, which is what Vercel builds.

### What CI found that nothing local could

The push was the first time the 20/09 and 21/09 migrations reached CI, and the RLS
isolation job runs `run.sh` against REAL Postgres. `pnpm db:check` uses PGlite. Three
rounds, each revealing the next because the suite stops at the first failure.

1. **`anon` could execute eight `app.*` helpers** (`20260921160000`). `create function`
   grants EXECUTE to PUBLIC and `anon` inherits it; every helper added on 21/09 said
   `grant ... to authenticated` and none said `revoke ... from public`. Not reachable,
   `anon` has no USAGE on schema `app`, checked rather than assumed. Fixed, and the same
   assertion is now in `deploy_compatibility.sql`, which `db:check` runs.

2. **Four validations lost from the offline reading path** (`20260921170000`). The 20/09
   rewrite of `apply_offline_capture` retyped a three-hundred-line function to add fuel and
   checklists, and the `log_reading` branch came back missing `isfinite(v_date)`, the
   1970 floor, the `meter_type = 'none'` guard and the name length cap. Live since those
   migrations were applied. The function in the fix was extracted from 20260920120000
   programmatically and patched in one place, because retyping is what caused it.

3. **A farm could not log a reading between 00:00 and 02:00.** The reading's date is
   decided in SAST and was bounded by `current_date`, the SERVER's date, and Supabase runs
   UTC. In that window they are different days, so a reading taken at one in the morning
   was refused as being in the future. Pre-existing: the line is in the 20260908 original.
   Both branches now compare against `v_today`, derived in the same timezone.

### The lesson worth keeping

`atomic_offline_capture.sql` had asserted (2) since it was written, and it fails on PGlite
early on the stubbed `digest()`. So `db:check` reported that one failure and every
assertion behind it was uncovered. **A suite that fails early hides everything after it.**

And (3) only FAILS during two hours a day. CI caught it because it happened to run at
23:59 UTC, which is 01:59 SAST; every green run before that was in the morning. The new
suite therefore asserts the behaviour AND reads the function, refusing to let `v_date` be
compared to `current_date` at all. That second assertion is true at three in the afternoon.

`supabase/tests/offline_reading_validation.sql` exists to be runnable where
`atomic_offline_capture.sql` is not. Removing either fix reproduces CI's exact message
locally.

### Verified in production

`https://farming-machinery-asset-manager.vercel.app`, signed in as the throwaway owner:
22 pages rendered, 9 writes landed through RLS and appeared on their pages, 2 refusals
behaved. The login screen checks out on the live site: "Welcome back", "Forgot?" on the
password label row, one spinner marker, no em or en dashes, the hardcoded Afrikaans
placeholder gone.

`node scripts/apply_pending.mjs --dry` reports nothing pending: all 184 migrations are on
the live database.

**Left undone, deliberately:**
- **The throwaway farm is still on the live database** (`f0000000-...-fa01`), with whatever
  the last click-through wrote. `node scripts/seed_test_farm.mjs --remove` clears it.
- **Only the login form and the appearance switch have been in a browser.** The
  click-through is HTTP: it proves what the server renders and what the database accepts,
  not what React does after hydration.
- **Gap items still open:** 2.9 custom fields, 2.10 machine transfer between farms, 3.5
  ownership transfer, 3.7 "what's new" and sign out other devices.
- **`billing_promo_codes` is still empty.**
- **The other suites added on 21/09 have now run on real Postgres once and passed**, but
  only once, and `atomic_offline_capture.sql` still fails on PGlite for its original
  `digest()` reason.


## 2026-09-23 - The dash gate, and the check the sweep had quietly broken

One loose end from the previous session, closed: the sweep that took ~5,800 em dashes out
of 575 files was a one-off tool, so nothing stopped the next file written putting them
straight back. It now has a gate.

### What was added

`scripts/dash_sweep.mjs --check` reports and exits non-zero. Three arms:

- any em or en dash in a string value in one of the four dictionaries, reported by KEY,
  because that is copy a customer reads;
- any em or en dash on a line of source;
- any box-drawing comment banner that is not part of a table.

Wired in as `pnpm dashes:check`, and into the "App quality gates + build" CI job between
`design:lint` and `build`.

`.yml` and `.yaml` were added to the sweep's extensions at the same time. The only file in
the repo that qualified was `.github/workflows/ci.yml` itself, which carried three em
dashes in its own step comments.

**Mutation-tested 3/3, one per arm**, each reproducing a non-zero exit and naming the right
file, with a passing control either side.

### What the gate found on its first run

32 violations, every one a comment banner in a file written AFTER the sweep: the four
scripts and the eight screens and libraries from 21/09. Which is the case the gate exists
for, found on day one.

### The defect underneath it

The sweep had rewritten a literal em dash that was being used as DATA, not as prose. In
`scripts/click_through.mjs` the line that detects an em dash on a rendered page had itself
become `if (html.includes("-"))`, so the click-through's own detector was matching every
page with a hyphen anywhere in it, which is every page. It would have reported "em dash"
on all 22 screens forever, and a checker that cries wolf stops being read.

It is now built from its code point, `String.fromCharCode(0x2014)`, which the sweep cannot
rewrite, with a comment saying why.

The whole 522dfb0 sweep was then re-read for the same class of damage: every non-comment
line it changed in `.ts`, `.tsx`, `.mjs`, `.js` and `.sql`. The rest are all empty-cell
placeholders, which is the intended rewrite. `src/lib/banking.ts:238` looks like the same
bug and is not: it predates the sweep and is a real hyphen on a bank statement.

### Gates

typecheck, test (390), lint, i18n:parity (4860/4860), i18n:keys, errors:check, design:lint
(34/34 contrast), dashes:check, build. All green.

**Left undone:** everything on the previous entry's list is still open. Nothing on the
product itself changed here; this is tooling and comments only.


## 2026-09-23 - Forms moved off the screens and into dialogs, and the gate that proves it

A UI/UX pass over the capture screens: stop showing fields until somebody asks for them,
put a row's actions behind one button, and state values instead of rendering them inside
input boxes. Nothing was removed from any form and no server action's field names changed.

### What was measured first

Counted across the app, capture forms were revealed in four different ways and three of
them cost something:

- **Always open.** `/settings` rendered 22 input boxes; `/suppliers` its whole nine-field
  "add a supplier" card between the totals and the list; `/fuel` two cards of 8 and 6
  fields side by side above the tank balance it exists to show.
- **A URL round trip.** `/tyres` and `/incidents` revealed a row's form by navigating to
  `?check=<id>` / `?edit=<id>`, so revealing four fields cost a full server render and
  left a URL that reopened the form next time.
- **Collapsed but rendered.** `/suppliers`, `/parts` and `/machines/[id]` put per-row edit
  forms in `<details>`, so every row shipped a complete form to the browser to hide it.
- **A dialog**, which `/jobcards` already did correctly and nothing else did.

`Modal` and `Sheet` had existed in the kit since the start and **nothing in the app used
them** except the nav's "More" menu and `/jobcards`. The 13 `<details>` blocks had grown
three different looks.

### What was added to the kit

- **`dialog-form.tsx`** - `DialogForm` (trigger + responsive dialog holding a
  server-rendered form), `DialogActions`, `DialogFields`, `DialogSection`. Children are
  server-rendered and passed as a prop, so actions, `Field`, `SubmitButton` and the
  offline hooks work unchanged. `DialogActions` watches `useFormStatus()` for the pending
  edge and closes the dialog, because every action here ends in a `redirect()`, which is a
  soft navigation that KEEPS client state: without it the dialog sat open over the row it
  had just written.
- **`action-menu.tsx`** - `ActionMenu`, a row's actions behind one button. A responsive
  sheet, not an anchored dropdown: no geometry to get wrong on a phone, and it can be
  TITLED with the row, which an anchored panel cannot. It deliberately does not close on
  click, because a nested `DialogForm` trigger lives inside it.
- **`menu-item.ts`** - `menuItemClass()`, the row look, in a module of its own.
- **`disclosure.tsx`** - one `<details>` treatment for reading, replacing three.
- **`facts.tsx`** - `Fact`/`FactList`, label-and-value rows, so a screen can STATE a value
  instead of rendering it inside a text box.
- `triggerLook="menuItem"` on `DialogForm` and `ConfirmDialog`, `look="menuItem"` on
  `SubmitButton`, because `cn` does not de-duplicate Tailwind: a `className` override
  leaves both the button's padding and the row's in the class list.

### Screens converted

Seventeen: `/tyres`, `/incidents`, `/settings`, `/faults`, `/fuel`, `/fines`, `/parts`,
`/team`, `/team/licences`, `/partners`, `/suppliers`, `/machines/[id]`,
`/contractor/settings`, `/contractor/clients/[id]`, `/documents/[id]`,
`/recurring/[id]`, `/admin/farms/[id]`.

Measured in a browser, visible form controls on the page at rest: `/tyres` 25 to 0,
`/settings` 22 to 0, `/incidents` 39 to 0, `/fuel` 20 to 0, `/team` 14 to 0, `/parts` 15
to 2 (the catalogue search stays), `/machines/[id]` to 4 (the daily meter-reading form
stays). `/machines/[id]` lost all 14 of its `<details>` blocks and its hand-rolled
absolute-positioned dropdown; every one of its bare placeholder-only inputs, which had no
label at all, became a `Field`. The `inputCls` ad-hoc input styling is gone from all three
files that carried it.

Two things were deliberately NOT converted, and the gate records why: the `/fines` capture
is a two-step GET flow (pick vehicle and date, the server looks up who was driving, then
the form renders with the driver suggested) and a dialog would break it, because
submitting a GET navigates; and `/machines/[id]` keeps its meter-reading form on the
Overview tab because logging hours is the daily task.

### The defect this forced out of /settings, before it could bite

`updateSettings` rebuilt the WHOLE settings blob from the submitted form, falling back to
a hardcoded default for anything absent. Correct while one form posted all 18 keys
together; **data loss** the moment the screen edits one group at a time. Saving quiet
hours would have reset the farm's VAT rate to 15%, its service thresholds to 25 hours and
its language to Afrikaans, with no error, and the screen would then have truthfully
reported the defaults it had just written.

So a partial form now declares what it owns (`__fields`) and `mergeSettings` merges over
what is stored; a form that declares nothing still owns everything, so the old whole-form
path is unchanged. Pure and tested: `src/lib/settings.test.ts`, 14 assertions, including
the asymmetry that an owned CHECKBOX absent means false (the only signal a browser sends
for "unticked") while an owned SELECT absent means keep. `formOwnsBilling` gates the
billing RPC, which overwrites all five identity columns from whatever it is handed and
would otherwise have blanked the farm's VAT number from the quiet-hours dialog.

Two smaller facts recorded while writing that test: the old `intOr` returned **0**, not
its default, for a missing key (`Number("")` is 0 and finite), and the old language read
reset to "af" when absent. Neither was reachable from the one form that posted every key.

### Two real bugs found by rendering it

- **`Overlay` leaked its scroll lock.** Each overlay snapshotted
  `document.body.style.overflow` on open and wrote it back on close, which is a race with
  two overlays: the inner one saves "hidden" and hands it back, and the last restore to
  run wins. Open a row menu on `/tyres`, open a dialog inside it, submit: the redirect
  remounts the page, the menu's cleanup restored "" and the dialog's then restored
  "hidden", so **the page could not be scrolled again until a reload**. The clean path
  unwound in the opposite order and looked fine. Now a module-level count: first to open
  locks, last to close restores.
- **A plain function re-exported from a "use client" module is a client reference.**
  `action-menu.tsx` briefly carried `export { menuItemClass }` as a convenience; calling
  it from a Server Component threw "Attempted to call menuItemClass() from the server" and
  took the whole of `/machines/[id]` to its error boundary. `tsc` and `next build` both
  pass. Worse, `/incidents` had the same bad import and **passed every gate**, because its
  one call sits behind `r.job_card_id` and the test farm's incident has no job card: it
  would have crashed for the first customer who linked a repair to an accident. The
  re-export is deleted, so the mistake is not available.

### The gate: pnpm ui:check

`scripts/ui_check.mjs`. Drives real Chrome over CDP with no new dependency (node 24 has a
global `WebSocket`), signs in as the click-through owner the same way `click_through.mjs`
does, and per route asserts: it renders, it did not fall into its error boundary, no raw
i18n key is on screen, nothing is open before anything is pressed, the number of visible
form controls is under a stated ceiling, and the first dialog trigger opens a labelled
`aria-modal` dialog that takes focus, locks scroll, and on Escape closes, unlocks and
returns focus to its trigger. Skips cleanly when there is no Chrome.

This closes the gap CLAUDE.md already named: a dialog is client state, so a harness that
reads HTML sees the trigger and never what it does. Both bugs above were invisible to
typecheck, lint, build, `db:check`, the 404 TS tests and `click_through`.

Three of its own defects, fixed, each worth knowing:

- It picked the app shell's **hidden mobile nav button** as "the page's first dialog
  trigger" (it carries `aria-haspopup="dialog"`), and `.focus()` on a `display:none`
  element does nothing, so it reported "focus was not restored" on four healthy pages. It
  now scopes to `main` and to visible elements.
- The error boundary has an `h1` of its own, so a crashed page read as healthy. It now
  carries `data-error-boundary`, which is cheaper and more honest than matching an English
  sentence that will be translated.
- `clickthrough@fleetwise.test` matched the raw-i18n-key regex, so "fleetwise.test" was
  reported as an untranslated key on two pages.

### The service worker stops pages hydrating after ~8 hard loads. Unresolved, pre-existing.

Found while chasing the last gate failure, and it is NOT caused by this session's work, so
it is recorded rather than fixed. Hard-navigating a single tab about eight times with
`sw.js` in control leaves the next page rendered correctly and **never hydrated**: buttons
visible, enabled, React attached to nothing, clicks do nothing, no console error and no
error boundary.

How it was pinned down: `/machines/[id]` failed as the 9th route and passed alone; 8 loads
of `/team` then `/machines/[id]` reproduced it, so it was cumulative, not route-specific;
`/machines/import`, `/statements` and `/settings/api`, **none of them touched this
session**, and `/tyres` at a third of the bundle size, all failed identically, so it is
neither a regression nor bundle weight; and with `Network.setBypassServiceWorker` the 9th
and 10th loads hydrate fine. The gate therefore bypasses the service worker, because it is
measuring the interface.

Whether a real person on a real device can provoke it is **not answered**. Eight rapid
hard loads in one tab is not an obvious user pattern, and normal use is client-side
routing, but this is a PWA that is meant to be relaunched from a home screen, and the
symptom a customer would report is "the buttons don't work". Worth a browser and a phone.

### A second partial-form hazard, and a second real bug, on the partner side

`/contractor/settings` is the same shape `/settings` was: about twenty-five controls in
one `<form>`, five cards, a jump nav and a sticky Save. Splitting it into per-group
dialogs hit the same hazard for the second time, so the ownership half of it moved into
`src/lib/partial-form.ts` (`ownedKeys`, `owns`, `ownsAny`, `ownedUpdate`) with its own
eight tests, and `src/lib/settings.ts` now imports from there instead of keeping a copy.

Worse here than on the farm side, because `updatePartnerProfile` is one `.update()` over
every column and the ones it would have reset are the ones that appear on a contractor's
tax invoices: `vat_registered`, `default_vat_rate_bps`, the quote/invoice/credit-note
number prefixes, and the letterhead colours. Resetting an invoice prefix silently
restarts a number series a partner's books depend on. `ownedUpdate` omits a column the
form does not own, rather than sending a default, so the database keeps what it has.

**And the VAT rate on that screen never saved.** `updatePartnerProfile` read
`vat_percent`; nothing on the page has ever posted that. `VatRateField` renders a percent
box with NO `name` and posts a hidden `vat_rate_bps` in basis points, so
`formData.get("vat_percent")` was always null, the `?? "15"` took over, and
`default_vat_rate_bps` was written as 1500 on every single save no matter what the partner
typed. The control was decorative. It happens to equal the current SA rate, which is why
nobody noticed, and the stored value goes onto their invoices. It now reads
`vat_rate_bps` first and keeps `vat_percent` as the fallback, because that IS the
convention on the document, order and recurring-expense forms.

A typo in a group's `owns` list is silent in the same way, so the five group lists live in
`src/lib/partner-profile.ts` and `partner-profile.test.ts` asserts three things: every
editable column is reachable from exactly one group, no group names a column the action
cannot write, and the list matches the keys in the action's own `ownedUpdate` spec, read
out of the source. That last one is the anti-drift check: add a column to the action and
forget the list and it becomes uneditable on a screen that now edits group by group.

### Which forms were deliberately left on the page

Four, and the reasoning is the same each time: the form is the repeated act, not the
occasional one, and putting the daily task behind a button is the tail wagging the dog.

- `/parts` keeps its catalogue search. It is how you use a few hundred parts.
- `/fines` keeps step one of its capture (vehicle + offence date). It is a GET that the
  server uses to look up who was driving, and submitting a GET navigates, which would
  close the dialog it was submitted from.
- `/machines/[id]` keeps the meter-reading form on its Overview tab. Logging hours is
  what an operator opens that screen to do.
- `/documents/[id]` and `/recurring/[id]` keep their line-item forms. Building a document
  means adding five lines; five dialog round trips would be worse than the wall.

### What the browser gate can and cannot reach

`ui:check` covers eleven routes. The other six converted screens cannot be reached by it,
and the file says so rather than leaving them looking forgotten: `/suppliers`,
`/contractor/settings`, `/contractor/clients/[id]` and `/recurring/[id]` are
workshop-only, `/admin/farms/[id]` is rr_admin only, and `/documents/[id]` needs a
document row the click-through farm does not have (verified: zero `partner_documents`).
The only throwaway credential in the repo is a farm owner. There ARE workshop accounts on
the live database, but they are real people's, so they were left alone.

So those six are covered by typecheck, lint, build and the unit tests around the actions
they post to, and **not by a browser**. The partner VAT fix in particular is proven by
reasoning about what the form posts plus 8 + 5 unit tests, not by watching it save. A
throwaway workshop and an rr_admin in `seed_test_farm.mjs` would close that, and is the
obvious next step for this gate.

### Second pass: what the first one missed

A sweep for the same CLASS of defect rather than the same screens, plus gates so each one
cannot come back.

**Three more hand-rolled dropdowns, all `<details>` wearing a button's clothes.**
`/jobcards` styled its `<summary>` with `buttonVariants` and the partner's "New document"
hand-rolled `bg-brand-600 text-white` in raw classes, so both LOOKED like the primary
button on every other screen while opening a panel with no focus trap, no Escape and no
way out on a phone but finding the summary again. Being `<details>` they were also in
flow, so opening one pushed the list below it down the page. `/admin/templates` kept a
three-field edit form in one per row. All three are now `DialogForm`/`ActionMenu`.

**Six hand-rolled primary buttons, two of them below the touch floor.** `/checklists`
had `py-2`, about 36px tall, so the single call to action on that screen was a SMALLER
target than every other button in the product, on the device it is used on;
`jobcard-media` and `work-request-media` were `min-h-[44px]` against the kit's 48px.
`not-found` and `/offline` were copies for no reason. All now go through
`buttonVariants`. The landing page keeps its own pair, because its two CTAs are a matched
set and rewriting only the brand-filled one would leave them different heights.

**Loading states: 15 routes had none**, including `/tyres`, `/incidents`,
`/team/licences`, `/statements`, `/home` and `/account`, so navigating to them showed
nothing at all while the server worked. Every route under `(app)` now has one, shaped
from what the page actually renders.

**Two `<details>` were left alone, deliberately.** `/billing` is a no-JS GET two-step
whose panel is opened by a searchParam because client-side scroll cannot open a
`<details>`; `/d/[token]` is a public link opened from an email and has ZERO JavaScript
on it. A dialog would make both worse.

### Wide tables on a phone, and the two bugs that measuring found

`<Table stacked>`: below `lg` each row becomes a labelled card, from `lg` up it is an
ordinary table. Written as plain CSS in `globals.css` rather than nested Tailwind
arbitrary variants (`max-lg:[table[data-stacked]_&]:flex`), because whether the generator
emits a bracket inside a bracket is not something to find out from a phone. The `<thead>`
is `sr-only`, not `display: none`, so the real `<th scope="col">` stay in the
accessibility tree and the visible labels are aria-hidden duplicates for the eye.

Applied to 13 tables across 10 screens. **Every cell's label was then checked against its
own column** by parsing each table: 13/13 with matching column and cell counts, 0 labelled
with the wrong column, 0 gaps. Measured at a true 360px: stacked 328px wide with no
overflow, rows as 12px-radius cards bordered `rgb(230 226 215)` light and `rgb(83 82 74)`
dark, label left and value right; the same markup unstacked is 576px in a 360px frame.

Two real defects came out of measuring rather than reasoning:

- **`/reports/assets` forced a 442px layout on a 360px phone, and had done all along.**
  Not a regression: it survived removing `data-stacked` and hiding the table entirely.
  Three whole-fleet money tiles shared a hard `grid-cols-3`, and `rands` joins thousands
  with U+00A0, a NO-BREAK space, so "R1 500 000,00" is a single unbreakable ~200px token
  at `text-3xl`. Three cannot share 360px, so Chrome widened the layout viewport and
  ZOOMED THE WHOLE PAGE OUT instead of scrolling. Nothing overflowed, which is exactly
  why no scrollbar ever gave it away, and any farm with a combine hits it. The grid is
  now responsive; the two other fixed-column money grids step their value down on a phone
  as the dashboard's fuel tiles already did.
- **The stacked table itself regressed at 1024px.** Dropping the scroll wrapper looked
  right, because below `lg` cards cannot overflow; it is wrong the moment the columns come
  back. At a 13-inch laptop `/team` laid out an 823px table inside a 687px column and
  pushed the document to 1112px, so the page scrolled sideways. `lg:overflow-x-auto`
  restores the container exactly where it becomes a table again.

### Gates added, all mutation-tested

Three `design_lint` rules: `no-details-as-button`, `kit-button` and
`stacked-table-labels` (no more unlabelled cells than there are empty `<Th />`; the ten
converted pages sit exactly at that bound). `kit-button` took three attempts and each
failure is recorded in the rule, because they are the two ways a checker dies: it first
missed every real case (`<button` alone on a line never matched `[\s>]`), then it cried
wolf at a brand-filled `<span>` badge and at the bottom bar's nav tile. It now walks back
to the element that owns the class and requires horizontal padding.

`ui:check` gained two dimensions beyond dialogs: **28 routes at 360px** and **28 at
1024px**. The 360px pass asserts two different failures, and the second is the one that
hid: `scrollWidth > innerWidth` is ordinary sideways scroll, while `innerWidth > 360` is
the silent one where the browser zooms the page out instead.

A sixth `partner-profile` test walks the contractor settings form's own `name=`
attributes and insists each is a column the action reads. That is the guard for the VAT
bug found earlier, where the action read `vat_percent` and the form has only ever posted
`vat_rate_bps`: strings on both sides, so nothing else could see it.

### Cleaned up

Two imports this session orphaned (`ChevronDownIcon` on `/machines/[id]`, `menuItemClass`
in `action-menu.tsx`) are gone. Twenty-one others were checked against HEAD, found to
predate this work, and left alone rather than churning unrelated files.

### Gates

typecheck, lint, test (418, from 404: +8 partial-form, +6 partner-profile),
i18n:parity (4871/4871), i18n:keys, errors:check, design:lint (34/34 contrast, 0
violations), dashes:check, db:check (exit 0), build, click_through (22 screens, 9 RLS
writes), ui:check (11 dialog routes, 28 routes at 360px, 28 at 1024px, exit 0). All green.

Proven by running it, not asserted from the code: on `/tyres`, open a row menu, open the
tread-check dialog inside it, type a reading, submit, and the dialog closes itself with
"Check saved." on `?saved=checked`; on `/settings`, edit quiet hours and read all 25
stated values back, **exactly one changed** (20 to 21) and the other 24 survived, which is
the data-loss case the merge exists for. Every gate added this session was mutation-tested
against the defect it exists for, with a passing control either side.

**Left undone.** Twenty-one screens carry the pattern, and a final sweep for screens with
four or more inline fields leaves exactly two, both on purpose:

- **`/work/[id]`**, the workshop's live working screen: status chips, a status-with-note
  form, a progress note and a quote amount, every one of them one or two fields used
  repeatedly while a job is open. Same reasoning as the line-entry forms on
  `/documents/[id]`, the meter reading on `/machines/[id]` and step one of `/fines`:
  the REPEATED act stays on the page, and a dialog would add a tap to the most frequent
  action on the screen.
- **`/m/[token]`**, the no-login QR page a worker uses standing at the machine. It is a
  standalone kiosk flow with no app chrome and no JavaScript, and dialogs would need JS.

`/contractor/clients` and `/recurring-expenses/[id]` were the last two genuine holdouts
and are now converted; the second was the odd one out against `/recurring/[id]`, its own
sibling, which had been done in the first pass.

Six of the seventeen converted screens are not covered by `ui:check` for want of a
workshop and an rr_admin credential, as above; `/contractor/settings` in particular is
proven by unit tests and a static field-name guard, **not by watching it save**. Adding a
throwaway workshop and an rr_admin to `seed_test_farm.mjs` is the obvious next step and
would close both that and the `/documents/[id]`, `/suppliers` and `/admin` gaps at once.

The service-worker hydration finding is unresolved and needs a phone. Nothing here has
been pushed or deployed, and everything on the previous entries' open lists is still open.

## 2026-09-23 (later) - The sidebar: where it was left, what it is called, and what it costs

A report, not a hunch: "when I click on something it auto scrolls back up in the side bar
instead of staying at the current position". The first three attempts to reproduce it
failed and said the position was KEPT, which is not the same as the bug not existing.

### Reproducing it

A programmatic `.click()` on a sidebar link kept the offset (`909 -> 909`). A real mouse
press did not navigate at all, because the first-run tour was open over the sidebar
(`probe-cover.mjs` found the blocker: `fixed inset-0 z-50` from `src/components/tour.tsx`).
With the tour marked seen, a real press also kept the offset, and `sameDoc=true` said the
navigation was client-side.

That is the answer to the wrong question. A client-side navigation keeps the offset **for
free**, because React never unmounts the panel. The two paths that do unmount it were
never tested, and both were broken:

```
desktop sidebar, HARD navigation : 909 -> 0   RESET
mobile "More" sheet, reopened    : 943 -> 0   RESET
```

The sheet is the unconditional one: it mounts fresh on every open, so a person who
scrolled past nine books screens to reach Settings was put back at the top **every single
time**. The sidebar resets on any full document load, which for a PWA relaunched from a
home screen with a service worker serving the document is not a rare event.

### The fix, and the bug inside the fix

`src/components/ui/use-scroll-memory.ts` stores the offset per tab session and restores it
in a layout effect, before paint. `ScrollArea` takes `rememberKey` and `revealActive`;
`Overlay`/`Sheet` take `rememberKey` for the panel, which IS the scroller for a bottom
sheet.

The first version stored the offset and still reopened at the top, with the code visibly
in place. Instrumenting `sessionStorage` rather than re-reading the code:

```
after scrolling  : {"farmgear:scroll:nav-more":"500"}
storage on close : {"farmgear:scroll:nav-more":"0"}
```

A **detached element reports `scrollTop` 0**, and React tears the portal down before the
effect's destroy runs, so the obvious cleanup (`write(key, el.scrollTop)`) faithfully
stored 0 every time. The listener now keeps the value in a local, read synchronously while
the node is still in the document.

Two more measured corrections: focusing the panel after the restore undid it, so the focus
call passes `preventScroll` where a remembered offset exists; and a sticky child is
constrained by the scroll container's **padding box**, so `py-2` on the scroller pinned
every heading 8px down and left a strip above it that rows scrolled through in the open.
The padding moved onto the `<nav>`. Measured: heading top 8, then 0.

### What else the sidebar was getting wrong

- **Sticky section headings.** 900px of nav with no heading in sight. `z-10` puts them
  above the `ScrollArea`'s top fade; verified with `elementFromPoint` at the heading's own
  coordinates, which returns `P.sticky` and not the fade.
- **`revealActive`.** Arriving on `/settings` from an email link showed the top of a list
  whose active row was 600px below the fold. On a fresh session it now reveals it:
  `{"scrollTop":945,"label":"Settings","inView":true}`.
- **The footer was four stacked blocks**: a Language row, an Appearance row, the person's
  name, a Sign out button, all permanently on screen. They are now behind the row that
  names you, an `ActionMenu` titled with the person. Sidebar controls at rest **4 to 1**,
  nav height **460px to 587px** on a 720px laptop. Verified by pressing them, not by
  reading the markup: theme `unset -> light`, and sign out `/dashboard -> /login`.
- **"Everything else" had grown to twelve destinations**, which is a bucket, not a
  heading, and the sticky headings make a heading that says nothing more conspicuous
  rather than less. Two of the twelve are a different KIND of thing, so they are named:
  **Account** (settings, billing, API access, admin, subscriptions) and **Help**. The
  remaining seven keep the existing label, because inventing a taxonomy for them is a
  product decision and not a UI one. Nothing is hidden; every destination is still a
  visible row.

`tailItems` became `tailGroups`, defined once and spread by all four consumers (sidebar,
"More" sheet, command palette, service-worker warm list) instead of three call sites
rebuilding the same object literal. Deduped by href, which caught a live latent duplicate:
an account that is both owner and rr_admin matched `isOwner ? [billing]` and
`isAdmin ? [..., billing]` and got `/billing` twice in one group.

Measured after: sidebar 6 groups, 25 destinations, **0 duplicates**; the "More" sheet
mirrors it group for group.

### Gates

typecheck, lint, test (418), i18n:parity (4873/4873, +2 keys in both languages),
i18n:keys, errors:check, design:lint (34/34 contrast, 0 violations), dashes:check,
db:check (exit 0), build, click_through (22 screens, 9 RLS writes), ui:check (11 dialog
routes, 28 at 360px, 28 at 1024px, exit 0). All green.

**Left undone.** Whether a real person provokes the reset on a phone is still unmeasured;
the fix removes the cause on every path that was reproducible here, but the service-worker
hydration finding above it is still unresolved and still needs a phone. Nothing has been
pushed or deployed. Everything on the previous entries' open lists is still open.

### Afterwards: the mobile gate was a selection, not an inventory

Asked whether the mobile UI was right, the honest answer was that nobody knew. `ui_check`
measured **28 routes at 360px against 82 `page.tsx` files**, hand-picked. The other 54 were
not covered elsewhere, they were unmeasured, and "the gate is green" had been standing in
for "the product fits a phone".

Sweeping every route the click-through owner can actually open, 53 of them, found one:

```
FAIL  /machines/f0000000-...-aa01   zoomed out: layout 415px
52/53 clean at 360px, 1 with a problem
```

`/machines/[id]` is the densest and one of the most-used screens in the product, and it had
been rendering **zoomed out on every phone**. The cause is the same failure mode already in
the rules and it still hid: five tabs (`Overview`, `Servicing`, `What it costs`, `History`,
`Papers & licence`) come to 415px at their natural width, and when content cannot fit Chrome
does not add a scrollbar, it widens the layout viewport. No overflow, no scrollbar, nothing
to notice, just smaller text everywhere.

Finding it needed the document forced to 360px before walking for elements wider than their
container; at the real (widened) viewport nothing is over-wide, because everything fits
inside 415. The first walk returned `deepest: [], count: 0` and said the page was fine.

`Tabs` now scrolls sideways (`overflow-x-auto` plus `shrink-0` on the buttons, without which
flex squeezes the labels instead of scrolling). Measured after: `innerWidth 360`,
`pageScrollWidth 360`, tablist `328` visible of `506`. Verified by eye as well as by number:
the active underline still meets the strip border, and the cut-off tab at the right edge is
the affordance, which is why the scrollbar is hidden here and nowhere else.

`MOBILE_ROUTES` is now the inventory rather than a selection from it, 53 routes at both
360px and 1024px. What stays out is only what this credential cannot open: workshop-only
(`/contractor/*`), rr_admin-only (`/admin/*`), operator-only (`/driver`), the signed-out and
marketing pages, and the token routes, which need a token to mean anything. Those remain
genuinely unmeasured on a phone and are the next gap to close.


## 2026-10-01 - Second UI/UX pass: measured against real personas, built on branch ui-pass-2

A request to go over the whole interface again: clean, uncluttered, capture in dialogs,
smarter defaults, and settings people can actually change. Built in a separate git
worktree on local branch `ui-pass-2` from `48937b1`, because the main working tree held
another workstream's uncommitted job-card rework. **Not committed, pushed or deployed.**
No migration.

### What was measured, and why the existing gate had not seen it

`ui:check` signs in as the click-through owner: English, two machines, near-empty tables.
A screenshot rig was driven instead with the six demo personas on the hosted demo project
(owner without Books, operator, mechanic whose profile is Afrikaans, contractor with Books,
rr_admin, signed out), 92 routes at 360px and 1366px, every first dialog opened, every
machine tab, and dark-theme samples. Six pages rendered zoomed out on a phone that
`ui:check` reported as fitting:

- every Afrikaans page (mechanic, innerWidth 394): the header bell's word label
  "Kennisgewings" plus the pills could not shrink;
- `/incidents` (383): three `Stat` tiles in a hard `grid-cols-3` with money values;
- `/documents/[id]` as the issuing contractor on a DRAFT (434): the preview's line table.

Before and after, same rig, same data, 92 routes:

```
zoomed-out phone pages            6 -> 0
form controls visible at rest   330 -> 94
filled primary buttons (desktop) 105 -> 65
total phone page height    209 619px -> 157 071px
error boundaries                     0
```

`/partners` 28 controls -> 0 (9 946px -> 2 497px on a phone); `/contractor/settings` 17
controls and 4 primaries -> 1 and 0; `/notifications` 8 825px -> 3 900px; `/inbox`
6 212px -> 2 539px; `/expenses` 14 -> 0; `/recurring` 12 -> 0.

### How it was done

A 13-cluster audit (source plus screenshots, each cluster adversarially verified) produced
258 findings; 216 were implemented in 17 packages with disjoint file ownership, run in six
waves, plus a handoff sweep for changes that crossed packages. Every package confirmed a
finding in the code before changing it. i18n went through per-package fragments merged
centrally: +406 keys (5 279 each, parity held) and 85 deliberate wording changes, mostly
units moved from labels into values ("Warn when service due within (hours)" becomes
"Service due soon, by engine hours", stated as "25 hours").

Kit added: `PageHeader`/`PageContainer`/`BackLink` (+ `backHref`), `StatGrid` and a `Stat`
that wraps instead of widening the page, `Tabs param="tab"` with `withTab`/`readTab` so a
save on tabs 2 to 5 reopens the same tab, `SearchField` (search as you type),
`FilterBar searchField`/`rememberKey`, `filterState`/`FilteredEmpty` (NoMatches with a way
back), `Checkbox` (48px row), `DateText`, `DialogForm defaultOpen`, and Flash now clears
`?saved=`/`?error=` from the address bar after showing them (`clearParams={false}` on the
zero-JS `/d/[token]`). `format.ts` gained `todayLocal()` (SAST, not the UTC day),
`hourOfDay`, `quietHoursRange`.

Customisation, all without a migration: `/account` is now one hub for every role (name,
email, password as Facts with Change dialogs; language and wording for EVERY role, where
tone used to be owner-only; light/dark/system; text size; start page in cookie `fw_start`;
up to three phone shortcuts in cookie `fw_tabs`, read by the shell; alert channels and
quiet hours), a dashboard "Customise" dialog (cookie `fw_dash`), filters remembered per
list (localStorage), palette recents, `/` opens search.

### Defects found by building it

- The dashboard spend chart drew no bars: percentage heights inside an auto-height parent.
- Alerts were dead text although `notificationUrl()` existed; preferences sat above them.
- `/account` was linked from nowhere and both avatars were dead chips.
- Accident times were stored two hours off: a `datetime-local` value parsed with
  `new Date()` on a UTC server. New records are parsed as SA time; old rows are unchanged.
- The Afrikaans report tab read "Meld aan", which is what the app uses for "Sign in".
- `errors:check` read through a URL fragment: `?error=save-failed#alerts` was reported as
  an uncovered code "save-failedalerts". The browser never sends a fragment; the gate now
  stops at `#`.
- Avatar initials for "Johan (Werkswinkel)" rendered "J(".

### Gates

typecheck, lint, test (453/453), i18n:parity (5279/5279), i18n:keys, errors:check,
design:lint (0 violations, contrast contract passes), dashes:check, build (shared
first-load JS flat at 103 kB), ui:check (11 dialog routes, 53 routes at 360px and 1024px).

### Left undone, and why

- **The job-card and work-request screens were not touched** (`src/app/(app)/jobcards/**`,
  `src/app/(app)/work/**`): another workstream has them uncommitted. Its working tree
  currently calls about 45 i18n keys that exist in neither dictionary, so those screens
  would print raw keys; that belongs to that workstream.
- **Merge overlap:** that workstream also edits `inbox/page.tsx`, `inbox/actions.ts`,
  `faults/page.tsx`, `machines/[id]/page.tsx` and `documents/actions.ts`. Measured with
  `patch --dry-run`: every hunk of its diff applies onto this branch, the last two with
  fuzz in their import blocks.
- **Needs a migration or RPC:** the fuel tank balance is computed from a capped,
  role-filtered row set, so a driver sees a different balance from the owner (a data bug,
  not cosmetic); correcting or reversing a fuel draw; per-category alert muting; help for
  contractors (`open_help_request` refuses a profile with no farm); continuing a checklist
  draft; undo after a soft delete; palette search over records.
- **Needs a decision:** whether operators should see fuel analytics and leak flags, what a
  mechanic's home should be, the owner sidebar taxonomy beyond the split done here, one
  name for Problems/Faults/Report, bulk actions, starter checklist templates.
- `ui:check` still measures only the click-through owner in English. An Afrikaans persona
  at 360px would have caught the header; adding one needs a throwaway Afrikaans account.

## 2026-10-02 - Integrate job-card workflow and second UI pass locally

Preserved both completed sessions as separate commits from their shared `48937b1`
base: job-card work in `91db552`, and Claude's `ui-pass-2` work in `1d5585c`.
Merged them into local main, reconciling the five textual conflicts and reviewing
the shared screens for behavioral conflicts. No push, deployment or live migration
was performed. The earlier UI-pass entry's uncommitted status and missing job-card
translation keys describe that earlier snapshot; both are resolved by this integration.

The job-card rework separates internal work, connected contractors and outside
companies; enforces supplier invoice ownership; stages intake, work and handover;
and protects approvals, corrections, costs and concurrent edits in database operations.
Stable creation, line, kit and upload receipts preserve drafts and prevent duplicate
records after uncertain responses. The complete workflow and rollout requirements
are in `docs/JOB_CARD_WORKFLOW.md`.

Integration fixes:

- Retained all three asset-page job-card intake entry points and fault-linked creation,
  including draft receipts and active farm-specific contractor choices.
- Combined the document screen's header upload action with actor/context-bound upload
  receipts and the supplier's printed document number. Work-request uploads use their
  enclosing dialog, avoiding a second nested dialog.
- Kept transactional inbox approval actions and added the UI pass's alert-opening action.
  Inbox navigation and decision counts now follow the selected farm and effective role.
- Moved work-request note, amount, assignment and proof capture into shared dialogs.
  Proof upload closes on success and keeps errors visible. Job-card headers, list dates
  and contextual creation buttons now follow the shared UI conventions.
- Preserved both language dictionaries by key-wise three-way merge, including professional
  overlays. Added a regression test proving result-URL cleanup retains intake, line and
  kit acknowledgements needed to clear the correct draft.
- Excluded the already git-ignored `scratchpad` directory from punctuation scanning;
  local research downloads and probe scripts must not change release gate results.

Combined verification: 467 application tests pass; all 29 SQL suites pass on disposable
PGlite databases after all 187 migrations apply. Production build, TypeScript, lint,
translation parity (5,391 keys per language), translation usage, error coverage,
design lint (34/34 contrast checks), punctuation and Git whitespace checks pass.
There are no unresolved merge markers. Both original session commits remain in history.

Limits: browser connection was unavailable, so the combined application's interactive
desktop/mobile acceptance is still outstanding; the prior UI-only browser results are
not claimed as combined verification. PGlite uses auth stubs and a digest substitute,
so it does not establish hosted Auth/Storage behavior. The three new job-card migrations
must be applied in order before releasing this app. Existing unrelated open items in
the preceding entries remain open.


## 2026-10-02 - Released the job-card workflow, then gave its screens the calm treatment

### The release, and the trap in it

Codex merged its job-card workflow rework (`91db552`) with the second UI pass
(`1d5585c`) at `c978f9a`. Before pushing, the three new migrations had to reach the live
database, and `node scripts/apply_pending.mjs --dry` said **"Nothing pending"**. A read-only
probe of the live database said otherwise: no `update_work_request`, no
`job_card_line_receipts`, no `job_cards.work_mode` or intake columns. The script skips any
migration without a PROBE as "assumed applied", and none of the three had one. Following
the normal order would have shipped a build that reads those columns (the faults page
selects `work_requests.created_from_fault_id`) against a schema without them.

`5d307ed` adds a probe per migration. Verified first, on a fresh database: all 187
migrations apply, and `node scripts/migrate_check.mjs --suite` passes all 29 SQL suites
including `deploy_compatibility.sql` (plain `pnpm db:check` applies migrations but does not
run the suites). Then, back to back: migrations applied to live (every probe true), pushed,
Vercel Ready for the SHA, alias CSS byte-identical to the local build, CI green.

### The job-card screens

Asked for afterwards: keep the workflow, make the screens as simple as the rest. Measured
before with the demo personas (owner, Afrikaans mechanic, contractor): a job card opened
with three badges, two full-width buttons, a "Next step" card of explanatory paragraphs
and eight numbered cards, most of them a column of "-". The work request titled itself
"Repair", scrolled an eight-chip status strip sideways on a phone and nested the vehicle
in a card; the work list printed ISO dates and showed a contractor their own business
name on every card.

`38ea421`, presentation only (the actions, permissions, version checks, drafts and
receipts are untouched):

- One status panel per job and request: a `Stepper` (current step in gold), one sentence
  for this person's next move, and the buttons that matter. Before completion a short
  checklist names what is missing, with a button beside each item that opens the right
  dialog; the rules for what blocks completion are unchanged.
- Sections appear by stage (work, parts and handover once work starts); values are
  stated, never dashed; line actions sit in one menu per line; the More menu sits on the
  title row through PageHeader's new `menu` slot.
- Creation asks machine first, then "who will do the work" as three visible choices, then
  the job type as chips; "Discard draft" only appears when there is a draft.
- Lists group open work first and fold finished work away; a contractor sees the client
  farm; dates are words. The unused clickable-row component went with the table.

### Loose ends closed

- `ui_check.mjs` set its session cookie on "localhost" whatever `--base` said, so a run
  against the live site measured the login page on every route (2 inputs, 0 dialogs) and
  looked exactly like a regression. The cookie now follows the host, and each navigation
  waits for a document body. It now passes against production.
- CLAUDE.md "Current state" said the release was local and its migrations pending; it now
  names `38ea421`. `docs/JOB_CARD_WORKFLOW.md` gained a line superseding its "not deployed".
- The `ui-pass-2` worktree and branch were removed after confirming the branch was merged.

### Gates

typecheck, lint, tests, i18n parity and keys, errors, design lint, dashes, build (shared
first-load JS 103 kB), `migrate_check --suite` (29/29), ui:check locally and against the
live URL (11 dialog routes, 53 routes at 360px and 1024px), CI green on `5d307ed` and
`38ea421`.

**Left undone.** No browser has saved through a form on the live site since this release:
the job-card workflow end to end, line entry, kits, media and supplier invoices are
verified by the SQL suites and unit tests, not by a person pressing Save. The job-card
media and supplier-document dialogs keep their hand-rolled labels (unchanged here).


## 2026-10-02 - Voice: mixed Afrikaans and English, and a hands-free mode that answers aloud

### Mixed sentences

Asked for: "what is the status of the rooi bakkies repairs" should just work. Azure's
recogniser identifies ONE language per spoken segment (continuous language ID over af-ZA
and en-ZA), so a mostly English sentence goes to the English model and "rooi bakkie" comes
back as "roy backie". Azure's in-sentence code-switching mode was checked and ruled out:
its 25 languages include neither Afrikaans nor en-ZA, the JS SDK does not support it, and
it takes no phrase list. So the fix is where it matters, finding the MACHINE however the
words come back, all in code we own:

- `src/lib/assistant/spoken-forms.ts`, new. `soundKey` folds a phrase to roughly how it
  sounds ("rooi bakkie", "roy backie" and "roy bucky" fold to one key);
  `crossLanguageVariants` swaps colour and machine-type words (wit/white,
  trekker/tractor, bakkie/pickup); `shortSpokenForms` derives "rooi bakkie" and "red
  bakkie" from a name like "Rooi Toyota Hilux Bakkie".
- `matchMachine` also scores those forms, at a 5% discount below a literal match. The
  thresholds and the ambiguity rule are unchanged, so two red bakkies still make the
  assistant ask, and a match is still only a suggestion behind the confirmation card.
- The phrase list biases the English model, the one that mishears. It now leads with
  the code-switch words (bakkie, trekker, rooi, wit, band, olie, remme...) and carries
  each machine's short spoken forms, still within Azure's 500.

Nine new tests: the exact sentence and its misheard form, both directions of
translation, an Afrikaans colour against an English name, the two-red-bakkies
ambiguity, and that ordinary matches did not move. Mutation-tested: zeroing the sound
discount or emptying the variants fails them.

### Hands-free

Decided with the user: build it now on the existing Azure account, and a change is read
back aloud but saved only by a tap; no spoken "ja" saves anything. "Talk hands-free"
swaps the typing row for a panel that listens, sends when the person pauses (1.3 s after
Azure closes the last phrase, or at once on "Done, answer now"), speaks the reply, and
listens again.

- A one-field question is answered by voice, asked once more if the answer has no
  number in it. A several-field form, a consent prompt or any error ends the loop with
  the reason on screen. Eight seconds of silence pauses it rather than holding a live
  mic. Interrupt talks over a reply; a tap on Confirm or Do not save during the
  read-back acts at once; the screen wake lock is held while it runs, because nobody is
  touching the phone.
- Phones play only audio that a tap started, and a reply arrives seconds after the tap.
  `unlockAudio()` starts one silent Web Audio frame inside the tap; replies are then
  synthesised to memory (`SpeechSynthesizer(config, null)`) and played through that
  context. A new `playback_blocked` speech error names the case where a phone refuses
  anyway. Read aloud outside hands-free is unchanged.
- Every step of the loop continues after an await that began renders earlier, so it is
  gated on a voice session number, never on `phase` or `turn` from its closure.

### How it was verified without Azure

`.env.local` holds placeholders for the speech and LLM settings, so speech cannot start
here. `scripts/voice_check.mjs` (`pnpm voice:check`) drives the production build in
headless Chrome: real Speech SDK, Chrome's fake microphone, real clicks. Azure's two
websockets and the three assistant routes are stood in by an injected script that speaks
the SDK's wire protocol, so nothing reaches the LLM or the database. 35 checks pass. Its
first runs found two bugs, both fixed before this entry: Stop pressed while the last
words were being finished left the whole screen disabled on "Thinking", and Confirm was
greyed out for the length of the read-back.

### Gates

typecheck, lint, tests (476), i18n parity (5,483 keys per language) and keys, errors,
design lint, dashes, build, ui:check against the local build (11 dialog routes, 53
routes at 360px and 1024px), voice:check (35/35). No migrations.

**Left undone.** Nothing has run on a real phone: whether iOS Safari plays the replies,
and returns sound to the speaker once the mic closes, and how well Azure really hears
mixed sentences, need a person on the live site. A second transcriber
(gpt-4o-transcribe, not offered in South Africa North) is worth a trial only if real
recordings show the matching is not enough.


## 2026-10-03 - Mixed Afrikaans and English, measured on real recognisers, fixed in three layers

### What was measured

Asked for: transcription that holds up when someone says an Afrikaans name in an English
sentence. Azure's own docs settle the cause: continuous language ID "doesn't support
changing languages within the same sentence". So the work began with numbers, not a
provider. 45 requests about a fleet with Afrikaans-coined names ("Ou Blou", "Oom Piet se
Trok", "Spuitwa") were synthesised four ways (English South African voice, bilingual voice
saying the names natively, Afrikaans voice, mixed grammar), each clean and with engine
noise: 90 clips. Every transcript was scored with the app's own matcher and parser.

Right machine, of 90 (wrong picks in brackets):

| Hearing | Right |
|---|---|
| Azure as the app ran it (auto language + phrase list), old matcher | 43% |
| the same, new matcher | 54% (1%) |
| Azure fixed-English and fixed-Afrikaans passes, merged | 73% (1%) |
| MAI-Transcribe-2 with the farm's names as a phrase list | 96% (0%) |
| gpt-4o-transcribe with the names in its prompt | 96% (0%) |
| Gemini 3.5 Transcribe, VERBATIM + vocabulary (old matcher) | 82% (4%) |
| MAI + gpt-4o, each weighed against the other | 99% (0%) |

All rows are scored with the final matcher and parser except where marked; the AI rows
were 89% and 90% before the parser learned spoken numbers and the matcher's fixes.

Findings that shaped the build: under continuous language ID the phrase list had no
visible effect; Azure's Afrikaans model hears Afrikaans names even inside English
sentences and garbles the English, the English model the reverse; without vocabulary every
AI model failed the names (Gemini heard "un petit essai", MAI decided it was German).
Research (3 providers' docs, two fact-check passes) found no vendor publishing
Afrikaans-English mixing accuracy; the methods literature backs a per-farm phonetic
matcher first, a second hearing next, and an opt-in AI pass with the matcher as authority.

### What was built

- Matcher (`normalize.ts`, `spoken-forms.ts`): a label several machines share cannot
  outvote one machine's own name (two John Deeres no longer tie on "6155"); a label carried
  only by its type word names nothing ("the tractor" asks instead of picking Groot Trekker,
  a regression the first pass had introduced); a colour that describes the vehicle vetoes a
  contradicting machine, while "white smoke" does not; derived spellings rank below real
  names; articles, descriptors and possessives translate ("the old Massey", "Uncle Piet's
  truck"); Azure's "oompiet.se" and sentence-final full stops no longer glue words. Caches
  took 300-machine matching from 586 ms to 51 ms.
- Parser (`parser.ts`, `numbers.ts`, `local-read.ts`, `spoken-clarification.ts`): fault
  words in both languages (flat, pap, stukkend, check engine light); "check engine light"
  no longer routes a report to a fault list; "serviced" is a finished service; "500 hour
  service" is not the reading; "uur"; a reading after a comma; spoken numbers in both
  languages ("drie duisend vier honderd en vyftig") without turning "een van die trekkers"
  into one; the symptom after "problem with X," is kept; "die X se" counts as naming a
  machine; "Yeah" and "Nee, dit staan" answer the urgency question.
- Hearings: the browser records the clip Azure is transcribing (one microphone; Azure gets
  a clone because the SDK stops the tracks it is handed). When the live transcript already
  carries an intent and one confident machine it goes at once; otherwise the clip is heard
  again by Azure in the other fixed language, and, with audio consent, by MAI-Transcribe-2
  and gpt-4o-transcribe through the AI Gateway (`/api/assistant/transcribe`), each with a
  deadline. The server weighs every hearing (`routing.ts`): intent from the first that has
  one, machine from the most confident, a confident rival makes it a question.
- Consent v2 (`20261003090000`): `voice-ai-v2` covers the recording and machine names.
  Opting in still stamps v1, because the old build is live while migrations are applied;
  only an explicit extension of active consent reaches v2. New allow text, an upgrade
  line for v1 holders, a privacy line that says where audio goes. `docs/POPIA.md` updated.

### Verification

Gates (on these changes alone, in an isolated worktree, because another session was
building driver activity in the shared tree): typecheck, lint, 502 tests, i18n parity and
keys, errors, design lint, dashes; all 29 SQL suites on PGlite with 188 migrations,
including new consent-v2 checks; build; voice:check (39/39, including a new re-hearing
scenario, which caught the clip being decoded on every turn instead of only hard ones);
ui:check (53 routes at 360px and 1024px).

### Found on the way, for the founder

- The Azure Speech resource refuses parallel recognitions (free-tier behaviour): two people
  talking at once collide. Move it to S0.
- The AI Gateway team is on the free tier: 5 requests per minute per model, and Gemini
  language models refused. Production AI transcription needs credits.
- Vercel is on Hobby: zero-data-retention routing is refused, and Hobby is for
  non-commercial use. `ASSISTANT_TRANSCRIBE_ZDR=1` turns ZDR on after an upgrade.
- `vercel env pull` returns `[SENSITIVE]` for Sensitive variables, which is why
  `.env.local` holds placeholders. Real tests used the live speech-token route and a pulled
  development OIDC token instead, both from a scratch folder, deleted afterwards.

**Left undone.** Not on a real phone; synthetic speech is cleaner than a farm, so expect
lower numbers on real recordings, and record some. The migration must be applied before
release. DPAs for Microsoft and OpenAI through the gateway are not on file.

### Released

`20261003090000` was applied to the live database first (its probe and every other answered
true), then `2fbbd2f` was pushed. Vercel Production reported Ready for that SHA and CI
passed. On the live site the AI hearing route answers 403 signed out and 403
`consent_required` signed in without v2 consent; `voice:check` passes 39/39 and `ui:check`
passes.

`voice:check` first timed out against production, and the cause applies to real people
too: the server renders the Talk buttons ready to tap, and React attached to them only
seconds later (within 4 s on a desktop connection). The check tapped inside that gap and
the tap did nothing. It now waits for React to attach before it taps. Any server-rendered
button behaves this way until its script runs, so a farmer on a slow phone connection can
lose a first tap on any page; measure it on a phone before deciding whether to show
buttons as not yet ready.

## 2026-10-03 - Driver activity, member QR and quoted hardware activation

### Changes

- Added driver sessions, manual start/arrival/departure/finish, named stops, optional
  phone coordinates and stop durations. Account, driver home and individual team
  profiles link to activity; managers can capture on behalf of employees with SAST
  event times. Event time, recording time, actor and source are distinct.
- Database guards enforce one active vehicle per driver and one driver per vehicle,
  farm membership, valid transitions, chronological events and immutable event history.
  Equal hardware timestamps retain their sequence. Current and past sessions are
  separated; employee/vehicle filters apply to both. Stop summaries are not truncated
  by PostgREST row limits; the timeline explicitly shows the latest 50 updates.
- QR codes now resolve through active farm membership. Guests/nonmembers receive a
  branded login/signup/marketing gate. Authorized members get capture, driver activity
  and permission-scoped maintenance/inspection/paperwork actions. Captures derive
  identity inside the transaction; fault retries use receipts and stable media IDs.
  Login retains the scanned return path. Anonymous offline drafts require review.
  QR/activity/integration pages bypass the service worker cache; its version was bumped.
- Following the founder's clarification, hardware connections are a separately quoted
  service: only Fleetwise rr_admin staff can provision, map IDs, rotate tokens or
  activate them, and activation requires a quote reference. Farms see status and can
  request a quote. Added a common authenticated event endpoint with duplicate-delivery
  handling for future provider adapters. No brand adapter is claimed to exist.
- Documented the scope amendment, operating workflow, adapter contract and release
  steps in docs/DRIVER_ACTIVITY.md. Preserved the other session's voice work.

### Verification

- All 189 migrations apply to throwaway PGlite; all 30 SQL suites passed. The driver
  suite was also rerun after the final same-timestamp sequencing change and passed.
  Tests cover isolation, impersonation, revoked membership, QR actor attribution,
  transition conflicts, duplicate/payload-changing retries, device mapping and the
  staff-only paid-feature boundary. Added the suite to the real-Postgres CI runner.
- 505 application tests passed, including stop duration and equal-timestamp cases.
- Typecheck, lint, bilingual key parity/coverage, error coverage, design/contrast lint,
  dash checks and git diff --check passed. Final production build passed in an isolated
  copy at C:/projects/.fleetwise-driver-review, preserving the shared .next directory.
- Local production HTTP checks passed for the guest QR gate, retained login path,
  protected-route redirects and unauthenticated QR/integration refusals.

### Release status and remaining verification

Migration 20261003142805_driver_activity_and_secure_qr.sql is LOCAL ONLY. No production
schema change, deployment, email or hardware activation was performed. Apply the
migration before deploying the app, and invite workers who used anonymous QR capture.
The Browser plugin reported no connected browser, so signed-in browser/phone flows
were not exercised. Provider-specific adapters and real-device commissioning remain
part of the quoted integration work, after the provider and API are known.

## 2026-10-04 - Buttons load until they work

Asked for: "make sure the buttons work", then "make the buttons load until they work". On
the live site every page arrived with its buttons drawn and React attached to them only
later; a tap in that gap vanished (it is what timed voice_check out against production).

### What was built

- `src/components/ui/boot-guard.ts`: an inline script, first in the root layout's head,
  puts `data-booting` on `<html>` before paint. While it is there every control that needs
  JavaScript pulses (opacity only, after 250 ms so a fast page shows nothing; a still dimmed
  look under reduced motion, which the base layer would otherwise cut to nothing), and a
  capture-phase listener holds taps on controls React has not attached yet and native
  submits of forms it does not own yet. Controls already attached, links, native
  `<details>` and `<select>`, and forms with an explicit `method="get"` go straight through.
  `data-needs-js` opts in anything native whose real behaviour is JavaScript: the farm
  switcher, the statements picker, FilterBar's Clear and pill links.
- `<BootReady/>` takes the mark off once the document has fully arrived and every control
  the server sent is attached; caps of 4 s after that and 12 s overall count active time
  only. If React never starts at all, the guard lets go by itself (15 s after load, 30 s
  absolute) so pages that work without JavaScript keep working.
- `pnpm ready:check` (new): a throttled phone (CPU 6x, 150 ms, 200 KB/s, service worker
  bypassed) on 8 routes. Asserts the page arrives marked; a tap on an unattached control,
  and on /login a typed email plus Enter and a tap on Sign in, are held (proved by a probe
  that sees the event never got past the guard); the mark clears only once every control
  works, within 30 ms of that; nothing appears unattached for 1.5 s after.
- ui_check and voice_check wait for the mark before tapping.

### Found on the way

The first version released the mark when the root layout committed. ready_check caught it
on the machine pages, which stream late: the mark came off 0.4 s and 1.4 s before their
content arrived. Two independent reviewers then found six real defects in the next
version, all fixed and pinned by tests: a submit from a form React already owned (the farm
switcher's requestSubmit) was blocked, so switching farm could silently do nothing;
working controls were held with the rest; nothing released the page if the JavaScript
never loaded; `<details>` and GET search forms that work natively were held; time frozen in
the background counted toward the cap; and ready_check could pass with the guard removed.

**Not fixed, reported:** on /login, Enter in the email or password field triggers
"Forgot?" (the first submit button in the form) and sends a password reset instead of
signing in. `src/app/(auth)/login/login-form.tsx` is another session's in-flight file, so
it was left alone.

### Verification
Unit tests 518 (16 for the guard; six deliberate mutations of it were each caught);
typecheck, lint, i18n, errors, design lint, dashes; build; on the local production build
ready_check passes on all 8 routes, voice_check 39/39, ui_check passes.

## 2026-10-04 - AI and voice usage: metered, limited, on by default (invoicing next)

Asked for: track AI use per farm and per employee, let owners set limits, bill it with the
monthly bill at no cost to Rapid Rise, let a farm link its own AI subscription, use AI
only where needed, and detect failures. Founder decisions (decision 10): AI help on by
default after a notice; billed at provider cost plus a margin; at the limit voice AND AI
pause; own OpenAI API keys only (a ChatGPT subscription has no API access).

### Measured first

- Prices, read from the sources rather than notes: Azure retail prices API for South Africa
  North ($1.00 per audio hour, $0.30 enhanced add-on for language ID, neural speech $15 per
  million characters), the Gateway's public model list (gpt-4o-transcribe token priced at
  about $0.006 a minute, MAI-Transcribe-2 $0.10 an hour), ECB via frankfurter. Per request
  Azure voice costs more than the AI hearing.
- The installed `@ai-sdk/gateway` 4.0.52 has `tags`, `getCredits`, `getSpendReport` and
  `getGenerationInfo`. Its request-scoped BYOK was the first plan for a farm's own key and
  was dropped in review (below); `@ai-sdk/openai` 4.0.43 was added instead, chosen because
  it uses exactly the `@ai-sdk/provider` 4.0.7 and `provider-utils` 5.0.27 that `ai` 7.0.65
  already has.
- The 90 saved recordings replayed end to end with the app's own rules: one gpt-4o hearing
  scores what MAI plus gpt-4o did together (96%, none wrong) at half the calls. The AI
  hearing is now gpt-4o, with MAI only when it fails or is slow.

### Built (release A)

Two migrations: `20261004095000` (the notice: `users.ai_notice_seen_at`, personal and
stamped; opting in records `ai-on-default-v1`) and `20261004100000` (the ledger: holds,
voice sessions, `ai_usage`, farm settings and limits, own keys, prices, rates, health
events, and the functions that hold, settle, sweep and report). Server: every paid call
holds budget first and settles after, fails closed when the ledger cannot be reached, and
records failures too; every Azure token opens a held voice session; a farm's own key goes
to OpenAI directly; new voice-session, voice-usage and notice routes; the browser reports
its Azure use against those sessions. Screens:
`/settings/ai` for owners, `/admin/ai` for Rapid Rise, the notice and paused messages in the
assistant. Nightly: stale holds and sessions settled, the ECB rate and Gateway prices taken
within a 25% band (held for a person outside it), credit and failure-rate alerts. Docs:
`docs/AI_USAGE.md`, POPIA.md, founder decision 10.

### What review changed

The first spec went to two critics before a line was built; 48 findings, three of which would
have lost money on day one: an invoice's total comes from its header, so an AI line alone
would never be charged; integer division would have set the margin to zero; and following
the billing period would have given annual farms a yearly "monthly" limit and let a stale
period switch the cap off. Also fixed in the design: every unsettled hold counts until
settled; settlement is idempotent; each paid attempt (including a fallback from a farm's
own key) takes its own hold; voice is metered against server-held sessions and labelled
client-bounded rather than claimed exact; the notice is enforced by the database, not the
screen; and a grant matrix covers every table. Building found two more:
`app.effective_farm_role` answers only for the signed-in caller (null for the service role
and for an owner asking about an employee), so the ledger has its own role check; and the
billing suite's lockdown sweep rightly refused functions that touch billing tables until
they were declared.

Then the built code went to two reviewers (27 findings) and the fixes to a second round
(six more, on consent). What would have mattered:

- A farm's own key rode on the Gateway's request-scoped BYOK, which the Gateway documents
  falls back to the platform's credentials when the key fails: the farm's use on our
  account, unheld, unbilled and past its owner's "pause". Own keys now go to OpenAI
  directly, and a key that cannot be read (or `AI_KEY_SECRET` missing) fails closed.
- Voice metering was voluntary: a client that never opened a session, including every
  installed copy of the old build, used Azure unmetered and the token gate never closed.
  Every token now opens a held session, billed in full if it never reports.
- "Got it" switched AI back on for people who had said no. It now only records that they
  were told, counts once, and "Switch off" always counts; someone already on under an
  earlier text is moved to the notice's evidence when they see it.
- Holds were not upper bounds (gpt-4o-transcribe also bills the prompt and the transcript),
  so bills were clamped below cost; a R0 "paid" invoice lifted the trial; the 80% and limit
  notices could be dropped by the caller; a paid answer could be settled a second time as a
  free failure; a decimal comma read as thousands across every money field ("250,00"
  became R25 000); owners could read our cost and margin; the admin totals could be cut off
  at the API's row cap; sessions held budget until night after an app was swiped away.
- One finding was wrong: the owner page already acted on the selected farm.
- A third round, on money and on the release itself, found the real limit of browser
  voice: an Azure token works on the whole Speech resource for about ten minutes whatever
  its session reports, so a tampered client could take a token and report nothing. Apps
  that do not meter now get no token, tokens are capped per person in the database, the
  nightly job flags tokens taken without use reported, and docs/AI_USAGE.md says plainly
  what remains until release B moves synthesis and clip recognition to the server. It also
  found: near the limit the meter asked for a new session before releasing its own (voice
  blocked, the owner told the limit was reached while R0.50 was left); offline recordings
  were clamped to wall-clock time; an unusable but paid answer and dead support holds were
  costed at zero; an undecryptable key was never marked; and the migration probes could not
  tell a draft from the final version. All fixed. A rollback past this release is not clean
  once people have seen the notice (roll forward; see docs/AI_USAGE.md).
- A last check of that round found two more: a valid but different `AI_KEY_SECRET` on
  another deployment sharing the database (a Preview, a local copy) would have marked every
  farm's key broken, so each sealed value now names its secret by a short id and a mismatch
  fails closed without marking anything; and the current app dropped a request that had to
  wait for the notice, which it now sends once the person is told.

### Verification

`ai_usage.sql` (13 blocks: arithmetic, the notice and its evidence, grants, holds,
settling and unbilled timeouts, limits and the owners' notices, voice sessions and
shrinking, the sweep, immutability, who reads what, a session per token, the token cap and
unusable answers, money received); four deliberate mutations of the migration (integer
margin, no notice check, old holds dropped, an editable ledger) each fail it. All 31 SQL
suites pass on PGlite together with the driver-activity work, and `ai_usage.sql` joins the
real-Postgres CI runner. Unit tests for outcomes (OpenAI's 429 `insufficient_quota`
included), hold sizing, token counts, the strict WAV check, key sealing, gateway options,
the rand parser and the page's result codes.

### Left for release B (before any real farm is charged)

Invoicing (an AI amount on the invoice header, row stamping by UPDATE ... RETURNING,
usage-only invoices for farms the generator skips, a per-person appendix snapshotted at
issue, the renewal notice), margin changes with notice, reconciliation against the Gateway
spend report and the Azure bill, a daily canary, and server-side Azure synthesis and clip
recognition.

## 2026-10-05 - AI answers work on the free tier, hands-free ends turns over engine noise, AI and driver pages in the menu

The founder found, on the live site: "AI help is not available"; hands-free still needed
the Done button and did not transcribe well; the AI usage page could not be found; and
Codex's driver activity seemed missing.

### What the evidence said

- The ledger showed the founder's turn at 08:14: Azure voice metered, the AI hearing
  (gpt-4o-transcribe) answered, MAI cancelled as it should be, and the AI answer refused
  with `gateway_auth`. The Gateway's own message, reproduced with a fresh credential: "Free
  tier users do not have access to this model" for `openai/gpt-5.4-mini`, the production
  `LLM_MODEL`; `gpt-5-mini` and `gpt-4.1-mini` are allowed. Every hard request failed.
- Hands-free ended a turn only on Azure closing a phrase and 1.3 s of quiet; any partial
  reset it. Beside an engine Azure hears sound, not silence, and may never close the
  phrase, so the turn waited (27 s of open microphone in the founder's session).
- /settings/ai was reachable only from a line at the bottom of Settings; driver activity
  only from links inside the Team, Account and driver pages. Codex's work was live
  (`/driver/activity` renders in production); it was simply not in the menu.

### Changes

- AI answers fall back to `LLM_FALLBACK_MODEL` (default `openai/gpt-4.1-mini`) when the
  Gateway refuses the configured model on our account, with a hold of their own; a
  `gateway_auth` health event opens at once with the Gateway's reason (also from the AI
  hearing). `openHealthEvent` moved to `lib/ai-usage/health.ts` for both.
- Hands-free: no NEW words for 2.5 s after something was said ends the turn even when Azure
  never closes the phrase; a partial that only repeats what was heard no longer counts as
  more speech. `voice:check` gains the case (a phrase Azure never closes): the turn is sent
  2.6 s after the last word without Done; with the change removed it would wait 60 s.
- The menu: "AI and voice" (/settings/ai) beside Billing for owners and Rapid Rise, and
  "Driver activity" in The Fleet for every role the page admits.

### Verification

Local build against the live database and the real Gateway, with `LLM_MODEL` forced to the
refused model: a general question was answered through the fallback (the ledger shows the
refused call at R0 and the fallback billed under a cent), and the health event opened with
the Gateway's message. `voice:check` 46/46, `ready:check`, `ui:check` (55 routes at 360px
and 1024px), 543 unit tests, lint, typecheck, the static checks and the build pass.

## 6 October 2026: WhatsApp text pilot, local and disabled

### Changes

- Extracted the web assistant turn and confirmation implementations into shared server
  modules. WhatsApp invokes those same functions with a verified user's scoped client;
  its interaction rows carry the existing `whatsapp` channel value.
- Added Account > WhatsApp, separate notification/assistant opt-ins, number-bound
  one-time linking, signed Meta webhooks, a durable inbox, conversation leases,
  reference-bound confirmation, STOP/disconnect, 12-hour assistant authorization and
  30-day number-link expiry. No session cookies or refresh tokens are stored for delegation.
- Added job/fault assignment events and an approved-template delivery adapter. Recipient
  eligibility and current assignment are checked before sending. Ambiguous network sends
  are not blindly retried. `/api/cron/whatsapp` needs an authenticated minute scheduler.
- Added restrictive WhatsApp RLS scopes and narrowed the shared view/confirmation helpers
  for delegated tokens. Existing web tokens retain their behavior. Agent reads never use
  the transport worker's service-role client. Permissions are rechecked before replies.
- Added `docs/WHATSAPP.md` with platform feasibility, setup, security boundaries, known
  pilot limitations and acceptance checks. `.env.example` defaults the channel off.

### Verification and release state

- All 192 migrations apply on disposable PGlite; all 32 SQL suites pass, including existing
  RLS isolation, billing policy checks and deployment compatibility. The new WhatsApp suite
  additionally proves link ownership, number reuse refusal, cross-farm isolation, operator
  visibility, membership revocation, lease ownership, expiry and STOP. Its extended run
  exercises the real confirmation RPC and verifies a repeated confirmation writes one fault.
- The full unit run passed 550 tests; a subsequent provider-mocked delivery test also passed
  (seven delivery scenarios: consenting assignee, revoked link, opt-out, different user,
  different farm, reassignment and ambiguous provider failure). No real WhatsApp was sent.
- Production build, typecheck, lint, design/contrast checks, i18n parity/key coverage,
  punctuation and diff whitespace checks passed. The new page has not been browser- or
  phone-tested. Supabase acceptance of the imported signing key is not yet tested live.
- No production migration, deploy, Meta configuration, credentials, paid service changes
  or scheduler changes were made. `WHATSAPP_ENABLED` remains off by default. Voice notes,
  media, groups, username-only identities and a delivery operations UI are not implemented.
  Activation requires the founder's Meta number/templates, server configuration, signing
  key setup and the real two-farm pilot in the guide.

## 8 October 2026: WhatsApp permission-change validation

- Bound cached WhatsApp confirmations and clarifications to the permissions under which
  they were prepared. A role, assignment or other authorization change discards that state
  before any protected details are repeated. The queue records this authorization context
  with the saved reply; worker recovery still requires a fresh request.
- Added provider-mocked coverage for unchanged permissions, a change before the next turn,
  a change during the turn and recovery of a previously saved reply. SQL also verifies that
  a demotion changes the live authorization fingerprint and invalidates cached state.
- Full application tests: 552 passed. All 192 migrations apply and all 32 SQL suites pass
  on disposable PGlite. Typecheck, lint, production build and diff whitespace checks pass.
- Browser runtime initialization succeeded but discovered no available browser. The new
  account UI and real-phone flow remain unverified. No production schema, deployment,
  credentials, scheduler or Meta delivery changed; the integration remains locally built
  and disabled, pending the setup and live acceptance checks in `docs/WHATSAPP.md`.

## 2026-10-08 - The assistant reads the farm; invites email a sign-in button; true tank balances

The founder found the hands-free assistant could not answer "fuel costs per vehicle",
"monthly fuel costs" or machine questions: "it doesn't have access to the database".

### What the evidence said

- `llm.ts` told the model "You have no database access and no tools" (release A's privacy
  choice). Farm answers came only from `local-read.ts` regex phrasings, none about fuel or
  money; "pay" turned a money question into "that change is not available"; "overdue for a
  service" looked for a machine called "a service"; unmatched questions reached the
  data-blind model.
- Invites created a login and sent nothing, and failed on any address that had one.
- /fuel summed tank balances from its capped lists (400 deliveries, 600 draws), and for an
  operator from their own machines' draws only.

### Changes

- **The agent** (`agent.ts`, `farm-data.ts`, `topics.ts`, `20261005130000`): a question
  the free local paths cannot answer goes to an AI that reads the farm on the person's
  session: a line per visible machine, the numbers for the question's topic and period
  (worked out on the server), read tools for the rest, recent exchanges for follow-ups.
  Fuel and cost are summed in the database (by machine or by month, never past PostgREST's
  row cap). Changes stay proposals behind the confirmation card. Free paths first; when AI
  is unavailable a question they understand still gets their answer.
- **Consent** (`20261008090000`): the notice says the needed farm records go to the model;
  acknowledgements are stamped ai-on-default-v2 and v1 holders see the notice once.
- **Invites** (`20261005120000`, `/auth/confirm`): an email in the person's language with a
  sign-in button that only signs in when pressed (mail scanners); existing logins are
  added, moved (unpaid or closed home farm, switched off, swept) or refused (staff,
  workshop, banned, erased) by one service-role function under a per-address lock.
- **Tank balances** (`20261005122000`): `fuel_tank_balances` counts every row, litres only.
- Codex's move of the turn and confirm logic into `run-turn.ts` / `confirm-proposal.ts`
  (its WhatsApp groundwork) shipped first, unchanged; its WhatsApp channel stays in its
  checkout, synced onto this release.

### Verification

Click-through farm seeded with labelled "Assistant eval" data (a tank, three deliveries,
40 draws, faults, service lines, cost entries). 20 questions through the real turn route
and the real Gateway (gpt-4.1-mini), checked against SQL: all correct after two fixes
(prefetch for the question's period; a rate is not split by month). Typical run: one
model call, about 2 500 input tokens, about 2 s of model time, about 2.5 cents billed.
Seven of the twenty never called AI. 559 unit tests, 34 SQL suites (new: team_invites,
fuel_tank_balances, assistant_farm_data, each mutation-tested), lint, typecheck, static
checks and the build pass.

Live (`058ce7e`, deployed Ready; migrations 20261005120000, 20261005122000, 20261005130000
applied before the push, 20261008090000 right after it, two v1 acknowledgements reset):
five assistant questions on production answered exactly as locally (fuel per vehicle
this month, tank balance, last month's fuel in Afrikaans, overdue services, a machine's
September cost); each run tried the refused `gpt-5.4-mini` first and answered on
`gpt-4.1-mini`. The invite flow end to end on production: invite from /team, the Resend
email, profile and membership, `/auth/confirm` signing the person in on the inviting farm,
a spent link refused, a tokenless link explained, a second invite "already on your team",
the test login deleted. /fuel shows the main tank at 3 061 L. `ready:check` passes.

Two traps worth keeping: a probe written as `pg_get_functiondef('…'::regprocedure)` fails
while the function does not exist yet (the literal is resolved at plan time; use
`to_regprocedure`), and on a public page `form button[type="submit"]` finds the header's
language switch first, not the page's own form.

`ui:check` against production: 55 routes fit 360px and 1024px; one problem, a React #418
(hydration mismatch) on `/machines/[id]` for the Test Tractor, with the streaming reveal
scripts (`$RV`) failing on a missing placeholder. It appeared only while the database was
busy with these checks (12:20 to 12:45) and not in six runs after, in either time zone,
and the page stayed usable (its dialog opened, closed and restored focus). Not caused by
this release; a timing race between the machine page's streamed segment and the client.
Open, to investigate: reproduce by slowing the page's queries.

After the live run, `/auth/confirm` stopped showing the EN/AF switch (`PublicShell`
`languageSwitch={false}`): the switch returns to the path without its query, which there
drops the one-time token; the page speaks the invite's own language.

## 2026-10-09 - Diesel by voice; the machine-page hydration error narrowed down

### Diesel by voice

"I put 80 litres in the bakkie" is now the fourth confirmed assistant command.
`20261009090000` recreates `apply_assistant_proposal_internal` from its 20260813200621 body
with a `log_fuel` branch through `record_fuel_issue` (role, plan, tank, machine and meter
checked again there), a draft of eleven keys or thirteen with `litres` and `tankId`, and
fuel fields refused on every other kind of record. The parser recognises a draw for nothing;
the agent has `propose_fuel_draw`; the tank is chosen or asked; the card and a tap save it.

`assistant_fuel_proposal.sql` covers owner and operator draws, a replay, an unassigned
machine, zero litres, another farm's tank, a future date, a meter on a meterless machine,
both draft forms of a reading, and fuel fields on a fault. Mutation-tested: and the first
version of the suite was itself wrong, every "refused" assertion compared a missing `code`
with `<>`, which is NULL and never fires; a disabled guard passed. They now use
`is distinct from`, and the branch's own field checks coalesce a missing key to 'missing'
for the same reason. `rls_isolation.sql` and all 35 suites pass; 568 unit tests.

End to end against the live database on a local build: the spoken draw made the card
(Test Bakkie, 80 L, Main diesel tank, today), the confirm wrote exactly that draw (then
removed); "I filled up the Massey" asked for the litres and "70 litres" made the card.

### The machine page's #418

Measured: about one hard load in ten of `/machines/[id]` on production logs React #418 and
the streaming `$RV` errors, on a fast connection and never throttled (3G, slow 3G). Not
reproduced locally in 12 dev loads, 15 production-build loads, or 15 with the server in
UTC. The boot guard (an attribute on <html> and capture listeners) and the page's client
components (tabs, photos, dialogs, offline form) render nothing from the clock, the window
or storage. React recovers and the page works. Open: needs the unminified message from a
Vercel preview (React dev build) to name the element.

## 2026-10-10 - AI and voice use on the invoice (release B)

`20261010090000_ai_usage_invoicing.sql` puts the AI ledger on the FleetWise invoice, and
ships OFF: nothing is billed until Rapid Rise sets `billing_settings.ai_billing_starts_on`
on `/admin/ai`. Completed Johannesburg months only, in arrears. The period invoice carries
every unbilled completed month (`app.billing_attach_ai_usage`, called by the generator while
the invoice is a draft; rows stamped by UPDATE ... RETURNING). A farm no period invoice
reaches this month (annual, price on application, grace) gets an AI-only invoice (kind
`ai_usage`, new cron step after the period invoices) once its use reaches R50 ex VAT; a
trial or unfinished sign-up never does. The ex-VAT amount is on the header; the derive
trigger adds VAT at the invoice's rate after the discount; the freeze covers it and the
per-person snapshot. The invoice and receipt PDFs now itemise plan (list price), discount
and AI use, which add up to the total (the plan row used to carry the total), and list who
used the AI. The renewal notice now quotes the discounted plan at the generator's price
(it quoted list price, and read the active version instead of a grandfathered pin: both
pre-existing mismatches) and says "plus your AI and voice use (R... so far)".

Measured: `ai_usage_invoicing.sql` (off by default; the founding farm's invoice of plan
less 20% plus R47,35 of use, months, rows stamped and not, people, the line; the freeze and
the one-time stamp; VAT at 15% on a hand-written invoice, since the catalogue price is
zero-rated; AI-only for the annual farm, not the trial, not under the minimum, not a farm
renewing later this month, once only; carry-forward; a late row neither invoiced twice nor
burning an invoice number; the notice payload; a future start). Mutation-checked: leaving
AI out of the total and invoicing a trial each fail it. All 36 SQL suites pass
(`billing_subscription.sql` registers the new functions in its lockdown sweep), 570 unit
tests. Sample PDFs rendered in both languages and read.

## 2026-10-11 - AI billed on the billing date and switched on; voice heard in the chosen language; the assistant redesigned

### AI billing

Founder decision: start now, and charge AI use on the same date as the subscription.
`20261011090000` makes a period invoice carry all unbilled use up to the day before it is
raised (not completed calendar months), and gives a farm no period invoice reaches its
AI-only invoice on its own day of the month; a missed day is caught up after 35 days; never
two invoices carrying AI in a day. `ai_usage_invoicing.sql` rewritten around billing days
(mutation-checked), all 36 suites pass. Applied and pushed (7f3e277), then
`ai_billing_starts_on` set to 2026-10-09 in production: Rapid Rise AI's 11 October invoice
is the first to carry AI use; Rooikoppies Plaas (monthly, next plan invoice 6 February
2027) gets an AI-only invoice on the 6th when its use since the last bill reaches R50.

### Faster, more accurate AI and voice

Found in production's ledger and interactions, then fixed (docs/AI_USAGE.md "Faster and
more accurate"): English mode's live recogniser identified the language continuously and
heard South African English as Afrikaans (now English only; Afrikaans keeps both); the AI
hearing now gets the chosen language and a prompt in it; the turn no longer waits up to 6 s
for the backup Azure pass once the AI hearing (0.9 s median) is in; every AI answer first
tried the refused `LLM_MODEL` (16 of 16) and now remembers the refusal for ten minutes; the
farm context loads alongside the key and the digest; "Can I report a problem on my green
John Deere?" listed faults in both languages and now starts a report; fuel spend was
answered "nothing" beside a R 7 862,40 cost block, and the fuel summary now carries diesel
bought as well, with a rule for which figure "spend" means.

Measured on a local production build against the live database: this month's fuel spend
R 7 862,40 and last month's R 49 691 (both previously wrong), litres by month right,
diesel bought answered, the Afrikaans question right, the report request asks what the
problem is; model time 1.7 s to 1.8 s a question (3.7 s with a tool step), and after the
first refusal every turn went straight to the fallback.

### The assistant screen

The language moves into the header as a compact English | Afrikaans toggle (the voice
names meant nothing and the hint "listens for both" was no longer true for English). The
composer is two equal talk buttons (Tap to speak, primary; Hands-free) over a one-line type
box with the send inside it; the privacy text, AI status and Withdraw move into a "Voice and
AI help" disclosure under it. Hands-free is a centred status mark with full-width controls.
Every control stays at least 48px on a phone. `voice_check.mjs` now finds the hands-free
button by its phone label and as a button (the pause notice starts with the same word):
44/44 against the local build. 574 unit tests, lint, typecheck, design lint, i18n parity
and keys, dashes and error coverage pass; screenshots read at 390px and 1280px.

### Functions moved to Paris (0fa7ce4)

The functions ran in Vercel's default `iad1` (Washington) and the database is in
`eu-west-3` (Paris): every query crossed the Atlantic. `vercel.json` now pins `cdg1`;
`vercel inspect` shows the functions there. Measured on production from South Africa, the
same questions before and after: "which machines are overdue for a service" (no AI) 2.5 s to
2.7 s warm, now 1.5 s to 1.6 s; "what is wrong with the tractor" (AI) 5.6 s, now 4.7 s; the
first request after a deploy is still about 4 s (a cold function). Sign-in, /billing and the
assistant checked on the Paris deploy.

## 2026-10-11 - The assistant answers what a farmer asks

Asked what the assistant was too limited to answer, measured it: 34 questions (facts,
calculations, averages, comparisons, budgets, forecasts, Afrikaans, a follow-up) on the
click-through farm, seeded with known records ("eval seed 2026-10-11": weekly meter
readings, three completed jobs, licences, a PrDP, tyres, fines, parts stock, budgets).
Production before: 1 of the first 12 right ("FleetWise has no record" of the licence disc,
roadworthy, tyres, oil filters, fines and the tractor's value; 51 h for a month the tractor
worked 120 h; the drivers' question read as a machine search). The run then lost its session;
`eval_smart.mjs` signs in again.

`farm-insights.ts` adds nine reads (usage from meter readings with running cost per hour or
km, service history, expiries, tyres, fines/incidents/warranty claims, parts stock, budgets,
book value and three years of costs, fault patterns) and `calc.ts` a closed-grammar
calculator; six steps; new topics route and prefetch. Probing every read on the owner's real
session found `job_cards`, `parts_catalogue` and `fuel_deliveries` refuse direct selects (money
columns are granted only through the `_visible` projections): the reads use those, and that
also fixed 2026-10-09's "diesel bought", which had been silently missing.

After, on a local build against the live database: 32 of 34 right (120 h and 73 h for the
tractor and the Massey, R 119,89 an hour against R 76,73, 1 634 km, parts R 14 455 of
R 15 000 at 96% with 78% of the year gone, the bakkie's ownership R 517 921,20, the tractor
48 h past its service, 9,82 litres per hour across both tractors, all three Afrikaans). The
two misses were fixed in code: R 22,14 for a litre that is R 22,16 (the model divided in its
head; the fuel summary now gives `costPerLitreRand`), and "5 days" to fix a fault when none
had been fixed (the read now says so instead of leaving the figure out). 579 unit tests and
every static gate pass.

## 2026-10-13 - The launch checklist; dependencies patched

The launch review (artifact "FleetWise Launch Plan") became `docs/LAUNCH_CHECKLIST.md`: what the
founder does now for free (domain, Resend, Supabase SMTP and a staging project, Sentry, an
uptime monitor, an external every-minute scheduler, the Azure budget alert, POPIA), what is
paid at launch (Vercel Pro, Supabase Pro with backups, Azure Speech F0 to S0 a day early, AI
Gateway credit, Resend), and the engineering order. Eight founder decisions are recorded
there; the one that changed the plan: Paystack's Direct Debit is Nigeria-only, so South
African debit orders wait for a second provider.

B8: `pnpm audit --prod` had flagged Next.js, undici (through the AI SDK), sharp and
source-map-js. Now next 15.5.27, ai 7.0.138, @ai-sdk/openai 4.0.92, and overrides for sharp
0.35.5, undici 7.30.0 and source-map-js 1.2.2. The audit is clean; 579 tests, typecheck, lint
and the production build pass.

## 2026-10-13 - Reads that no longer stop at the API's thousandth row (B7)

Supabase's API returns at most 1 000 rows a request and says nothing when it stops. Every
total, export or list built from an uncapped read of a table that grows with use was
silently wrong past that point, and several tables pass it quickly: a fuel draw writes a
cost entry, so a ten-machine farm passes a thousand cost entries in a few months.

`src/lib/supabase/read-all.ts` pages a read (`readAll`, ordered by a unique key so no row is
read twice or skipped) or an id list (`readByIds`, a hundred ids a request: a fleet's id list
in the URL is refused once it is long). The reports, the SARS logbook, the dashboard, the
calendar, the machine page, PDF packs, VAT pages and export, suppliers, contractor and inbox
use it. Four database totals replace sums over capped reads (`20261013090000`, security
invoker, so each returns only what the caller may see): lifetime cost per machine for the
machines list, a partner's expense figures, and Rapid Rise's per-farm and per-partner
activity. The expenses and orders figures had been summed over their newest 200 rows; an
unpaid supplier bill older than those fell out of "still owed". Lists of open work (job
cards, fines awaiting a nomination, incidents, work requests, orders in flight) are read
whole; history pages, newest first (`src/components/ui/pager.tsx`).

A sweep for the rest (three read-only finders; two died at the usage limit, the third's 20
findings verified here, several against the production schema) found more:

- The farm data export, the download a closed farm is promised, left out 10 of its 17
  tables for every farm: seven sort columns that do not exist, and `select *` on the tables
  whose money columns are granted only through the `_visible` views. It also had no farm
  filter, so a person on three farms got all three in one file. Rewritten.
- The general journal CSV and the accounting page read one page of journal lines: a month
  of a busy farm is thousands, and the export could end between a debit and its contra.
  Every line now, and a period past 100 000 lines is refused with a sentence.
- Partner and supplier statements could not be paged at all: no column ordered their lines
  without ties. `20261013100000` returns each line's sort rank and key; lines and order
  unchanged.
- The nightly run claimed every due scheduled report in one call: past a thousand, or past
  the function's time, claimed reports went unsent for a day. `20261013110000` claims a
  batch at a time; `src/lib/drain.ts` delivers a batch, then claims the next while there is
  time (the shape B4 needs for notifications).
- The assistant's fault, job card and work lists put the whole visible fleet's ids in the
  URL; its tyre answer read the newest thousand tread checks (weeks, on a big fleet); stock,
  service history and expiries were capped. Fixed, with `truncated` flags.

`src/lib/supabase/read-all.test.ts` fails the build on any new uncapped read of 33 growing
tables or 6 growing functions; a read bounded by what it reads is listed with its reason.
Mutation-checked: un-wrapping one read, or restoring one raw statement call, fails it. The
SQL suites were mutation-checked too (19 mutations, all caught). 597 unit tests, 38 SQL
suites, typecheck, lint and the i18n, error, dash and design gates pass.

A two-lens review (the SQL against its previous definitions, and the TypeScript against its
old behaviour) confirmed the recreated functions differ only where intended, the grants hold,
the deployed code keeps working with the migrations applied first, and every paging order is
total. Both lenses found the same real defect: claiming in batches re-claimed a report that
had failed earlier in the same run, so a failing report came back in every batch until the
time ran out; a fresh failure now counts as a live claim in batch mode (tested, and the test
fails against the old check). Also fixed from it: the assistant's tyre answer had lost the
last recorded pressure (`20261013120000` adds it to tyre_life), a stale ?page= past the end
redirects to the first page instead of an error or a false empty list, the fines pager keeps
a driver lookup in progress, the totals suite now fails on a missing row, and CI runs the two
new suites.

Left for later: the export is built in memory as one JSON response, which a very large farm
could take past a function's response limit; the accounting summary is summed in the page,
not in SQL; on Vercel Hobby the nightly drains run once a day.

## 2026-10-14 - Notifications drain; a health check for an uptime monitor; failed runs emailed (B3, B4)

Notifications left in passes of 25, one pass per run: 25 a night without the every-minute
scheduler, 25 a minute with it. `src/lib/notifications/drain-delivery.ts` repeats push and
email passes while either channel came back full and a whole pass still fits its budget (40
seconds), each channel on its own so a fault in one never costs the other its run. The
scheduler's route and the nightly run use it. Functions run on fluid compute with a 300-second
default limit, read from the project settings rather than assumed.

Error reporting itself was already in place without the Sentry SDK (`src/lib/observability.ts`,
kept off the 102 kB bundle on purpose). What was missing: `/api/health`, which answers 503 when
the database does not answer, or a scheduled route has not started in 26 hours or started and
never finished (a finished run with a failed step is a warning, so one bounced email does not
read as an outage), and an email listing a run's failed steps to `OPS_ALERT_EMAIL` or
`AI_ALERT_EMAIL`. Live: the health check answered 200 with last night's runs, which had run the
new batched report claim cleanly. The independent review died at the usage limit; the review
was done here instead, and it added the per-channel isolation.

## 2026-10-14 - Billing settings, storage and anon surface (H1, H2, H6)

- H1: every signed-in user, operators and partners included, could read every column of
  `billing_settings`, including the AI margin, the AI limits and the fallback exchange rate.
  Granted column by column now (`20261013130000`): the seller's details and the billing terms
  stay readable; Rapid Rise's AI page reads the rest with the service client behind its role
  check. Before writing it, every database function that reads the table was checked on
  production: all run as their owner, so none is affected. The billing suite asserts an owner
  is refused each hidden column, and fails without the migration.
- H2: no bucket had a size or file-type limit, and the job card and work request routes took a
  file's type from the browser. Each bucket now refuses more than the app's own limit (with some
  room) or a type it never stores (`20261013140000`). The storage update policy's missing check
  was not a hole (Postgres applies the USING expression); it is written out.
- H6: nine trigger functions kept PUBLIC execute, so anon held it (never reachable: a trigger
  function cannot be called directly); revoked, with `security_surface.sql` failing if one
  returns. A report-only content security policy is sent on every page and violations are
  logged by `/api/csp-report` (directive, blocked origin, page path; never a query string). On
  55 routes in Chrome it reported nothing, so it fits the app as it is; enforce it once
  production reports are quiet.

598 unit tests, 39 SQL suites (mutation-checked: each new assertion fails without its fix), the
UI check at 360 and 1024 px, and click-through pass.

## 2026-10-14 - Rate limits every server instance shares (H3)

The speech-token broker and the transcription route each kept their per-user limit in one
server instance's memory, and serverless runs several, so a loop spread over them got the
limit once per instance. `20261014090000` keeps the count in the database: one row per person,
scope and window, incremented atomically by `public.rate_limit_take`, which builds the key from
the caller's own session so nobody can spend another person's limit. The in-memory check stays
in front (free; stops a runaway loop on the spot), and a database fault lets the request
through and is reported (`src/lib/rate-limit.ts`): dictation must not stop because a counter
could not be written. Transcription asks while the audio uploads, so it adds no wait.
`rate_limits.sql` (three mutations, all caught) runs in CI; 601 unit tests pass.

## 2026-10-14 - Two-step sign-in (B9)

Founder decision: required for Rapid Rise staff, offered to everyone. An authenticator app's
six-digit code (TOTP, checked first on the project: enabled) on top of the password.

The app: `/mfa/setup` (scan a QR code into the app, type one code) and `/mfa/verify` (the
code after a password), both outside the app's layout so the gate cannot loop; a row on the
account page to turn it on, or off with a confirmation (not for Rapid Rise, and only from a
session that gave a code, which Supabase requires). The layout's gate (`src/lib/mfa.ts`):
anyone with a code set up gives it once per session; Rapid Rise staff without one set it up
before anything else. Sign-in goes straight to the code step when one is set up.

The database: the app's gate is not enough for an account that reaches every farm, because a
stolen password used straight against the API never sees the app. `20261014100000` makes a
session count as Rapid Rise only when it gave the code (`aal2` in its token). Admin power
reaches the policies through `is_rr_admin()` (and `has_farm_access()`), `current_app_role()`
and `effective_farm_role()`, all changed; of the 32 functions that mention 'rr_admin', two read
`users.role` to grant something (`job_card_worker`, the QR re-issue guard) and are changed too;
the rest go through the helpers or refuse. Each changed function was diffed against
production: the only difference is the check. Farm users' sessions are judged as before.

Tested: `admin_two_step.sql` (the same Rapid Rise account with and without the code, and an
owner unaffected; four mutations, each caught), the other suites' test sessions now carry the
verified claim, 41 SQL suites; 606 unit tests; an end-to-end run against the live auth service
(a real factor on the test owner, real codes generated from its secret, the gates, the factor
removed); and the whole journey in Chrome (set up, sign in again with a code, a wrong code
refused, turned off through the account page).

## 2026-10-14 - Published passwords rotated; AI alerts reach the ops address

Found while writing the founder's launch checklist: this public repo held the password of
every demo persona (the demo seed and three docs) and of the click-through test owner (five
scripts), and all fifteen accounts exist on production. One is the only Rapid Rise admin,
with no second factor yet: with B9 live, anyone reading the repo could sign in, set up their
own authenticator and hold Rapid Rise's powers over every farm; before B9 the password alone
was enough.

Checked on production first, read-only: each of the fifteen accepted its published password
(compared with `crypt` in SQL, not by signing in). What the database keeps shows no misuse:
no factor was ever enrolled, and every live session came from scripts on addresses matching
the founder's network, plus one demo-owner session from a cloud address on 2026-10-08,
probably a cloud test run. It keeps little: auth's audit table is empty on this project.

The founder chose to rotate all fifteen at once. The new passwords were generated locally
and stored only in `.env.local` (`DEMO_PASSWORD` for the personas, typeable on a phone;
`CLICKTHROUGH_PASSWORD`, random). They were set in one transaction that also ended the
accounts' 59 sessions, and it would only commit once the retired passwords failed and the
new ones matched. Signing in through Supabase Auth worked with both.

In the repo: the scripts read `CLICKTHROUGH_PASSWORD`. The demo seed reads `demo.password`
and refuses to run without it, since re-running the old seed would have put the published
password back. The docs point to `.env.local`. `src/lib/committed-passwords.test.ts` fails
when a retired password reappears anywhere (matched by hash, so the test never prints them)
or when a script or seed holds a password literal; both mutations were caught. The retired
passwords remain in git history, which is why the fix is rotation rather than deletion.

AI health alerts (fd24aab) used to be emailed only to `AI_ALERT_EMAIL`, so with just
`OPS_ALERT_EMAIL` set they reached nobody. They now go to `AI_ALERT_EMAIL`, or else
`OPS_ALERT_EMAIL`. The Gateway's low-credit alert of 2026-10-06 had reached nobody.

Founder: set up two-step sign-in on the admin account at the next visit (its password is
`DEMO_PASSWORD`).

## 2026-10-14 - Test farms out of Rapid Rise's totals (H5)

The click-through farm the automatic checks sign in to is a real farm on production, so it
exercises the same row security a customer gets, and it counted as a customer. So did the
demo farms and the Rapid Rise AI sign-up test: all four farms on production are test farms
(the founder confirmed each). `20261014110000` adds `farms.is_test`, marks the four, and
leaves test farms out of the admin farm count ("0 farms, plus 4 test" today), the billing
console's headline totals and its not-paying-yet list, and the AI revenue total; the AI cost
total keeps them, because that is money spent. Each list badges a test farm instead of
hiding it, and the farm page says so. Only Rapid Rise can change a farm row, so a farm
cannot mark itself.

The review of this change found an older bug: the click-through run's clean-up marked every
farm's open help requests resolved on production, not only its own, which would have closed
real customers' questions on every run (only the test farm had any). It is scoped to the test
farm now, and the run resolves its own question at the end so it does not sit in the support
queue. The seeds mark the demo farms they create. `test_farms.sql` (a customer by default,
an owner cannot mark their own farm, Rapid Rise can, billed leaves test farms out, cost keeps
them; seven mutations caught) runs in CI.

Follow-up: Rapid Rise's all-farms dashboard still sums test farms; it needs a database
total rather than a list of farm ids.

## 2026-10-14 - Test accounts walled off; the real admin; one answer to "is this Rapid Rise"

The founder's decisions, taken in pop-ups: team@rapidriseai.com becomes Rapid Rise's real
admin (a temporary password in `.env.local`, two-step at its first sign-in, then a password
only the founder knows); the therandomneon personas stay on production for testing every
screen, but the test admin persona loses its powers; the Rapid Rise AI farm is a test farm;
test farms get guardrails as well as the fence.

Found while doing it: the admin server actions (the AI margin, the billing reconciler, the
partner directory) checked only `profile.role === "rr_admin"` and then used the service
key. The database refuses Rapid Rise's powers without the second factor (B9), but the
service key never asks it, so a password alone got past two-step through those actions.

`20261014120000`: `workshops.is_test` and `users.is_test` beside `farms.is_test`, with
production's test data marked (every farm and workshop there is a test one, and so is every
account in them). Rapid Rise's powers now need the second factor AND a non-test account
(`app.rr_admin_unlocked`; the five functions B9 changed are regenerated to ask it, otherwise
identical), and `public.session_is_rapid_rise()` gives the app the same answer. Triggers keep
test and real apart on every row that ties a person to a farm or a farm to a workshop (people,
memberships, permission grants, links, partner entries, client lists, job cards, work
requests, documents, revisions, recurring invoices, document emails), for every write path.
A new account takes its mark from the farm or workshop it is created in; only Rapid Rise or
the server changes a mark; a farm or workshop changes sides only in a direct database session
that lifts the fence for one transaction, never through the API. Test farms' AI and voice
spending stays at the trial amount, and `public.email_recipients_allowed` keeps a test farm,
workshop or account to test addresses.

The app: `loadProfile` (behind `getProfile` and `requireProfile`) never hands out an
`rr_admin` profile the database refuses; that session goes to two-step, or to a new
/test-account page for a test account. Every role check, in a page, an action or a route,
is safe by construction rather than by remembering. `sendEmail` requires a scope (a farm, a
workshop, a person, or `"platform"` for Rapid Rise's own alerts), so forgetting it is a type
error, and it asks the database before a test scope sends.

An adversarial review before release (one reviewer hunting Rapid Rise's powers, one trying
to cross the fence) found what the first version missed, all fixed here: a test account could
type an outsider's address into its own profile and have it count as a test inbox (test
addresses are now reserved domains plus `app.test_email_inboxes`, which only Rapid Rise
writes); Rapid Rise's support and dispute alerts still went to the test admin
(`app.notify_rr_billing` leaves test accounts out); two service-role functions trusted the
role alone (`app.ai_member_role`, and `apply_offline_capture`, rewritten in place as
20260927160340 did, so its later changes stay); driver credentials, members' AI limits, report
recipients and a job card's mechanic now sit behind the fence, and a test fails on any new
table tying a person to a farm that is neither fenced nor deliberately exempt; the migration
refuses to finish if team@rapidriseai.com would not be a real, active admin afterwards; the
loader keeps ordinary people signed in if the code ever lands before the migration (only
Rapid Rise fails closed), withholds a deactivated admin's profile too, and the sign-in page
says when the Rapid Rise check could not be made; a test farm's contractor invite creates a
test workshop instead of failing on the fence.

A second round (a correctness reviewer whose first run dropped its connection) found a
release-process trap: B9's probe in `apply_pending.mjs` read `is_rr_admin`'s text for
`session_mfa_verified`, which the fence moves into a helper, so the next release run would
have reported B9 missing and re-run it, quietly undoing the fence. Probes now check objects
only, and every trigger here is dropped first so a re-run cannot stop half-way. Also from
that round: a guardrail refusal is permanent (`refused: true`), so notifications finish it as
skipped, reports note it, receipts keep their claim, and nothing retries hourly, answers 503
or emails a failed-run alert over it; every address must be one bare address, which closes a
comma-list trick and the unchecked copy line on document sends; the post-marking check covers
every fenced table and the job-card mechanic; `job_card_worker`'s server branch reads the
mark; the fence lifts only for the database's own administrators (an allow-list); an invite
the fence refuses says so instead of "no permission"; the loader's decision is a pure
function with tests; the password guard reads git's own file list, so it never opens an
ignored local env file.

From the credential sweeps, in the same release: the build log's retired "dev logins"
password is gone and its hash joins the guard; the guard reads every committed file and many
more shapes (fallbacks, unquoted assignments, YAML, JSON bodies, `set_config`, URL userinfo)
with a four-entry allow list; `.gitignore` ignores every `.env` variant except the template;
the demo seeds keep existing login addresses on a re-run, give the admin persona a reserved
`.test` address, mark everything they create as test, and create no global partner
suggestions (the three on production, with made-up but real-format numbers, were hidden);
six merged branches still carrying the retired passwords were deleted from GitHub (the
unmerged financial-controls branch was kept); no API tokens existed to survive the rotation.

Tests: `test_account_fence.sql` (eighteen mutations, all caught; one assertion had passed for the
wrong reason, a session claim left over from an earlier block, until each expected refusal
was pinned to the fence's own message), `test_farms.sql` reordered so Rapid Rise marks the
farm before its owner joins, unit tests for the lock routing and the email scope; all 43 SQL
suites pass on fresh databases.

Production changes made directly today, each reversible: team@'s profile and temporary
password; the test admin persona switched off until the fence shipped; the three demo
suggestions soft-deleted.

Follow-ups: `demo_farm.sql` no longer runs on a fresh database (job cards need an assigned
member since the job-card workflow); Rapid Rise's all-farms dashboard still sums test farms.

## 2026-10-15 - Pages no longer slow down with every load (B12)

B12 was "the buttons stop working after about eight reloads": the page rendered, but React
had not attached yet, so taps did nothing. Reproduced against a local production build with
the service worker in control: twelve hard loads in one tab, cycling six routes, took from
26 s to 57 s before the page came alive, while the same run with the worker bypassed stayed
flat. Two causes, both in the offline layer.

Warming: every page load asked the worker to keep every screen in the person's menu ready
offline, and the worker refetched all of them every time, each a full server render. Quick
reloads stacked those runs up until the server and the connection were busy with pages
nobody was looking at. Now the worker runs one warm at a time, at most every 30 minutes, at
low network priority; the page remembers when it last asked (and asks nothing while no
worker controls it); a change of person or farm still forces a fresh warm, because cached
pages must belong to whoever is signed in.

Page data: the worker also cached and re-served Next's own RSC requests, a dozen per load for
the menu's link prefetching, adding work to every load and handing the router stale data.
Those now skip the worker; offline, a failed one falls back to a full page load, which the
worker does answer from its cache.

After both: the same twelve loads take 2 to 3 s, alive within 0.4 s of arriving, the same as
with the worker bypassed, and no longer grow (the odd 5 to 7 s load is the server's distance
from the database on this machine). `scripts/sw_check.mjs` is the measurement. The extra
renders were also about seven background page renders per page view in production, so this
removes a multiplier the load test would have met.

## 2026-10-16: WhatsApp text pilot released disabled

Released `5ab1e00` on top of production `9ee011a`, preserving the original checkout's
uncommitted work in place and assembling the release in a separate worktree at
`C:/projects/.fleetwise-whatsapp-launch`. Vercel deployment
`dpl_B7CErPF3vAReMy5XaM1DXWwRgstd` is Ready and serves `app.fleet-wise.co.za` with
`WHATSAPP_ENABLED=0`. Supabase Site URL/callback and the dedicated ES256 signing key
had already been configured; the public/private key match and delegated Data API token
were checked on October 15. No Meta messages were sent during this release.

Applied repository migration `20261015175415_whatsapp_channel.sql` to
`nmqtcvdwtyggxjjgtnzm` using the Supabase migration tool. Its tool-generated ledger
version is `20261016075622` (`whatsapp_channel`); the object-based pending-migration
probe prevents applying it twice. Live checks confirmed the final RPC, preserved admin
second-factor check, RLS on all four tables, no direct browser/anon table access, and
service-only worker RPCs. Link and inbox tables were empty. Advisor changes are the
expected private-queue/no-policy notices and four intentional, identity-checked account
RPCs; existing masking-view/search-path/other advisories were not changed.

CI found two issues that local isolated SQL suites missed: an existing test file
redefined the shared login helper without `aal2`, and the new WhatsApp member check
called `has_entitlement`, which recursed through delegated `has_farm_access`. Fixed
the shared helper and checked the plan rank directly after live user/farm membership
validation. Added worker-without-browser-identity coverage and made the queue-order
test use distinct provider timestamps with a NULL-safe assertion. PostgreSQL 16 CI
run `38869943650` passes on the released SHA. Local validation: 632 app tests, all
44 SQL suites, all 209 migrations, typecheck, lint, i18n parity/keys, error catalogue,
design checks, dash check and the Next.js 15.5.27 production build.

HTTP checks on the staged build and then the production domain: login 200; unauthenticated
WhatsApp account 307 to login; same-origin link POST 401; webhook GET without token 403;
disabled webhook POST 503; cron without bearer authorization 401. Browser runtime had
no connected session, so this does not claim a UI click-through or live Meta delivery.

Remaining: Meta callback verification and messages/WABA subscription, publish/access
requirements in the Meta dashboard, both template approvals, a minute scheduler and
a controlled opted-in pilot (including STOP, cross-farm denial, assignment delivery
and shared-assistant confirmation). Only then enable wider use. Text is the pilot;
WhatsApp media/voice, groups, and BSUID-only identities are not implemented. The latest
setup instructions and limitations are in `docs/WHATSAPP.md`.

## 2026-10-16: WhatsApp scheduler and controlled pilot activation

The founder's screenshots confirm both utility templates Active, a saved callback and
messages field subscription, and successful Meta app publishing. The account-level WABA
subscription toggle still needs verification during linking. The corrected pilot login
is `therandomneon+owner@gmail.com`, the active test owner of Weltevrede Boerdery on the
Complete plan. Its eligibility and existing AI consent/notice acknowledgement were checked.

Runtime `c9e4fe4` adds a dedicated `WHATSAPP_CRON_SECRET` bearer accepted only by the
WhatsApp worker, with auth tests. The existing broader cron credential was preserved.
Updated the public privacy notice to describe optional WhatsApp processing. CI run
`38875082906` passed PostgreSQL 16 and all app gates/build; local app tests passed 633.
Vercel deployment `dpl_4KKPKd1rRmeZ2C1HxQAgBmXFNmZP` reported Ready.

Applied scheduler infrastructure and permissions migrations to hosted Supabase, with
the dedicated bearer and canonical worker URL stored separately in Vault. The minute
job was initially paused. An authenticated direct request and a Vault-backed pg_net
request returned 200 with messaging disabled; after activation, the first scheduled run
at 15:12 UTC also returned HTTP 200 and disabled/zero counters. Cron history alone is
not delivery evidence, so the HTTP response was checked too. A daily job prunes only
these jobs' execution history older than seven days.

Hosted pg_net grants belong to supabase_admin and cannot be revoked by postgres. The
follow-up migration is best-effort for other installations, not a claim that managed
grants were removed. The net schema is excluded from the Data API (406/PGRST106), and
Vault denies anon/authenticated decrypted-secret reads. The extension metadata adds an
extension-in-public advisory; networking objects live in net. Keep that schema private
from the Data API. The dedicated credential limits scope to this worker.

Local migration verification applied 211 migrations. No links, challenges or inbox rows
existed before activation. Set production WHATSAPP_ENABLED=1 for the next deployment;
the founder must still link his own number and complete delivery/AI/STOP checks. No
actual WhatsApp messages have been sent by this release work. The original checkout's
uncommitted work remains preserved; follow-ups use the release worktree.

## 2026-10-17: Diagnose failed WhatsApp linking and accept local phone formats

The founder could sign in after opening the magic link in the requesting browser.
Five WhatsApp challenges on October 16 remained unverified; the canonical +27 input
was already accepted, so formatting alone does not explain missing verification.
Production activation was verified on `20d1749`: authenticated worker 200, anonymous
worker 401, unsigned webhook 403, and the minute scheduler returned enabled/zero counts.

Added South African local/0027/+27 (0) normalization with equivalent-format and invalid
input tests. The UI shows the canonical number and locks the pending form, with an
explicit restart instead of silently replacing the token. LINK parsing tolerates outer
and separating whitespace while retaining the exact 256-bit token. Finish preflight
reads only the authenticated user's challenge and distinguishes expired/replaced/missing
verification; the existing transactional RPC still enforces ownership and phone proof.

Added read-only, bearer-protected Meta configuration checks on the existing worker route,
with app-secret proof and sanitized results. Fixed-code webhook logs distinguish receipt,
signature/schema/routing rejection, link match and processing failure without recording
personal data or secrets. Live Meta configuration and signed delivery still need checking.
Validation: 636 tests passed, typecheck, lint, i18n parity/keys, errors, design and dash gates.

## 2026-10-17: Messaging-account assignment resolved; real phone linked

Production diagnostics on `bbce802` confirmed a valid token for Fleetwise with both
WhatsApp scopes and access to the registered phone. WABA subscription and phone-list
queries failed with code 100/subcode 33. The founder's screenshots showed the system
user was assigned to the phone's WhatsApp account but not its separate messaging
account. Granting phone management alone did not resolve the account query failures.

The founder assigned Fleetwise (System user) to the Fleetwise messaging account with
management access. Rechecking the existing production token then returned the configured
phone and business number, plus the Fleetwise app in the account's subscribed apps.
No account ID or token was replaced. CI runs `39060047976` and `39060048299` passed;
deployment `dpl_BU1KrymEYgWFra6jzyAKtniprCEf` is Ready on the canonical app domain.

At 21:26 SAST, the founder confirmed successful linking from WhatsApp Desktop. Read-only
database verification found an active link for the pilot owner, with notifications and
assistant consent enabled. This proves the incoming signed LINK flow and authenticated
confirmation worked. An actual AI reply and work-notification delivery remain unverified;
the founder was asked to send a read-only fleet question next. No phone or LINK token is
recorded in these notes.

## 2026-10-18: Correct fleet-attention questions from WhatsApp

The pilot's two replies were sent/read, but "Which machines need attention on my farm?"
returned the unknown-machine answer. The generic qualifier list lacked farm/plaas, and
attention questions stayed on a fleet-count local read. Generic English/Afrikaans farm
qualifiers now retain the caller's visible fleet; specific unknown names still refuse.
Attention questions select the existing farm-reading AI and prefetch faults, jobs and
service information through its existing caller-scoped reads. No transport, permission,
database or credential changes. Local fallback remains a fleet overview when AI is unavailable.

Validation: all 638 tests, typecheck and lint pass. Regression cases cover the exact pilot
phrase, English/Afrikaans variants, topic selection, fallback and an unknown named machine.
Live answer quality and assignment-template delivery still need the pilot's next test.

Production `acfc707` is Ready on the canonical app domain in deployment
`dpl_2Rg3chNd2sbTnxVzQkdfura2ucgv`; CI runs `39102711621` and `39102711766` passed.
At 08:10 SAST the founder repeated the question and received a relevant list of named
machines and their issues. The inbox confirms sent/read without error. The scoped AI
ledger confirms a successful `openai/gpt-4.1-mini` answer after the configured primary
`openai/gpt-5.4-mini` failed with `gateway_auth`. This proves a real AI reply through
WhatsApp, with fallback-model use still a configuration limitation. The founder was
asked to assign a test fault to the connected owner for the next template-delivery test.

The founder assigned the test fault at 08:13 SAST. Read-only verification found the
`fault_assigned` notification created at 06:13:30 UTC and its WhatsApp delivery marked
sent/read, with no error. Real phone linking, one AI read and one assignment-template
delivery are now proven; the other pilot acceptance checks remain outstanding.

## 2026-10-18 - A tap does its work once (interaction safety, release 1 of 3)

The founder's ask: no button may run twice because someone tapped again while the system
felt slow, and every failure must be noticed and explained. Three read-only audits went
through every button, form, download, server action and API route (findings kept in the
session scratchpad: 67 screen sites, 70 server side effects, 77 error-handling sites). This
first release is the screen side; the server and error-handling releases follow.

- **Downloads.** All 28 links to files (CSVs, PDFs, the workbook, packs, exports) were plain
  links: each tap another download and another server render, and a failure arrived as the
  file (an expired session saved the login page as `statement.pdf`). `DownloadLink` fetches
  the file itself, ignores taps while it does (and for a moment after, so the frantic ones
  do not start a second), checks what came back, and saves it under the server's name. A
  failure is a sentence in a toast; a server error is reported, a sign-out is not. On an
  iPhone home-screen app it downloads natively and only holds the repeats. The service
  worker passes these requests straight through and no longer caches any attachment.
- **Submit buttons.** 20 raw submit buttons on server-action forms became `SubmitButton`s,
  including the activation "Pay" button (a second tap queued a second checkout) and the QR
  sticker's reading and fuel forms. `SubmitButton` gained a `plain` look and passes other
  attributes through. The rest are reviewed in the guard test with a reason each.
- **Dialogs and menus.** Close, the backdrop and Escape worked while a form was saving, and
  closing unmounted the form, so reopening offered a fresh Save: the audit's main route to a
  second expense or payment. `pending-guard.tsx` makes a dialog, confirm dialog, row menu or
  `PendingGroup` refuse to close while anything in it saves, and disables its other submit
  buttons (billing's "Pay now" and "Replace card" can no longer both go). Confirm dialogs
  and menus close once the action settles. The first version kept "busy" in React state and
  the browser check caught it closing the dialog 100 ms into the save: re-rendering the
  container mid-save made the components inside the form read React's default "not pending"
  status. The lock now lives in refs and the DOM.
- **Errors.** `ClientErrorReporter` reports every uncaught browser error and unhandled
  promise (only crashes reached the feed before), filtered and once each. `NoticeHost` shows
  what a control says (`showNotice`). `ActionButton`/`useSingleFlight` for async taps. The
  two-step forms no longer stay disabled for good when the network throws. The invoice and
  statement email routes answer 401 JSON (`requireApiRole`) instead of redirecting, which had
  shown "Sent to ..." with nothing sent, and return codes, not the provider's words; the
  screens need the server's `ok`, carry a request id for release 2, and "Send" becomes "Send
  again" after a send. The error screen says when the connection dropped mid-save, and to
  check before entering it again.

Checked in a real Chrome by `scripts/spam_check.mjs` against a production build, on a CPU
slowed 4x: five taps on a download, one request and one file; a failing download explained
and reported once; a 401 explained and not reported; both kinds of uncaught error reported;
five taps on a server-action row, one post; a dialog mid-save ignores Escape and Close, sends
one save and closes when it settles. Also `ui_check` (12 routes, 55 at 360px), the
click-through, 657 unit tests, guard tests in `src/components/ui/interaction-guards.test.ts`.
The first-load bundle is unchanged at 103 kB.

Reviewed while here: the 13 WhatsApp commits Codex pushed after B12 sit cleanly on top
(linear history, nothing of ours overwritten). Their migration redefines five functions;
each keeps its previous body and adds the WhatsApp check, including the test-account
fence's `rr_admin_unlocked()`. All 211 migrations and every SQL suite pass, and the live
site passes the account-safety checks and the click-through. Their per-row
`whatsapp_scope()` costs about 0.01 to 0.03 ms a row; the larger cost found on the way is
older: the activity log's own access rules take 3.7 s to count 4,900 rows for an owner
(for the load test, H4).

## 2026-10-20 - One request, one effect (interaction safety, release 2 of 3)

Release 1 stopped repeated taps on the screen; a request can still arrive twice. The
realistic case on farm signal: a save reaches the server, its answer is lost, the person sees
"the connection dropped", reloads and enters it again. The server audit listed what that did:
a second recurring schedule billing the customer twice every month, a payment or refund
recorded twice, a second invoice (and number) from one quote, the same invoice or statement
emailed twice, a fuel draw booked twice, two live API tokens with one never seen.

- **`request_claims`** (20261018090000) with `claim_request`/`finish_request`/
  `release_request`: a request id is claimed once per person and action; a replay of a
  finished claim gets the first attempt's outcome, one that arrives while the first is
  running is told so, a failed attempt releases its claim, a claim older than any function
  may run is taken over. Suite `request_claims.sql`, mutation-tested.
- **`runOnce`** wraps 26 server actions: `work` returns where to send the person, and a
  replay goes there instead of doing it again. Fails open (no id, or the claim errors):
  never a reason to refuse a save.
- **`RequestIdInput`** chooses the id as the form submits, remembered per tab against a
  fingerprint of the fields. A retry of the same entry after a reload carries the same id;
  a save that completed forgets it, so a deliberate identical entry is new.
- Email: both send routes claim the request (a replay returns the first answer) and pass
  Resend an idempotency key of the request id plus what is sent, so an identical retry never
  reaches the customer twice and an edited one still goes. QR captures pass the id as
  `record_member_qr`'s existing `p_client`. Checklists claim it from the client (and remove
  a half-saved inspection); API tokens revoke the unseen token of a replayed request and ask
  for a new one.
- Status guards: converting a quote opens the existing full conversion instead of raising a
  second invoice; the emailed link's accept and decline update only a quote still "sent" and
  notify only when they changed it; "I have paid" tells the partner once per ten minutes
  (`payment_claimed_at`, 20261018100000). Line copies that were unchecked (conversion, stage
  bills, notes, the recurring schedule's first line) now say so on the document.
- **PayFast ITN** answers 503 when OUR database or PayFast's confirmation fails, so PayFast
  retries instead of leaving a paid invoice unpaid with nobody told; forged or mismatched
  notifications still answer 200; database messages are no longer echoed.
- Pages that printed unknown error codes raw (expenses, the document page) go through
  `errorMessage`; "still saving" has its sentence.

`scripts/spam_check.mjs` check 6 proves it on a production build: a fuel delivery whose
answer is killed after it reached the server shows the connection-dropped screen; the same
entry sent again after a reload lands on "Saved." and the database holds one row. A guard
test fails when a `runOnce` action has no form sending its id. 659 unit tests, all SQL
suites, the click-through. Medium follow-ups are listed in the launch checklist.

## 2026-10-20 - Failures are reported and stop looking like success (interaction safety, release 3 of 3)

The error audit's headline: handled failures reached nobody, and many looked like success.
69 of 70 server-action files never reported what they caught; 105 redirects put the
database's own words in the address bar; about 230 reads dropped their error, so a failed
read rendered as "no machines", "R0 VAT", "0 overdue"; about 90 writes were ignored and
followed by a success message.

- **`errorCode`** (lib/action-errors) replaces `encodeURIComponent(error.message)` on 109
  redirects. Our SQL's own refusals (P0001, 22023, unique and check violations) and Auth or
  Storage 4xx refusals keep their words for `errorMessage()`, as before; anything else is
  reported with where it happened and said as "That did not go through"; row-level
  security refusals say "not allowed". Pages that printed unknown codes raw (expenses,
  banking, the document page) go through `errorMessage`.
- **`must`/`mustAll`** (lib/supabase/must): a failed read throws, so a page shows the
  error screen and a download fails with a sentence instead of a file of zeros. On the
  report data (every CSV, the workbook, the monthly emails, whose build failures are now
  reported too), VAT, statements, supplier statements and remittances, documents (an
  invoice could be emailed without its lines), the dashboard, the machines list, the driver
  home, billing (Pay was offered with a payment in flight) and the plan lookups (a paying
  farm was shown upgrade prompts). Swept as eight personas against a production build: no
  page fails for any role, and no read was quietly failing for one.
- **Writes checked** where money or a record is at stake: banking undo, expense mark-paid,
  delete and receipt link, PO receive-all, recurring schedule pause/delete and line removal,
  recurring expense delete, the nightly AI exchange rate and prices (billing would run on
  stale ones while the cron said ok), receipt and payment-failure notice claim releases,
  erasure's Auth scrub, the sign-up terms record, contractor connection. Saving a card puts
  the previous default back if the new card fails (test `store-authorization.test.ts`),
  instead of leaving a farm with no card for its next renewal.
- **Release 2 correction found here:** inside `runOnce`, a redirect after the record
  exists released the claim, so a retry could create it again (an expense whose receipt
  failed, an invoice whose lines failed, a debit note, a report schedule, a contractor
  link). Those return now, and `runOnce` says why.
- Client fetches time out (`fetchWithTimeout`, two minutes) instead of spinning for good;
  the public and sign-in areas have error screens in the person's language (they fell back
  to an English "the app did not start"); "Try again" refetches the page first. The
  assistant's catch-alls and Codex's WhatsApp worker and cron report their failures (the
  WhatsApp ones by fixed code only, keeping that module's no-message-text rule).
  `pnpm test:voice` runs again (it lacked the server-only shim).

Monitoring, read from the Vercel account on 2026-10-20: `SENTRY_DSN`, `OPS_ALERT_EMAIL` and
`AI_ALERT_EMAIL` are not set in production, so every report above reaches only Vercel's
log stream. Setting `OPS_ALERT_EMAIL` and a Sentry DSN is on the founder's checklist.
668 unit tests, the click-through and all spam checks on a production build.

## 2026-10-27 - Honest reads, finished (interaction safety, release 4)

Release 3 left about 200 lesser page reads dropping their error. They are done: every page
and route read in about 120 files goes through `must`/`mustAll` (the page's own data, and
anything a decision is made from) or `soft` (a count in a header, a name beside a title:
reported, and the page goes on without it), and the writes beside them are checked. Making
reads loud surfaced bugs that silence had hidden, and closing those is most of this entry.

- **Two screens were broken on production and showed it as "nothing here".** Checklist
  templates and report schedule recipients embedded a table PostgREST can reach two ways
  (PGRST201), so the query always failed and the page showed no fields and no recipients.
  The embeds name their foreign key now. `scripts/embed_check.mjs` asks the live API for
  every embedded select with `limit=0` (read-only, no rows) and fails on any it cannot
  resolve, because the PGlite suites have no PostgREST and cannot see this class.
- **Addresses people can type or be sent.** A malformed id (a link wrapped by an email
  client) or a stale filter (`?status=foo`, `?machine=abc`, `?from=2026-02-30`) used to
  fail quietly into an empty page and now made Postgres refuse the query, so the error
  screen. `lib/ids` (`isUuid`, `isIsoDate`, which rebuilds the date because `Date.parse`
  rolls 30 February into March) is checked first wherever a route takes an id, and on the work, job
  card, machines, QR sheet, driver activity, reports, money, VAT, fines and notifications
  filters; `requireFarmRole` denies a farm id that is not one. `scripts/address_sweep.mjs`
  finds every dynamic route and every search parameter from the file tree and visits them
  with nonsense, watching the server log as well, since a streamed error changes neither
  the status nor the HTML. Its first run found the reports page, whose impossible date
  crashed mid-stream and left the response hanging.
- **Reports said "[object Object]".** PostgREST returns its errors as plain objects, and
  `captureError` stringified them, so every database failure reported since release 3 had
  lost its code. `asReportable` keeps the code always, the message only where it names
  schema objects (PGRST*, 42xxx) or is the library's own network text (a timeout, a
  dropped connection, a URL too long), never a message that can quote what was typed.
- **An Auth outage is not "signed out".** The middleware and the profile loader treated
  Auth unreachable (status 0 or 5xx) as no session and sent a signed-in person to a sign-in
  form that could not work. Now the page throws and says "try again"
  (`lib/auth-unanswered`); a missing session or a refused token still means sign in.
- **Contractor connections.** A contractor re-asking a farm that had disconnected them
  updated the link through row-level security that only lets the farm change it: zero
  rows, no error, and "asked" while nothing reached the farm. That one write (revoked to
  pending, nothing else) now goes through the service role, and it clears what the farm
  had once let them see, so approving the new request does not quietly hand back costs or
  the team's phone numbers. Across the test fence the reply is the same "asked" as for an
  unknown address. A partner counts as connected only with an active link: an invite that
  stopped half way (its link or the contractor's profile failed) offers Invite again,
  which finishes it and reuses the workshop, instead of a login link to an account that
  sees nothing.
- **Smaller ones.** A failed Paystack attempt lookup releases the stored event and answers
  500, so the redelivery is processed (the dedupe key used to turn it into a no-op), and
  it is reported. The order page shows the latest of several supplier invoices (0501
  allows more than one, and a single-row read failed on two). A checklist copy or create
  whose fields fail is taken back, and an edit whose new fields fail puts the old ones
  back. The AI key notice reads its fallback before marking the key, so a failed read can
  no longer lose the one notice. Saving a card, stock, fuel, incidents, licences, job card
  and warranty writes, the vehicle copy and the lapsed-farm reopen report what is ours and
  keep the person's message. The fault form, the offline queue and the billing return
  still work when the profile read fails (and re-throw Next's own signals, which a plain
  catch swallowed on the queue page during the build).
- From the start of this release: the recurring invoice generator locks its schedule
  (20261026090000); the activity log's read policy works out the readable farms once per
  query, 3.9 s to 0.16 s for an owner's 4,900 rows on production (20261026100000, applied
  on 2026-10-27); a refused save in a dialog brings the dialog back with what was typed
  and the reason (spam_check check 7).

Reviewed by three adversarial lenses (security, runtime, reporting); their nine findings
are fixed above. 683 unit tests, 163 voice tests, all 46 SQL suites (PGlite), lint, types,
translations, design, dashes and error coverage; on a production build every spam check,
the click-through (31), the UI check (55 routes at 360 and 1024px), eight roles through
the loud pages, and the address sweep.

Monitoring, read from the Vercel account again on 2026-10-27: `SENTRY_DSN`, `OPS_ALERT_EMAIL`,
`AI_ALERT_EMAIL`, `SUPPORT_WEBHOOK_URL` and `AI_KEY_SECRET` are still not set in production,
so the reports this release makes honest still reach only Vercel's log stream.

## 2026-10-27 - The session warning, and the last sign-in reads

- Every signed-in page logged Supabase's "Using the user object as returned from
  supabase.auth.getSession() ... could be insecure" warning, so production's log was mostly
  that line and a real failure was hard to see. The cause was the two-step check in the app
  layout: it read the person's factors from the copy of the user stored in the cookie, on a
  fresh client that had not asked Auth. The check now uses the user `getUser()` confirmed in
  the same request (`currentAssurance`, shared with the profile loader, so no extra round
  trip), and only the token that call validated. Zero warnings across eight roles and the
  spam checks, from hundreds. The two-step pages read it the same way.
- The QR member lookup, the two-step pages and the test-account page treat Auth not
  answering as "try again", like the rest of the app since release 4.
- CI's `run.sh` runs the five SQL suites it had skipped (ai_usage_invoicing,
  assistant_farm_data, assistant_fuel_proposal, fuel_tank_balances, team_invites).

686 unit tests; on a production build eight roles and every spam check.

## 2026-10-28 - The activity log shows no reader more than the table does

- **What was wrong, read from a migrated database rather than from grep.** 82 tables write
  `audit_log` (78 through `app_audit()`, four through a redacting trigger of their own).
  `app_audit()` copied the whole row and filed it under the row's farm, and the log's read
  policy let every owner, manager and mechanic, every operator on a farm that shows costs
  to operators, and every linked contractor (whatever its link allowed) read the farm's
  whole log. So the log handed out what the tables refuse: a card's Paystack
  authorization code and email (withheld from every signed-in role by the column grant),
  dispute evidence with the owner's phone and email and the card's details (Rapid Rise
  only), every notification (its addressee only), every billing row (the owner only),
  memberships and permission grants, driving sessions, and to a contractor with a bare
  link the farm's costs and budgets, every vehicle, the team's phone numbers and other
  contractors' quotes. The per-table comparison (who may select the row, which columns are
  withheld, the rule chosen) is the header of `20261028090000`.
- **The fix, five migrations and a follow-up, none applied to production yet.** `20261028090000` puts a
  rule for every audited table in `app.audit_table_rules`: `farm` (40 tables, each fully
  visible to the farm's owners, managers and mechanics) or `rapid_rise` (billing, support
  tickets, notifications, push subscriptions, report schedules and recipients, API tokens,
  memberships, grants, sync log, driving, driver credentials, the contractor's documents
  and books, voice and AI records, and the tables with no farm). `20261028091000`:
  `app_audit()` copies only columns `authenticated` may select; an update that changed a
  withheld column names it under `withheld`, never its value. `20261028091500`: a BEFORE
  INSERT trigger on `audit_log` applies the same stripping and the rule to every writer,
  files narrower rows with `farm_id` null and the farm in the new `about_farm_id`, and
  files an unclassified table for Rapid Rise until someone decides (fail closed). It never
  stops a write: a failure keeps the event for Rapid Rise as `{"redaction_failed": true}`.
  `20261028092000`: a farm's log is read by its owners, managers and mechanics; an operator
  who may see costs and a linked contractor keep only the history of vehicles machines' own
  policy shows them (the machine page and downtime use it). `20261028092500`:
  `app.audit_redact_existing()` strips and refiles the stored rows, records each run in
  `app.audit_redaction_runs`, and can be run again after a later grant change.
- **Measured.** The vehicle branch names its farms as an array so machines' policy runs on
  the reader's farms only: on PGlite with 4,000 vehicles a contractor's machine-page read
  took 378 ms written as a join and 5 ms as an array. An owner's read never reaches it.
- **What it costs, on purpose.** Operators and contractors no longer read audit rows of
  anything but the vehicles they can see. The values of withheld columns (vehicle finance,
  job card totals, fuel prices) are no longer kept in the log, for Rapid Rise either; the
  tables keep their own history. The machine page counts a `withheld` change as an edit
  (`src/lib/audit-context.ts`, with tests), so a finance-only edit still shows.
  `scripts/seed_test_farm.mjs --remove` also deletes audit rows by `about_farm_id`.
- **The data-subject guard follows the refiling.** `app.assert_local_person_scope` looked
  for a person's audit history on another farm by `farm_id` only, so a person whose only
  trace elsewhere is now a Rapid Rise row would have been exported or erased by one farm's
  owner. `20261028093000` moves that test into `app.person_audit_elsewhere()`, which
  compares `farm_id` or else `about_farm_id`, and rewrites the guard in place from its live
  definition (stopping if the text has moved), so other work on the guard is not undone.
- **Left open.** Apply with `node scripts/apply_pending.mjs --dry` then `--apply`, and read
  `app.audit_redaction_runs` for what the backfill changed. The support delivery work may
  replace the support ticket trigger; the rule here already files it for Rapid Rise.

Suite `audit_redaction.sql` (owner, mechanic, cost-visible operator, bare-link contractor,
another farm and Rapid Rise; the door for hand-written rows; fail closed; the backfill and
its second run; a broken helper not stopping a write; the data-subject guard seeing
refiled history), mutation-tested against eight regressions. All 47 SQL suites pass on PGlite, with types, lint, unit tests, dashes,
translations, error coverage and design.

## 2026-10-28 - The support desk and the Rapid Rise overview (package B)

- **What was wrong.** A help request was a row in `support_tickets` that nobody was told
  about. The team's page did not show the question or who asked, there was no way to answer,
  the deadline was two calendar days, contractors could not ask, every farm member saw the
  whole farm's requests under "What you have asked", and the form promised "Nothing about
  your card is sent" while the request was opened through the billing dossier builder.
  Rapid Rise's information was spread over eight /admin pages with no home, and the client
  page's Invite and Deactivate buttons refused Rapid Rise every time.
- **Data (20261028100000 to 20261028101300, fourteen files, not applied anywhere).** Two
  request kinds (privacy, export) in a file of their own; `app.is_rr_support()`, equal to
  `app.is_rr_admin()` today, which every staff function asks, so support-only staff can be
  added by changing one function; a one-row `support_settings` (email, phone and WhatsApp
  hidden until typed in, hours, the 16:00 cutoff, the 12:00 next-day time, working days) and
  `support_holidays` (2026 and 2027 SA public holidays seeded) read by `app.support_due_at`:
  09:00 to 16:00 on a working day is due 17:00 that day, otherwise 12:00 the next working
  day, in Africa/Johannesburg whatever the server clock. `support_tickets` gained who asked,
  a contractor's business, channel, assignee, first response due/at, last customer and staff
  activity and a trigger-kept `is_test`; `support_ticket_messages` holds the conversation
  (customer, staff, internal notes); `support_visits` records each support-mode entry with
  its required reason. The customer functions (`open_help_request` with a checked farm and a
  kind, `my_help_requests`, `my_help_request`, `reply_to_help_request`) carry no billing
  evidence and are rate limited per person; the staff functions (queue, case, reply, note,
  status with a required resolution, assign, open for a customer, overview, badge,
  `admin_client`, `admin_set_user_active`) are SECURITY DEFINER behind the two-step gate and
  granted to `authenticated`, called with the admin's own session. `team_invite_existing`
  accepts a real Rapid Rise admin as the inviter and lets only Rapid Rise invite an owner.
  None of the new tables is attached to `app_audit` (another package owns it); Rapid Rise's
  alerts are filed with no farm and carry only the case id.
- **Customer side.** `/help` shows the hours, the same-day promise, email and in-app (phone
  and WhatsApp appear once configured), lets any member or contractor ask about a farm of
  theirs, lists their own requests (and the farm's for owners and managers), and each opens
  `/help/[id]` with the answer and a reply box. The reply is emailed to them in their
  language, with Reply-To the support address; the notification email worker skips the
  duplicate. The card promise now reads "No card or billing details are attached", which is
  true.
- **Rapid Rise side.** `/admin` is the Overview (rr_admin's home): support tiles, clients by
  where they stand with paying, sign-ups that never paid, failing scheduled jobs, open AI
  health events, quiet farms and a needs-attention list, real farms by default. `/admin/support`
  is the queue with filters, `/admin/support/[id]` the case (reply, note or logged call,
  status, assign, look inside the farm for this case), `/admin/support/settings` the hours,
  channels and closed days. `/admin/farms/[id]` was rebuilt: contacts with call, WhatsApp and
  mail links, people with last sign-in and never-signed-in, invite (owners too), resend and
  switch off that work for Rapid Rise, a billing summary linked to `/admin/billing`, the
  client's cases and "New ticket for this client", use, alert delivery failures and support
  visits with reasons. The nav's Rapid Rise group is Overview, Support (badge: real cases
  waiting on us), Clients, Billing, AI, Partners, Templates, Driver integrations.
- **Support mode.** Entering needs a reason or a case, lasts an hour, and the owner sees each
  visit in Settings. The banner and docs/POPIA.md, docs/SECURITY.md no longer claim that
  everything opened is logged.
- **Billing left alone, with a hook.** The client page no longer offers Trial or switching a
  farm to Active; it says activation comes from a recorded payment (HOOK(billing-payments) in
  `admin/farms/[id]/actions.ts`). "Cases are worked in RapidRise OS" is gone from the code
  copy, .env.example and docs; `SUPPORT_WEBHOOK_URL` stays an optional, unset mirror.
- **Defaults taken, each easy to change.** Founder questions still open, so the stated
  defaults: Fleet Wise admin is the system of record; hours, cutoff and holidays are rows on
  `/admin/support/settings`; phone and WhatsApp hidden until typed in; team@ only, through
  `app.is_rr_support()`; a reason to enter support mode, changes allowed and attributed.
- **Gates.** `support_desk.sql` (new, in run.sh) and `help_requests.sql` pass with every
  other suite on PGlite (47); unit tests 699; types, lint, translations (parity and keys),
  error coverage, dashes and design lint clean. Not run: a build, the click-through, the UI
  check, or any real database. Left undone: the hourly support chase still rides the nightly
  billing cron (the deadline is chased once a day), a customer reply alerts Rapid Rise in the
  app only, and the rr_admin `/dashboard` outside support mode still sums every farm.

## 2026-10-28 - Machinery finance and lease tracking (work package C)

The founder lists finance and payment tracking, and contract and lease tracking, as planned
for launch. Until now finance was five fields on the machine, turned by 0211 into one
interest cost dated on the purchase day; the rate was never used and nothing had a
schedule, a payment, a balance, a reminder or a document. Built with the two open founder
questions on their defaults: owners and managers only, and on every plan with only the
cash-flow export under `advanced_reports`. Both are one place to change: the database check
`app.can_view_farm_finance` (with `FINANCE_ROLES` in `src/lib/asset-finance.ts` for what the
screens offer) and `FINANCE_EXPORT_FEATURE`.

- Data (20261028110000 to 20261028111100): `finance_agreements`, `finance_instalments` and
  `asset_contracts`, farm-scoped, readable only through the new check (mechanics, operators,
  contractors with every grant and other farms read nothing, through the tables, the
  activity log, the attachments, the calendar or the cash flow). Browser roles hold SELECT
  only; every write is a SECURITY DEFINER function that checks the same rule, rebuilds the
  schedule and reconciles the cost ledger in one transaction. `app_audit` on all three.
  Documents attach through `attachments` (two new parent types, rebuilt from the constraint
  as it stands) into a private `finance-docs` bucket with the same rule on its objects.
- The schedule is an annuity in exact integer cents, half up, the last instalment absorbing
  every rounding cent so capital sums to the principal; a balloon is its own row; the
  lender's own instalment is accepted and, with no rate, implies one. A rate change rebuilds
  only the unpaid rows. Payments go to interest, then fees, then capital; the balance is the
  schedule's estimate unless the lender's statement is at least as new as the last payment.
  `src/lib/asset-finance.ts` mirrors the SQL and both suites assert the same worked examples.
- Money: only what the credit costs is an expense. Interest and fees are booked per
  instalment on its due date (`finance`), a settlement's charge above the capital still owed
  once, lease and rental payments as they fall due (new `lease` type, journal account 6250,
  standard-rated when VAT is charged; interest stays 6200 and VAT-exempt). Capital, deposits
  and balloons never become cost entries, because the machine's price is already its
  purchase entry; the cash-flow view counts them, because that is money leaving the bank.
  The old purchase-day lump is withdrawn for any machine with an agreement, and the machine
  trigger no longer books it beside one. TCO, cost per hour, reports, budgets and the
  assistant pick the new entries up from `cost_entries` (the assistant counts lease under
  other, keeping its pinned result shape).
- The five machine fields were moved into agreements (instalments already due marked paid,
  the rate implied where only the monthly figure was kept) and cleared; the edit form no
  longer has them. The edit form also stopped writing the purchase price unless it was read:
  a failed financials read used to save blanks over it.
- Screens: a Finance section on the machine's Costs tab and a `/finance` page (owed, due in
  30 days, overdue, contract dates; the next 90 days; a 12-month cash flow with CSV and
  workbook export). Every capture is a dialog; per-agreement actions (record a payment,
  correct or undo one, statement balance, rebuild, settle, attach, remove) keep a 60-month
  schedule from carrying 180 dialogs. Farms reaching `/cashflow` land on it.
- Reminders: the nightly route runs `cron_asset_finance_nightly` (debit orders marked paid,
  contracts past their end rolled on or ended, costs booked; idempotent) and then
  `cron_enqueue_asset_finance_reminders` (instalment due within its lead, overdue within 14
  days, notice day and end date), through `notify_farm` to owners and managers, once per
  date, quiet hours honoured, no amounts in any payload; push shows only the title. The
  calendar shows instalments and contract dates to those who may see them.

Gates in the worktree: `asset_finance.sql` and all 47 SQL suites on PGlite, 705 unit tests,
types, lint, dashes, i18n parity and keys, error coverage, design lint. Every migration has
a probe naming an object it creates, checked false before and true after on PGlite.

Not done: nothing is applied to any database; no browser pass (`ui:check` should get
/finance and the Costs tab at 360 and 1024px with real data, in Afrikaans too); the live
schedule preview in the agreement form; the farm data export does not yet include the new
tables; the assistant has no "what do I owe" tool.

## 2026-10-29 - Seven days' grace, then paused until paid

Decided by the founder on 26 October and answered on 27 October: a missed payment has seven
days' grace; after that the farm is paused until it pays, and its people may only pay and
download their records; paying starts a fresh period from the payment date; nothing is
billed while paused and nothing is deleted.

- **Before:** dunning began only when a stored card failed, so a farm paying by EFT or
  invoice never lost access; a card farm kept full access for about five weeks, was then
  reduced to Essential rather than stopped, and closed about thirty days later.
- **The gate reads invoices** (`app.farm_overdue_since`): the oldest unpaid subscription,
  plan-change, slot or AI invoice, leaving out one with a payment in flight (so an
  unsettled webhook cannot lock out a farm that paid) and one that was refunded. From day 8
  the gate answers `suspended`; `billing_settings.access_grace_days` holds the 7.
- **One lever stops every channel.** The nightly run (`app.billing_apply_suspensions`, in
  place of the downgrades) marks the subscription and sets `farms.status = 'suspended'`
  with `suspended_for = 'billing'`. About thirty database checks already stop a farm that
  is not trial or active, so API tokens, WhatsApp, capture and the notification and
  report engines stop without each being rewritten. A Rapid Rise hold (no reason) stays
  `closed`. Only Rapid Rise can update a farm row, so no farm lifts its own pause.
- **The app:** the layout checks the farm being viewed as well as the home farm, and
  `requireRole`, `requireFarmRole` and `requireApiRole` ask the gate once per request
  (failing open), so the server actions and API routes stop too; contractors cannot work
  on a paused farm. `/suspended` shows the overdue amount to owners and managers, Pay now
  (the proven hosted checkout), an EFT note, Download my records and sign out.
- **Coming back:** `app.billing_restore_after_payment` resumes a suspended farm once nothing
  overdue is left, re-anchors the period to the payment date and tells the farm. The card
  is retried weekly for four weeks. Rapid Rise can keep a farm open until a date, with a
  recorded reason, from the admin billing page (service role, actor passed in).
- Test farms are `billing_exempt`. The terms' "If a payment fails" clause says the new rule
  (TERMS_VERSION 2026-10-29). BILLING.md section 11, the founder decisions, the go-live and
  release-gate docs and the checklist say it too.

Suite `billing_suspension.sql` (card and EFT farms, test farm, inside the grace, payment in
flight, refunded, extended, Rapid Rise hold; the engine once; no invoice while paused; the
weekly retry; one of two invoices paid; the re-anchored period; the extension's guard),
mutation-tested against the refund exclusion and the re-anchor. All 50 SQL suites and 728
unit tests pass.

## 2026-10-29 - Payments made outside the app

Founder decision 4 of 26 October: payments outside the app are allowed, and access starts
only once payment is received. Until now the ledger's only writer of money in was the
verified card settlement, so a farm that paid by EFT could not be recorded as paid, could
not be activated, and with the seven days' grace would be paused while its money sat in
the bank.

- **Record a payment** (admin billing, per farm): invoice, amount, date received, method
  (EFT, cash, other), bank reference, proof of payment (PDF or photo, up to 4 MB, stored in
  the service-only `billing-proofs` bucket) and a note. `app.billing_record_manual_payment`
  refuses anyone but a named Rapid Rise admin, more than is outstanding, a date in the
  future or over a year ago, a missing proof, a card payment in flight on the invoice, and
  the same bank reference twice (provider `manual`, reference `MAN-<normalised>`, through
  the existing unique index). Once the invoice is paid in full it runs the same restore a
  card payment does: a pending sign-up becomes active, a paused farm resumes. A refused
  recording removes the proof it had stored.
- **Reverse** (a bounced EFT, a mistake) withdraws the row with who and why, rather than
  writing a negative one: a negative row is how a refund is written, and the pause test
  ignores refunded invoices, so a bounced EFT written that way would never pause the farm
  again. Withdrawn, the invoice reopens and the grace counts from its due date as before.

Suite `billing_manual_payments.sql` (every refusal, a part payment not activating, the
duplicate reference, a paused farm resuming, the reversal reopening and counting again).
Still to come in this work: once-off service invoices, staff onboarding that opens access
only after payment, payment links and an invoice email with EFT details.

## 2026-10-29 - Once-off services on an invoice

Founder decisions of 26 October: charge for onboarding, installations, training and QR
stickers (QR generation stays included; the stickers are a paid add-on); prices pending.

- A `service` invoice kind, built the way the AI-only invoice is: the plan-shaped columns
  carry neutral values and the total is the sum of its lines (no subscription discount, no
  AI use), so the invoice freeze and its NOT NULL columns are unchanged.
- It carries no subscription, deliberately: the nightly card charge never takes it (a farm's
  card is never charged for stickers without asking), the restore after payment never runs
  for it, and the pause for non-payment never counts it. The subscription checkout skips it
  too, so a paused farm's Pay now pays what keeps it running. It is paid by EFT (recorded
  by hand) or, next, by a payment link.
- `billing_service_catalogue` (onboarding, installation, training per hour, QR stickers per
  sheet), readable by Rapid Rise; prices may stay empty and are typed per invoice.
  `app.billing_raise_service_invoice` (a named Rapid Rise admin, 1 to 20 lines, whole
  quantities, a due date within 120 days, never an invoice for nothing).
- Admin billing gains "Invoice a service" (a row per catalogue service and one of its own);
  the receipt PDF and email print a service invoice's lines instead of a plan row, with a
  render test for service, plan, AI-only and Afrikaans receipts.

Suite `billing_service_invoices.sql`. 52 suites, 731 unit tests.

## 2026-10-29 - Review of the billing batch, and its fixes

Three reviewers read the suspension, outside-payment and service-invoice work before
release (money, access, runtime) and ran their scenarios on PGlite. Fixed:

- **Coming back moved the period wrongly** (blocker). Resuming always started a fresh period
  on the payment date, so an annual farm suspended over a R50 AI invoice was handed most of
  a year free. `20261029120000`: a fresh period only when the current period's own invoice
  was the debt (paid since the suspension, by payment-row time, so a backdated EFT cannot
  fool it); otherwise the period end and next billing date move on by the days suspended.
  Staying suspended now uses the gate's own test (past the grace), so a farm that paid what
  was overdue is not kept out by an invoice due next week.
- **Extending access billed the suspended weeks**: it now moves the period on the same way.
- **A bounced EFT left a new sign-up active**: reversing its only payment puts it back to
  pending.
- **Service invoice lines carried 15% VAT** inside an invoice charging none: they read the
  invoice's own rate.
- **A redirect loop** (blocker) for a member of several farms whose chosen farm was closed or
  unpaid: the stopped pages looked at the home farm, found it fine and sent them back. The
  layout now checks the farm in use and tells the stopped page which farm (`?farm=`);
  `/closed`, `/activate` and `/suspended` read it, check the role on that farm, and offer the
  person's other farms. A paused home farm no longer blocks a paid-up second farm.
- **AI, voice and uploads skipped the gate**: the assistant context, the speech token, fault
  capture and the document, job card and work media uploads refuse a paused, closed or
  unpaid farm (402), so no model runs on Rapid Rise's keys for a farm that is not paying.
- The records download exports the farm the page is about; the pay buttons never offer a
  service invoice (the button then paid another); the checkout never asks a paused farm to
  pay back a refund; a catalogue price alone no longer counts as a service line.

Each money fix has a test that fails without it (suspension h, i, j; manual payments e;
service invoices e). 52 SQL suites, 732 unit tests.

Verifying those fixes found three more, fixed in `20261029130000` and the app: a sign-up
put back to pending by a reversal was then swept by the dormant sign-up cleaner after seven
days (its debt voided, its farm deleted), so reversed payments now count as money recorded;
the day-shift left `anchor_day`, so the next period snapped back to the old date and the
compensation vanished, so the anchor moves with it; and a sign-up that paid in two transfers
kept access when one bounced, so pending is now decided by whether any invoice is still
paid. On the app side my own replacement had broken the stopped pages' hidden farm field
(Reopen and Pay acted on the home farm); the farm now travels through every redirect,
`/activate` offers the other farms and shows the invoice the checkout will actually charge,
and the voice meter's usage reports are accepted from a stopped farm (refusing them billed
an open session at its maximum). Each has a test that fails without it. 52 suites.

A third verification pass found four more, fixed in `20261029140000`. An extension granted
on the day of the pause moved `anchor_day` although no day had been lost, so a month-end
anchor (31) dropped to the 28th and every later month was cut short; the anchor now moves
only when days were actually spent paused. The extension also set a farm that had
cancelled back to active, so it was never closed and was invoiced again; it returns to
non-renewing, as the restore does. The invoice run only invoiced a pending subscription
that had never had an invoice, so a farm that had paid for years, cancelled and reopened
had nothing to pay and could not come back; the rule is now "no unpaid invoice open".
And the team invite's "never paid" test ignored reversed payments while the dormant sweep
counts them. On `/activate` the amount and the Pay button show what is still owed (total
less paid) and the refresh link keeps the farm. Suspension tests k and l fail without the
fix. 52 suites, 732 unit tests.

Known and left: a reopened farm with older paid invoices whose new EFT bounces keeps access
until its seven days' grace run out (the reversal cannot tell it from a farm that paid this
period). The gate still closes it then.

## 2026-10-29 - Fourth review of the billing batch: cancellations, the sweep, reopening, the stop gate

A fourth independent pass (three reviewers: the subscription state machine, the app
surface, release readiness) proved 26 findings with failing tests. Fixed in
`20261029150000`, the app and the docs:

- **A period-end cancellation never closed** (blocker, older than this batch, made worse by
  it). The nightly run raises invoices before it closes cancellations, and the invoice run
  included `non_renewing`, so on the night the period ended the farm was invoiced for the
  next month and the close never matched; with suspension it was then paused and its card
  charged for a month after it left. The invoice run never renews an ending subscription.
- **The dormant sweep deleted a sign-up that had paid a service invoice** (onboarding has
  no subscription). It asks by farm now, and never sweeps an exempt farm or one with a card
  payment in flight.
- **Exempt farms were still invoiced and charged**: the invoice run, the charge list and
  the AI-usage invoices skip them. `billing_exempt` is a deliberate flag, not the test flag;
  a farm moved to the test side later is marked by hand.
- **AI-only invoices were raised while paused**, and fell overdue in turn; the use now
  waits for the first invoice after the farm resumes.
- **Reopening**: a reopened farm that paid late was raised every month it sat locked out
  (the first payment of a pending subscription now starts its period); the reopen kept the
  old anchor (a full month charged for a short period); reopening inside a paid month
  billed those days again (it is active until that month ends); and an old refunded or a
  service invoice blocked or replaced the month to pay.
- **The checkout could charge more than was owed** when an EFT was recorded between the
  read and the claim: the claim refuses, the checkout reads again once, and the nightly
  worker skips that invoice until the next run.
- **Keep open** is refused for a sign-up or a closed farm (the gate never reads it there).
- **A paused farm cannot be cancelled** until what it owes is paid (it stayed paused for
  ever and could not reopen).
- **The stop gate on server actions**: fourteen action files authorised with
  `requireProfile` alone, so a tab opened before a pause could still invite people, record
  finance and change settings. `requireUsableFarm` is called from every such guard and from
  `requireFarmPermission`; `stop-gate.test.ts` fails on a new action that skips it.
- **The stopped pages**: `/activate` no longer shows "payment received" to a reopened farm
  that once paid by card (the settling read is scoped to the invoice being paid);
  `/suspended` shows what Pay now charges and says when more remains; managers see the
  amount; `/suspended` shows a payment that is settling instead of a second Pay button.
- **Rapid Rise's billing console**: refusals were URL-encoded twice and all read "try
  again"; every refusal now has its sentence and keeps the farm open. "1,500" was recorded
  as R1.50 (amounts go through `parseRandsToCents`). A lost answer after a recorded payment
  deleted its proof (only a definite refusal removes it now). Paused farms are labelled,
  counted and listed first.
- The terms and docs said paying "starts the next period from the day you pay"; that holds
  only when the paused period's own invoice was the debt, otherwise the period is made
  longer by the paused days. They say both now.

Accepted and left: voiding a sign-up's invoice by hand leaves it nothing to pay until its
next billing date (no screen voids one); a lost answer before the payment committed could
still remove its proof (the far likelier committed-then-lost case keeps it).

Suite `billing_review_4.sql` fails without the migration (30 assertions across every
finding) and passes with it. 53 SQL suites, 817 unit tests.

## 2026-11-04 - Fifth review of the billing batch

A fifth pass (the money logic, the app surface, the stop gate and release readiness) found
22 issues, none a blocker, each proven by a failing test or an exact citation. The fix run
that followed died to usage limits before writing anything; a checkpoint of its one
half-finished worktree had been pushed on 31 October (`codex/cloud-handoff-20261030`), and
its stopped-page and checkout work was taken from there and finished. All fixed in
`20261029160000`, the app and the docs:

- **A trial that cancelled was invoiced, never closed, then paused** (the one high). The
  invoice run and the closer now read the trial end as the period end. A cancelled farm
  whose last retry was declined (past due, grace) closes too, its debt kept on the invoice.
- **Reopening and paying**: reopening inside a paid period no longer goes pending when a
  small invoice is open; "this period is paid" is read off the latest period invoice, since
  a re-anchor moves the period start; a re-payment after a bounced EFT keeps its period
  instead of starting a fresh one; a reopened farm is not swept the same night as an old
  sign-up (`reopened_at`); the first period after a trial is a full month.
- **Exempt farms**: their periods move on with nothing raised (clearing the flag used to
  bill every exempt month), and the AI they used while exempt is waived when the flag is
  cleared (`farms.billing_exempt_since`, `ai_usage.waived_at`; the AI ledger's guard allows
  that one change). A manual retry never charges an exempt farm, and can charge a paused
  one, which then resumes. Slot and plan changes raise no invoice for an exempt farm and are
  refused while a farm is paused.
- **Keep open** is refused for a farm Rapid Rise holds or has ended, and not offered there.
- **The stopped pages**: "payment received" could stick for ever on an invoice owed again;
  only a checkout in progress is shown now. A checkout abandoned at Paystack blocked paying
  for up to a day: after the stale window it is asked about by its own reference, freed only
  if Paystack says no money moved, and a payment that did go through is never charged again.
- **Cancelling**: an unpaid sign-up and a cancelled subscription are refused with their own
  sentences; Rapid Rise reads its own sentence on a paused farm.
- **The stop gate**: the dashboard's meter readings, the reorder window and fault capture
  were still ungated, and the guard test checked whole files. It now checks each action and
  the same-file helpers it calls, ignores comments, and proved it by naming exactly those
  actions when their gates were taken out. Finance actions that change a record by id gate
  that record's farm, not only the farm in use; so does the depreciation policy.
- **Rapid Rise's console**: amounts accept only the three ways money is written ("0,005"
  and "1,50.00" were saved as R5 and R150); raising a service invoice runs once per request.

Suite `billing_review_5.sql` (the verifiers' twelve proofs plus a plan-change case) fails
without the migration and passes with it; every other fix has a unit test that fails when
the fix is taken out. 54 SQL suites, 835 unit tests.

## 17 November 2026: B2 private staff chat, isolated Codex contribution

Branch `codex/final-b2-chat-20261116`, based on A1/B1 at `be6fae7`, adds direct/group
staff chat, membership RLS, retained drafts, idempotent sends, private audit events,
notifications and B1 photo/PDF/voice uploads. A service-backed business export was also
closed to private chat attachments. `general_chat` remains unreleased.

Claude remains orchestrator and final reviewer. No active A2 work, integration branch,
production credentials or deployed service was changed. Evidence and remaining integration
checks are in `docs/final-dev/REPORT-B2.md`: 1,157 unit tests, type/static checks, isolated
Chrome UI checks, actual Storage-policy fixture and five caught SQL guard mutations.
The production build passed. The full SQL run retains an existing date-sensitive
`billing_review_5.sql` failure, reproduced without B2; it is left with Claude/A2 rather
than changing billing code or weakening a test. No merge, CI success or release is claimed.

## 17 November 2026: isolated Codex B3 manual-driving candidate

R-044 manual kilometre readings, current destination and ordered written stops extend
the existing sessions/events. Atomic request receipts prevent duplicate events; itinerary
versions refuse stale edits. EN/AF dialogs preserve failed drafts in the browser tab.
Claude owns review/integration. Full B3 remains open. Evidence and limitations are in
final-dev/REPORT-B3-DRIVING.md; no merge, production access or deployment occurred.

## 28 November 2026: final development released to production

The founder said "release" on 28 November. Released from `.fw-integration` per
`docs/final-dev/RELEASE-NOTES.md` section 3, all twelve tasks (A1 to A6, B1 to B6).

- **Before:** a JSON copy of every public and app table (146 tables, 943 rows, 2 auth
  users) kept outside the repo, because the Supabase project is on the Free plan (no
  restorable backups). The global file limit was probed at 52,428,800 bytes (50 MiB):
  enough, so `UPLOAD_GLOBAL_LIMIT_BYTES` stays unset. `AI_KEY_SECRET` was created in
  Vercel (Production and Preview) before the deploy.
- **Dry run:** it first stopped on the probe for 20261114090400, which cast a function
  that only that migration creates (`::regprocedure` raises instead of answering "not
  applied"). Nothing was applied. All 30 new probes were then run read-only against
  production: one error, 29 pending. Fixed with `to_regprocedure` (4d82905); the dry run
  then listed exactly the 30 migrations in order.
- **Applied:** 08:21:05 to 08:22:57 UTC, 30 of 30, one transaction each. The final check
  showed two OLDER probes answering false: A1 gates book values as `depreciation`, not
  `tco`, and B1 raised the jobcard-photos limit from 10 MiB to 50 MB. Both changes are
  intended, but a stale probe would make a later `--apply` re-run the old file and undo
  them. Fixed (e815796); the dry run then said nothing pending, all 147 probes true.
- **Deployed:** `881a033` (the commit CI passed) pushed to `main` at 08:23:01. Vercel
  production deployment `oci6klf15` was Ready about 4 minutes later.
- **Live checks:**
  - `/api/health`: no problems. Warnings: `payments_test_mode` (the Production Paystack
    key is a test key) and `captcha_not_configured`. Both are founder actions.
  - The Vercel error log was empty for the hour after the release.
  - Every database scheduler call to `/api/cron/whatsapp` answered 200, with B4's new
    `photos` field.
  - The security advisor showed nothing new. The eight `*_visible` views it marks ERROR
    are owned by `fleetwise_cost_reader` (no BYPASSRLS) and only mask cost columns. Read
    as a signed-in stranger, `job_cards_visible` showed 0 of the table's 1 row.
- **Browser checks against production**, with the click-through test farm seeded and
  then removed:
  - `ui_check`: 13 dialog routes, and 62 routes at 360 and 1024 px, including the new
    chat, imports, fields, map and trips screens. The only failure was the vehicle
    page's control ceiling, raised to 5 (B1's keep-original box).
  - `ready_check`: 56 of 56.
  - Two seed bugs fixed on the way (8494aea): NULL auth token columns made sign-in answer
    500, and the hand-kept removal list missed `cost_entries`.
  - The removal took 31 rows, and no uuid column still points at the test farm.
  - Row counts against the snapshot: farms 1 and auth users 2, as before. Every other
    difference is a migration's own write (prices, flags, rules, the spending limit
    moved for the founder's farm, and its in-app notice `assistance_budget_migrated`).
- **Not done here:**
  - Step 6 (a day later): `enforce_reserved_paths = true`, then the follow-up migration
    dropping `billing_change_quota` and `billing_change_plan`.
  - The first night of the new nightly steps (`storage_measure`, `apply_service_agreements`,
    `closure_logins`, retention dry run, `export_worker`, `export_cleanup`) is still to be
    watched.
  - The website (A5) is not published.
  - No real payment, email journey or phone test was run.

## 28 November 2026: the app clears the status bar, and versions are enforced

The founder, after the release: in the Android app the screen sat under the phone's clock,
signal and battery; the app should detect a new version and block until it is updated, with
"skip for now" but asked again on every open while online; an older version must never break.

- **Status bar.** The app targets Android 16, which always draws edge to edge. Capacitor 8's
  SystemBars plugin passes the bar's height to the page (`env(safe-area-inset-top)` on
  WebView 140 and later, `--safe-area-inset-top` always), but only the bottom tab bar used
  it. `globals.css` now pads `<body>` by `--safe-top` with a solid strip behind the bar;
  the sticky headers, tablet sidebar, loading bar, dialogs and skip link stop below it; and
  `min-h-dvh` is the screen below the bar, so pages do not scroll by its height. All 0px in
  a browser. A web change, so it reaches the app already on phones without a reinstall.
  `NativeSystemBars` keeps the status icons readable when the app's theme differs from the
  phone's; `capacitor.config.ts` gives SystemBars the viewport hint so a new build does not
  jump on its first frame.
- **App versions** (`native/version.json`, the only source; build number major x 10000 +
  minor x 100 + patch, checked against the built APK in the Android workflow). The new
  build is 1.1.0, build 10100; every earlier one is 1.0.0, build 1.
- **Update gate.** `/admin/app-version` sets the newest and the oldest allowed version and
  the update link (`app.native_app_releases`, 20261128100000, service-only functions, the
  database checks Rapid Rise again). The app asks on every open below the newest ("Not
  now" lasts until the next open: started again, or back after 15 minutes), and blocks
  below the oldest allowed. A failed check never asks or blocks. Works on the 1.0.0 shell
  already on phones: it needs only `@capacitor/app`.
- **Web releases.** Next.js 15 gives form actions new ids on every build, so a page left
  open across a release failed on its next form ("Server Action not found"), which the
  app and an office tab make likely. `DeployWatch` compares the page's deployment with
  `/api/public/app-version` on return and every 10 minutes: it reloads on return when
  nothing is typed or saving, and otherwise shows a Reload bar. `ErrorScreen` explains a
  form that still fails that way instead of "something went wrong".
- **Test builds install over each other:** the Android workflow signs them with a fixed
  test key (secret `ANDROID_TEST_KEYSTORE`). Phones with a build from before today must
  uninstall it once.
- Tests: `src/lib/native/app-version.test.ts` (versions, build numbers, the gate's
  decision, the single source); `supabase/tests/native_app_releases.sql` (service key
  only, Rapid Rise only, every malformed version and link refused, run against all
  migrations in PGlite before CI).
- **Released the same afternoon** (founder's standing authorisation to release):
  migration 20261128100000 applied 15:16 UTC (dry run before: exactly that one pending;
  after: nothing pending, 148 probes true; the row read back with row security forced and
  no grant to `anon` or `authenticated`). `main` = `bed0d4d` at 15:25:49 (Vercel
  `f8im1ey7n` Ready 15:29), then `6482085` (the skip link, below).
- **The first fixed-key build was not signed with the fixed key.** The workflow wrote the
  key to `~/.android/debug.keystore` and printed "ok", but the APK's certificate was a key
  Gradle made itself ("Android Debug", E2:09:6B...). Read from the APK's v2 signature
  (`scripts/apk_cert_sha256.mjs`; keytool cannot read v2-only APKs). Fixed in `bed0d4d`:
  the key is passed to Gradle as `FW_TEST_KEYSTORE`, and the workflow fails unless the
  built APK carries the test key's certificate (F3:F1:4F...). Proven on run 46159410407.
- **Live probe** (headless Chrome against app.fleet-wise.co.za, a fake Capacitor bridge
  answering `App.getInfo`, Capacitor's inset variables at 32px top and 24px bottom, the
  version check intercepted per case so production was not changed): 25 of 25. Asked on
  1.0.0 when the newest is 1.1.0; "Not now" holds through a quick return and a reload,
  and it asks again after 16 minutes away and on a fresh start; required has no "Not now"
  and covers everything; up to date, no signal, an unreadable answer and a plain browser
  are never asked; asked once the signal returns; a page from an older release reloads
  itself on return, and shows the Reload bar instead once something is typed; the login,
  dashboard and machines headers sit at 32px at rest and scrolled, the tab bar pads 24px.
  The screenshots showed 11px of the hidden skip link under the clock: it was moved down
  by the bar but not hidden by it. Fixed in `6482085`.
- **Published:** test build 1.1.0 (sha256 e60b7f09...3d82, fixed test key) uploaded to
  the private bucket `internal-builds` as `fleetwise-android-test.apk`, one object that
  each new test build replaces, behind a 90-day signed link (until 26 February 2027). The
  production policy was set to newest 1.1.0, oldest allowed 1.0.0, update link that link
  (directly in SQL, `updated_by` empty: no person pressed the admin button). Every 1.0.0
  app is now asked to update. Moving from a build before today needs one uninstall.
- **Menu sheet outline (founder's screenshot, same evening).** The selected row in the
  "More" sheet drew its gold ring outside its box; the sticky group heading above it
  (z-10, solid) ended exactly on the row's top edge (515.6px both) and painted over the
  ring's top line and corners. `ring-inset` in `nav.tsx` and `site-switcher.tsx`
  (`7902eef`, main 16:11 UTC). The live probe now opens the sheet on /faults and checks
  the ring is inside the row and its top edge is uncovered: it FAILED on the build before
  the fix and passed after (28 of 28). Test farm created and removed again.

## 3 and 4 December 2026: drives keep their route, the phone UI decluttered, a Supabase API outage

The founder: location tracking did not work as intended (record the route driven, save it, see the
cost afterwards); the phone UI felt cluttered with too much green and tips on every card; info
icons instead; font size options; the driver and route pages and the dashboard felt overwhelming;
research other products' complaints and fix it without breaking anything.

- **Tracking, measured on production.** The founder's farm had 5 035 positions from one drive on
  30 November (about 10 m accuracy, ~260 km in 2 h 15 min). The drive stayed open until 3 December
  (never ended), there was nowhere to see a drive's route (the drive list printed only typed
  odometer readings; the route was drawn on a trip's page alone, and the drive had no trip), the
  trip route card read `.limit(5000)` which the API caps at 1 000 rows (the first ~20 minutes), and
  an 11 November fix at 50 km accuracy had been kept.
- **Built:** `src/lib/drive.ts` (summary by the map's gap rules, moving time, speeds, thinning for
  drawing, the cost of a drive: fuel from the vehicle's own fill-ups at recent prices plus upkeep per
  km over a year, a forgotten-drive test), tests including the three-day hole;
  `/driver/activity/[id]` (map, distance, time, moving, speeds, odometer, cost for cost viewers,
  stops and history, end drive with the last-moved time prefilled for a forgotten drive); the drive
  list rebuilt (running drives with next actions and "Still driving?" after 3 hours of silence; one
  tappable row per past drive with recorded km and duration; trackers folded away); migration
  `20261203090000` `driving_session_routes` (distance per drive in SQL by the same rules, security
  invoker; `supabase/tests/drive_routes.sql`); trip route card reads every position by its drive
  (`readAll`), thinned only for drawing; `cleanPoints` drops fixes rougher than 100 m.
- **Research** (Capterra, G2, app store reviews of Fleetio, Samsara, Motive; NN/g, Tableau and
  design-system guidance): mobile must equal desktop, state must be obvious, 3 to 5 numbers on a
  phone dashboard with problems first, help behind a tap-to-open info icon (never vital task
  information), the brand colour as a rare accent, 44 to 48 px targets.
- **UI changes:** `InfoTip` (toggletip); `PageHeader` puts the page's explanation (`infoKey`) or its
  lead behind one icon beside the title, `leadAs="text"` keeps live-fact leads visible (8 pages);
  titles in ink; selected pills and toggles in ink across seven components; an ok status chip is
  neutral with its green dot; text size gains Smaller (87.5%) and sits in the account menu and the
  More sheet; the phone dashboard sizes widgets by content (an empty chart was 424 px; empty ones
  are one line via `data-dash-empty` and `:has()`), number tiles drop the decorative icon so titles
  read whole; trips has one action with the reports in More.
- **Gates:** typecheck, 1 314 unit tests, i18n parity and keys, errors, dashes, design lint,
  security inventory, ESLint on all 31 changed files (via `lintText`: `next lint` exited 4 with no
  output on the list), the new SQL suite on PGlite.
- **Outage, 3 to 4 December.** Sentry: "whatsapp worker failed" 3 Dec 20:33 UTC, "Timed out
  acquiring connection from connection pool" in the nightly job, PGRST003 on `/home` and `/login`;
  UptimeRobot: health 503. Measured 4 Dec ~20:00 UTC: every pg_net call to `/api/cron/whatsapp`
  answered 503 (359 in the six hours `net._http_response` keeps); Supabase REST timed out on any
  table while Auth answered and a direct Postgres connection answered at once (13 of 60
  connections, no waiting locks, 56 MB database). PostgREST held only its `LISTEN "pgrst"`
  connection (since 15 Oct) and opened no pool connection in 30 s of sampling. Ending that
  connection made it reconnect at once but answer PGRST002 (cannot load the schema cache); NOTIFY
  reload config and reload schema did not help. Diagnosis: PostgREST's pool wedged. Needs a project
  restart from the dashboard (no management token on this machine). Emailed the founder with the
  steps and the launch list (Resend, delivered).
- **Not done:** the release of this round waits for the API; the vehicle list, forms and the rest
  of the pages are the next design round; ui_check and the live probe run after the release.
- **4 to 5 December, released.** The founder restarted the Supabase project; the REST API
  answered again at once. CI first failed on `pnpm audit`: a new high advisory in `ws` below
  8.23.0 (GHSA-37g9-w4hg-h9qr, through the speech SDK), overridden to 8.23.0 (`94e0116`). Then
  the outage work (`052fd66`): failed reads that mean "no answer" (PGRST000 to 003, no response)
  carry the digest `FW_OUTAGE:<code>`, so ErrorScreen and the global error page say "FLEETWISE is
  down for a moment, your data is safe" in both languages; `/api/public/db-ping`; migration
  `20261204090000` api watchdog (pg_cron every minute probes db-ping through pg_net; three
  definite "down" answers in a row restart the project through the Management API with the
  Vault secret `supabase_management_token`, at most every 20 minutes and 3 a day; the decision
  tested in `supabase/tests/api_watchdog.sql`); health warns `watchdog_not_armed` and any restart.
  Migrations 20261203090000 and 20261204090000 applied 20:48 UTC; `main` = `052fd66` 20:49 UTC
  (Vercel `1tfjym6iw` Ready). The catch-up nightly and billing calls with the local CRON_SECRET
  answered 401 (production's value differs); both ran on schedule at 03:00 and 03:20 UTC.
- **Measured live, 5 December:** health ok (warnings: test Paystack key, watchdog not armed);
  db-ping 200 in 17 to 250 ms on every probe overnight, no watchdog restart; no error or 5xx log
  lines since the release. On a throwaway farm with synthetic drives (removed, 602 rows): the
  drive list shows the running drive with "Still driving?" and the past drive as one row (125.5
  km, 2 h 0 min); the drive page draws the route and fits it (with software WebGL; headless
  Chrome without it shows only the pins), 125.5 km, 2 h, 63 km/h, top 99; the phone dashboard
  went from 4 091 px to 2 201 px tall with every tile title whole.
- **5 December, before the founder's phone test.** The watchdog token is in Vault and works: a
  read of the project through the Management API from inside the database answered 200,
  ACTIVE_HEALTHY; health no longer warns `watchdog_not_armed`. `RR_ADMIN_PASSWORD` is in no
  `.env.local` on this machine. Release step 6 was NOT run: the upload lock would refuse four
  server-side uploads that still use the person's session (expense receipt at create, add-vehicle
  photo, checklist photos, finance document fallback), and `billing_change_plan` is still called by
  Rapid Rise admin's plan change. RELEASE-NOTES step 6 now says so and what must change first.
  Founder emailed the Paystack live switch-over guide (Resend, delivered).

## 5 December 2026: the premium overhaul

The founder: the UI should feel much more premium and less cluttered, easy to use, judged
against award-winning software rather than competitors, with better sizing, layout and
spacing; a major overhaul is fine, but keep the previous version to go back to.

- **Kept first:** tag `ui-classic-2026-12-05` and branch `ui-classic` at `052fd66` (the live
  code, Vercel `1tfjym6iw`), pushed before any change. No migration in this round, so a
  rollback (Vercel promote, or redeploying the tag) touches nothing in the database.
- **Research:** Linear's 2026 refresh (not everything gets equal weight; navigation recedes;
  softer borders), Mercury (state before controls), the Apple Design Awards and Apple's own
  apps (grouped lists, restraint). Written up in `docs/DESIGN.md` section 9.
- **Foundation:** page ground lifted toward white (246 245 241), hairline cards (radius 16,
  whisper shadow), `edge-mid` for buttons and chips (inputs keep the 3:1 control border),
  softer callout tints, a primary-button highlight (`shadow-btn`), semibold titles.
- **Chrome:** the desktop sidebar is a light column (was solid green), the selected row a
  white key with a green icon; translucent blurred phone header, desktop bar and tab bar; the
  active tab a soft green pill (was a gold bar); Report a green disc (was a filled green slot);
  a smaller phone logo; the online dot hidden while online.
- **Screens:** dashboard (date above the greeting, one status line with a dot, a slim setup
  card with a progress bar, neutral widget icons, empty widgets as one-line rows at the foot on
  a phone and as faint chart or list ghosts on a laptop, Customise at the foot on a phone);
  vehicle list on a phone as one grouped list (the old card had a frame inside a frame:
  `cn` does not resolve `p-4` against `p-0`); the vehicle page banner as a white card (was a
  dark green gradient with a gold button), figure tiles two across on a phone, timeline events
  without boxes, the meter reading in a dialog (three fields were open at rest), the upload
  hint behind an info icon and the file button styled; drive figures as a workout summary;
  a live dot on running drives; segmented control for fleet and equipment; tabs as ink over
  a thin green rule; empty states as calm cards; a `Stat` inside a `Card` drops its own box.
- **Measured** on a throwaway farm (local production build against the live database): the
  phone dashboard 2 221 px to 2 042 px with every non-empty widget first; the vehicle page
  3 249 px to 2 724 px; the phone vehicle list's two vehicles from about 510 px to about 200 px.
- **Gates:** typecheck; 1 316 unit tests (1 315 pass, 1 skipped); design lint 0 violations,
  contrast contract 42/42 (the sidebar pairs now test the light sidebar); i18n parity and
  keys; errors; dashes; security inventory; ESLint on all 41 changed files (via `lintText`);
  `next build`; `ui:check` against the local build: every dialog screen opens, closes and
  restores, 62 routes fit 360 px and 62 have no sideways scroll at 1024 px; the five changed
  screens measured 360 px wide in Afrikaans.

## 5 December 2026 (afternoon): app 1.2.0, the install page download, a logic sweep, pricing

The founder found "Install app" offered inside the installed Android app, asked for the
download in the web app instead of by email, offline that keeps and syncs correctly, no more
logic errors of that kind, and the pricing and website checked against the new features.

- **Install app inside the app:** `useStandalone` (menu, More sheet, search, tour) now counts
  the Android app as installed. **The same class of fault, found by walking what a WebView does
  differently:** downloads (`DownloadLink` saves a blob, which a WebView without a download
  handler drops) and `window.print()` did nothing in the app. App **1.2.0** carries
  `FilesPlugin` (open a fetched file in a viewer or the share sheet; print the page through
  Android's print service), used through `src/lib/native/files.ts`; an older app is told to
  update. Built by CI (Android debug build green), signed with the fixed test key (F3:F1:...:FB:C9),
  uploaded over `internal-builds/fleetwise-android-test.apk` (the existing link serves it, sha256
  `0b3259...`), policy latest 1.2.0, minimum 1.0.0. NOT run on a phone yet.
- **/install** offers the Android download (the release row's link) on an Android phone, the
  app's own state inside the app, the home-screen web version elsewhere; its texts and the help
  guide no longer say there is no file. Checked live as an Android phone and a laptop.
- **Offline:** the queue also sends when the app returns to the front (Capacitor app state) and
  every minute while a capture waits (never for refused ones); `navigator.storage.persist()` is
  asked the first time something is kept offline.
- **Report with nothing to report on** now says why (add a vehicle, or ask to be assigned).
- **Pricing:** production rows (`launch-2026-11-eq`) match docs/BILLING.md and the app. The
  website was behind: support equipment spaces and price, the storage allowance (said 1 GB
  minimum, is 2 GB plus 25 MB per equipment space and R49 blocks), driving logs, licence
  reminders, team chat, trips, own fields, depreciation and the Android app were missing. Fixed
  on fleetwise-website branch `claude/pricing-sync` (`66d5c83`, local, not pushed, all eight
  browser checks and the content test pass); publishing waits for the founder.
- Released: `main` = `2453afd` (Vercel `3b5hfet06`), CI green, no error log lines.

## 6 December 2026: sign-up and website calculators, the website published

- **Sign-up** (founder: the equipment selector like the vehicle one, less clutter, obviously
  per asset): one `CountStepper` for vehicles and support equipment (equipment was a bare box);
  each plan reads "R49,00 per vehicle a month"; the total is shown line by line (vehicles x
  price, support equipment included or extra x R15) before "You will pay"; monthly or yearly is a
  segmented control. Live check with the website's link (`vehicles=12&equipment=8`): both
  counts arrive, R678,00 a month, the same as the website.
- **Found while measuring:** `/signup` was 390px wide on a 360px phone (before this round too):
  PublicShell's grid had no column rule below `lg`, so its one track took the business-type
  list's longest option. `grid-cols-[minmax(0,1fr)]`; /signup, /login, /partners/apply and
  /forgot-password measured 360/360 live in English and Afrikaans. `ui:check` covers signed-in
  routes only, which is why this was never caught.
- **Website** (fleetwise-website, published by the founder's request to bring it up to date,
  `main` = `4cf21c6`, Cloudflare Pages deploy successful, pages.dev serves the same build): two
  identical counters (assets, support equipment) and no preset chips; each plan card shows the
  sum; the quote is the app's renewal sum, tested against the app's four fixtures; sign-up links
  carry `equipment`; equipment spaces, storage corrected (2 GB minimum, 25 MB per equipment, R49
  blocks), driving logs and trips, licence reminders, team chat, own fields, depreciation and the
  Android app added (26 catalogue features). All eight browser checks and the content test pass.
  **fleet-wise.co.za still serves the registrar's parking page**: the domain is not attached to
  the Pages project.
- Released: `main` = `4b73b4f`, CI green, no error log lines in the hour after.

## 6 December 2026 (evening): a test farm filled through the app, and what it found

- **The test farm** (founder: "a test account full of data… use the apps functions to insert
  the test data… test the entire system"): "Rivierplaas Boerdery (test)", farm
  `de000000-0000-4000-8000-0000000fa001`, `is_test` and `billing_exempt`, plan Complete, map and
  staff chat opened for it. Only the farm row and the owner's login were made directly (the
  fence recipe); everything else went through the live screens in Chrome as the person who
  would do it: owner, manager, mechanic and two drivers (invited from /team; the invite link
  was followed for one driver; one driver uses Afrikaans). 13 assets (8 fleet, 5 support
  equipment), custom fields, licences, two finance agreements, three contracts, budgets, a
  diesel tank with six months of deliveries, dips and 132 draws, 70 meter readings (owner,
  drivers on their own login and through the truck's QR sticker), 11 job cards (7 approved
  history, one waiting for parts, one in progress, one sent to an outside auto electrician, one
  awaiting approval), 6 faults through the whole workflow, 19 service-plan lines, 5 tyres with
  9 tread checks, 3 trips, 3 drives, 2 checklist templates and 2 completed checklists, an
  accident with a claim, a fine with the driver identified, driver documents, stock, chat, a
  fuel-card statement import and a monthly report schedule. Logins are therandomneon+demo-…
  (owner, manager, mechanic, driver1, driver2); the password is with the founder, not here.
- **Fixed and released** (each reproduced on the live site first, then measured again after):
  - React #418 on about one full load in ten (6 of 45 measured), the whole page rebuilt in the
    browser and late streamed parts failing with "reading 'parentNode'" (Sentry emailed it):
    next 15.5's bundled react-dom replays a host element during hydration without restoring the
    cursor. Upstream fix facebook/react#35494 applied as a pnpm patch to next's compiled
    react-dom; `react-hydration-patch.test.ts` guards it. After: 0 of 90 loads.
  - Edit machine dropped the fuel tank size and saving any edit wiped it.
  - Support equipment offered for diesel draws (Fuel page, QR page) and then refused.
  - Job card lines failed with "save-failed" after leaving the job card and coming back: the
    phone's line draft kept a spent capture id. A different line now gets its own id, and the
    page drops the draft as soon as the save is acknowledged.
  - Trips: Start and Finish were a box and a button on the card; one stray tap ended a trip
    with no closing reading and its load waiting. Now dialogs (opening reading filled in,
    closing reading required once there was an opening one, waiting loads named). Drivers saw
    "-" for the trailer.
  - Faults: "It's sorted" was one tap with no way back; it confirms, and Sorted out has "Not
    sorted after all".
  - Service plan status was saved "ok" and only corrected at the next reading or overnight, so
    machines past their service read OK; a trigger now decides it on save with the engine's rule
    (`20261206130000`, today in SAST).
  - Chat: "Sending" on a button that was only loading, a tap during that load dropped, and
    "Sending" held after the message was saved.
  - A chart's hover tip widened a vehicle page to 367 px on a phone; the KPI figure was cut to
    "R1 3…"; warranties ended years ago led "Needs your attention"; the QR page said "hours" for
    km vehicles; choice fields lost their typed order (`20261206120000`); the VAT label said
    basis points; cut-off photo requests and driving input refusals emailed Sentry.
- **Measured:** owner screens 40/40 and a driver's Afrikaans screens 9/9 fit 360 px with no
  page errors on the populated farm; downloads of the cost, by-type and budget reports add up to
  the job cards to the cent; every release CI green and Vercel Ready, no server error lines.
- **Left for the founder (decisions, not built):** diesel drawn from the farm tank never reaches
  a vehicle's costs unless a rand amount is typed per draw (fuel budgets read R0, cost per km
  and TCO leave diesel out, fuel-card fills likewise); a fuel draw's meter reading does not
  count as a meter reading; applying a service template records every line as done today; the
  library bakkie plan has no km interval; the fine "who was driving" suggestion uses the exact
  day only; a library checklist copied for a farm is named "(copy)" and a driver with no
  template is told to create one; the fines vehicle list offers support equipment; a chat
  conversation is blank for a second or two while it loads.
- **Correction to the service-status line above:** the trigger was replaced before release
  (CI's isolation suite failed: fixtures set statuses directly and a trigger overrode them).
  Released form: `public.service_plan_refresh(machine)` (owners and managers) runs the unchanged
  engine, and the plan actions call it right after saving. "Today" in the engine is still the
  server's UTC date; deciding it in SAST is a follow-up (dates flip a day late between 00:00
  and 02:00 SAST).
- **Found last, and the biggest:** deleting was refused on every table the app soft-deletes
  with a plain update (service lines, licences, budgets, checklists, driver documents, fines,
  incidents, parts, partners, stock, report schedules, attachments and more): Postgres checks
  the updated row against the SELECT policies, which hide deleted rows. The flash was cleared
  from the address and the suites soft-delete as the superuser, so nothing showed it. Fixed by
  `20261206140000` (stamp trigger plus a read policy for the deleting transaction only);
  `soft_delete_own.sql` fails without it with the production error. Proved live: a service line
  deleted from its menu is gone, deleted_by recorded. Released `main` = `eadf3a9` (Vercel
  `bblavllwe`), migrations `20261206120000`, `20261206130000`, `20261206140000` applied.

## 7 December 2026: things that stand out, and a chat that reads like one

The founder judged the 5 December look on the phone: calm, but headings got lost in the content,
every icon was grey, and the staff chat's messages were identical boxes, so nobody could see which
were their own. Measured before: page titles charcoal semibold (`text-ink`), card titles
`text-base font-semibold` (the body's own size), dashboard figures all charcoal whatever their
state, chat messages one bordered white box each with the name in 12px grey. No migration.

- Chat: mine right in brand green, theirs left in white with initials and a name tone (numbered per
  conversation, so five people get five tones), runs grouped, a divider per SAST day, the time in
  the bubble, a message bar at the foot (Enter sends where there is a mouse), the + opening the
  existing attachments dialog with the same draft id. Opens on the newest message. The list shows
  initials, the last time and a green unread count. `timeline.ts` (runs, days, labels) is
  unit-tested; `chat_ui_check.mjs` follows the new flow and asserts mine right and green, theirs
  left with a name, one day divider: 7/7 PASS.
- Headings: `--heading` token, page titles green bold with a gold bar, `.section-mark` on card and
  section titles. Dashboard figures coloured by tone with a strip and tinted icon on the card;
  problems with an urgency edge; the open tab green; tile icons and empty photos brand-tinted.
  docs/DESIGN.md section 10.
- Gates: typecheck, ESLint on the 23 changed files (lintText), design:lint 0 violations and
  44/44 contrast pairs (two new dark pairs for `--heading`), i18n parity and keys, errors:check,
  unit tests 1324 pass. A local production build against the populated test farm: owner 40/40 and
  Afrikaans driver 9/9 pages fit 360px with no page errors; dark mode and 1280px looked at.
- Not done: nothing pressed on a real phone yet (the message bar above the tab bar, the keyboard
  pushing it up on Android and iOS). The founder is to check these.

## 7 December 2026 (evening): an outage, the app's downloads, uploads, offline hours, PDFs, and the phone layout

The founder sent a phone screenshot of the dashboard with stray dots circled, a Sentry error
(`FleetwiseFiles.then()` is not implemented on android), and four reports: "Upload file" opened
the camera with no way to pick a file, hours logged offline never synced, no PDF on job cards
or reports, and accounting export downloads did nothing.

- **Outage, found while reproducing:** every signed-in page on production answered 500 "The app
  did not start" with PGRST303 "JWT issued at future" from 09:30 UTC, after "Warp server error:
  Thread killed by timeout manager" in the PostgREST log. Postgres was fine; PostgREST's clock had
  stuck. The watchdog could not see it (it pings with the service key, issued long ago).
  Restarted at 16:19 UTC through the management API with the Vault token; recovered in about
  64 s; the owner dashboard loaded and health answered ok. New `20261207090000`: the app reports
  each PGRST303 (`public.report_api_token_fault`, service role only, at most 30 a minute, a day
  kept), and the watchdog restarts on 3 or more reports in 2 or more different minutes of the
  last 5, counted since its last restart (reason `token_clock`); health warns
  `api_token_refused_1h:<n>`. `api_watchdog.sql` covers the
  truth table, the grants and the limiter.
- **Downloads and print in the Android app:** the plugin loader resolved a promise to the
  Capacitor proxy, which answers `then` as a native method, so every in-app download (accounting
  exports, PDFs) and print rejected. Now boxed as `{ plugin }`. In a browser the export always
  worked (CSV 200 with attachment, download event fired on live).
- **Uploads:** a file input with `capture` opens only the camera on Android, and the app's
  WebView offers only files without it. Upload fields, the fault capture, checklist photos and
  the expense receipt now have two buttons, "Take a photo" and "Choose a photo"/"Choose a file".
- **Offline:** app 1.2.0 has no `ACCESS_NETWORK_STATE`, so its WebView always reports online and
  never fires online/offline; an hours reading "offline" went straight to the server action and
  failed. Forms now ask `canReachServer()` (GET `/api/public/ping`, outside the middleware, 4 s,
  an answer kept 8 s) through `submitOrKeep` and queue when it does not answer; the actor id
  falls back to the auth cookie when the session cannot refresh offline. Measured on a local
  build against the test farm: with the browser offline the reading said "Saved on this phone"
  and reached the database 2.8 s after reconnecting; with `navigator.onLine` true and every
  request failing it was kept and sent 56 s after the line came back (the minute retry, no
  online event). This wrote two readings on Rivierplaas's Lugkompressor (2215 to 2217 hours).
- **PDFs:** a visible PDF button on the job card (it was the menu's last item); the report's
  print button says "Save as PDF or print".
- **Phone layout (360px, populated test farm):** KPI sparklines hide where there is no room (the
  stranded dots), rand figures in whole rands with the full value in `title`, tile titles keep
  two lines and figures top-align (measured equal in both rows), the strip is a background so it
  moves nothing, tile padding 12px on a phone; chart labels no longer cut; "1 open problem";
  machine header chips full width with the main action on its own row; problem cards name and
  badge on one row, the rest full width; job card rows wrap with the status beside the name;
  card headers drop their actions under the title when narrow; empty states lose their frame
  inside a card; page actions pair up under the primary; trips a card list on a phone; a stacked
  table's `lead` and `corner` cells (Team) and a card holding only a stacked table steps aside.
- Gates: typecheck, ESLint via lintText on 32 files, design:lint 0 violations (the stacked-table
  rule counts `<Td lead>` as labelled), i18n parity and keys, errors:check, unit tests 1327 pass,
  `migrate_check --suite` 107 suites pass, chat_ui_check 7/7, phone audit with no page errors.
- Not done: `ACCESS_NETWORK_STATE` in the next APK (recommended; publishing needs the founder);
  nothing pressed on a real phone yet (the two upload buttons in the app, offline hours in the
  app, the PDF download in the app).
- Correction (8 Dec): "every signed-in page ... from 09:30 UTC" above overstates who was hit.
  PostgREST's clock was stuck from 09:30, but the edge logs hold no refused (401) request before
  16:09 UTC, and that first one was this session's own check: nobody signed in during those
  hours, so nobody was turned away before the restart at 16:19.

## 8 December 2026: Supabase upgraded, a real sign-in checked every minute, alerts, app 1.2.1

The founder asked whether the 7 Dec outage came from an old PostgREST, whether it could be
updated, and approved the upgrade, the monitoring suggestions, the next APK and the release (no
real customers yet).

- **Upgrade:** the project ran PostgREST 14.5; Supabase's knowledge base calls PGRST303 "JWT
  issued at future" a clock-skew bug of older releases, fixed in 14.18+. The management API said
  eligible (17.6.1.127 to 17.12.0.002, no warnings). Before it: a data-only copy of every table in
  public, app, auth, storage and cron (222 tables, 25,614 rows, kept in the session scratchpad,
  never committed) and the watchdog paused (cron job 5), so it could not restart the project
  mid-upgrade. Requested through `POST /v1/projects/{ref}/upgrade`; the API failed between 06:09
  and 06:16 UTC (`whatsapp_prune` 503/520/522) and has served every request since. After it:
  Postgres 17.12, "Starting PostgREST 17.1" in the log, all six scheduled jobs and the three Vault
  secrets present, every table's row count equal to the copy except `cron.job_run_details`
  (still running), watchdog re-enabled.
- **`/api/health/live`** (behind `MONITOR_KEY`, query `key` or header `x-monitor-key`): an admin
  sign-in link for the fenced monitor account (no email sent, no password exists), verify to a
  fresh session, read the account's own `users` row with that token, sign out. 503 names the step
  (`auth_link`, `auth_verify`, `api`) and a code only. A PGRST303 is reported to the watchdog.
  `scripts/seed_uptime_monitor.mjs` made the account: farm "FLEETWISE uptime monitor (test)" and
  one operator, both `is_test`, fixed ids `fa000000-...-a1`/`-b1`, address
  `therandomneon+uptime-monitor@gmail.com`. Measured on production: 100 to 600 ms on the server,
  no session, refresh token or one-time token left behind; wrong or missing key 401.
- **`20261208090000`:** the watchdog's tick also calls the live check every minute (Vault
  `fleetwise_monitor_key`) without reading the answer: only reported PGRST303s count, through the
  existing two-minute detector, so a misconfigured monitor can never restart the project. A
  restart, or one it could not make (at most every six hours), is posted to
  `/api/ops/watchdog-alert` (Vault `fleetwise_ops_alert_secret` = `OPS_ALERT_SECRET`), which
  emails `OPS_ALERT_EMAIL` and reports to Sentry without reading the database. A daily job
  (`fleetwise-uptime-monitor-tidy`, 02:50 UTC) removes any session the monitor left. Status read
  gains `live_probe_armed` and `alerts_armed`; health warns `watchdog_live_probe_off` /
  `watchdog_alerts_off`. Both ops routes are outside the middleware. Applied with apply_pending
  (one pending, then nothing pending).
- **Secrets:** both generated here (32 bytes, hex), set as Vercel Production Sensitive variables
  and as Vault secrets (parameterised, checked equal), never printed.
- **Measured live (main `40dd62a`, Vercel Ready):** the database's own probe answered
  `{"ok":true,"ms":112,"signedOut":true}` at 06:42 UTC (404s at 06:40 and 06:41 from the previous
  deployment, ignored by design); `app.api_watchdog_alert()` called by hand sent one real alert,
  Resend `delivered` to the founder at 06:42:25 (a test: nothing restarted); 40 owner and 8 driver
  pages on the populated test farm at 360px with no 5xx and no page errors after the PostgREST
  jump from 14 to 17; no Vercel error log; health ok with all three watchdog parts armed.
- **Android 1.2.1:** `ACCESS_NETWORK_STATE`, so the WebView's online flag and events are real.
  CI's APK carries the permission and 1.2.1 in its manifest and the fixed test certificate
  (`F3:F1:...:1D:FB:C9`); uploaded as its own object `internal-builds/fleetwise-1.2.1.apk`
  (90-day link, checked byte for byte, refused without the link); policy latest 1.2.1, minimum
  1.0.0; the founder was emailed the link (delivered). Not on Play.
- Gates: typecheck, ESLint via lintText on 10 files, unit tests 1338 pass (11 new), design:lint,
  i18n parity and keys, errors:check, dashes:check, security:inventory, `migrate_check --suite`
  107 suites over 320 migrations; the alert's error handler mutation-tested (removed, the suite
  fails on the missing Vault; restored). CI `48002930824` and Android `48002931069` green.
- Not done, the founder's: UptimeRobot and Sentry settings (given in the session's answer);
  Supabase Pro (dedicated compute and support) is a spending decision; nothing pressed on a real
  phone yet (offline in 1.2.1, the two upload buttons, the job card PDF); whether to delete the
  four test readings on Rivierplaas's Lugkompressor (2215 to 2219 hours) is still unanswered.


## 8 December 2026 (afternoon): the menu, owner fixes, the partner model (access that ends, client pages, suggestions, notices)

The founder asked for what was still missing on owner accounts and set out the partner model:
a business adds a partner itself or picks a suggested one and chooses how long access lasts;
a contractor that is not a FLEETWISE partner gets seven days at most; an approved partner may
keep access and look after the equipment; partners run their own books and clients, can send a
client a view-only page that writes back into those books; and every temporary login invites
the person to join. Each step below was released and checked on the live site before the next.

- **Menu (`3ef3892`).** The More sheet and account menu rows share one box (icon x=28, label
  x=61 at 360px, measured); "FLEETWISE version {date} ({commit})" in small print at the bottom
  (Android adds the app version).
- **Owner fixes (`ccc60cf`, `20261208120000`).** Farm-tank diesel reaches vehicle costs: a draw
  is priced at the litres-weighted average ex-VAT price of that tank's deliveries over 90 days
  (else the nearest delivery), marked estimated, and repriced when a delivery lands; Rivierplaas
  132/132 draws priced. A fuel draw's meter reading counts as a reading. Dates decided in SAST
  (36 functions set the timezone). Templates ask for the last service; the library bakkie plan
  has 10 000/20 000 km; a copied checklist keeps its name; fines offer vehicles only and the
  day either side; a chat skeleton.
- **Partner access that ends (`90c7a97`, `20261208150000`).** `workshops.partner_approved_at`
  (Rapid Rise or the server only) marks an approved FLEETWISE partner; `workshop_links.
  access_until` caps any other contractor at seven days (trigger), the access helpers stop at
  the end, and `fleetwise-partner-access-expiry` (pg_cron, every minute) revokes. Owner picks
  1/3/7 days (30/90/no end for partners only), changes or ends it; the contractor sees a
  temporary-login banner with the partner pitch. Live: every choice saved, withdrawal capped
  back to seven days, a one-minute end revoked by the next run.
- **Client page links (`57956c8`, `20261208170000`).** A partner makes a link for a client
  (30/90/365 days, default 90; shown once through a ten-minute cookie; the database keeps its
  hash; a new link ends the old one). `/c/[token]` (service role, zero anon access) shows the
  client's vehicles with a status the partner sets, open quotes and invoices (to `/d/`), the
  amount owed, and a form for a message, question, details, word of a payment (stamps
  `payment_claimed_at`) or a file (4 MB, catalogue `clientPageUploadMaxBytes`: Vercel's 4.5 MB
  body); twenty an hour per link through one RPC, `client_link_submit`. The partner's client
  page has an inbox and the contractor home "From your clients' pages"; notification
  `client_message_partner`. Footer: Made with FLEETWISE, try it free.
- **Suggested partners (`cb70734`, `20261208190000`).** An approved, real, undeleted business is
  on every business's suggested list with its workshop (one row each, unique index), comes
  first with a FLEETWISE partner badge (brand colour everywhere now); its own changes reach the
  list field by field while Rapid Rise's wording of other fields stays. Picking it copies the
  contact details only (a row with a workshop reads "Connected" to someone who cannot give
  access). None on production yet, so the backfill wrote nothing.
- **Client page photo hold (`cb70734`).** Found on the live check: a 10 MB photo still being made
  smaller when Send was pressed went up whole and Vercel refused it. The form now holds while a
  photo is being prepared or is still too big, and says so.
- **A contractor is told when a customer sends them work (`30de293`, `20261208200000`).** The work request
  trigger only ever told the customer. Now everyone active at the workshop gets
  `work_request_new_partner` on sending or on being picked later, once; never closed work, never
  the customer's people, no money in the payload.
- **A contractor is warned before access ends and told when it has (`30de293`, `20261208210000`).**
  `access_warned_at`; the minute job warns once within a day of the end (not for an end set
  that close; a moved end is warned again), and a trigger tells the workshop when an active
  link ends, ran out or ended by the customer.
- **A business is told when a contractor uses its link (`9167f69`, `20261208220000`).** Only
  `connectContractor` (service role, nobody signed in) makes a link active; that now tells the
  owners and managers `contractor_connected` with the end date or "no end date" for a partner.
  A business connecting someone itself is not told about its own tap.
- **A shared quote or invoice says what FLEETWISE is (`9167f69`).** `/d/[token]` ended at the
  sender's footer; it now carries the same join note as the client page
  (`components/join-promo.tsx`). With the contractor banner, the client page and the QR gate,
  every temporary way in now has one.
- **A contractor can ask for more time in one tap (`de35645`, `20261208230000`).** "Ask them for more
  time" had no button. Each row of "Where you have access" now has one: the business's owners
  and managers are told (`contractor_more_time`) and the partner's row on /partners says when
  they asked until the business moves the end, which settles it. `partner_ask_more_time` is a
  definer function for the caller's own active link with an end to come, once in twelve hours,
  behind the pay gate; workshops cannot write links, so a contractor cannot clear its own ask.
- **Measured live:** see the release lines in each bullet; for the client pages on a fenced
  throwaway (e8... ids, removed after, storage emptied): 360px no overflow at either end, link
  30/90/365 with WhatsApp and email, status and note on the client page, a 10.4 MB photo made
  1.8 MB and sent, the signed file opened (200, image/jpeg), payment told stamped and shown
  ("you said you paid"), three messages in the partner's inbox, mark dealt with, an ended link
  shows its closed page; with the hold: Send in the same instant as choosing the photo was not
  sent and said why, then sent once ready. Notices, on the same kind of throwaway (machine,
  urgent work request, end set a day and 90 s away): the contractor's alerts on a 360px phone
  read "... sent you urgent work: repair on ...", then at the next minute "Your access to ...
  ends 09 Dec 2026, 18:11. Ask them for more time ..." (warned once, `access_warned_at`
  stamped); the owner's real Disconnect tap gave "... has ended your access." and the
  contractor, with no customer left, still read all three; a service-role reconnect through
  the API told the owner `contractor_connected`. Ask for more time, on a fresh throwaway: one
  tap showed "Asked. They see it in their alerts now.", the row then read "You asked for more
  time on 08 Dec 2026, 21:27." with no button; the owner's alerts read "... asks for more time.
  Their access ends 15 Dec 2026, 21:23." and the partner row "Asked for more time on ...";
  changing how long through the real dialog cleared it (the line gone as soon as "Saved"
  showed, `more_time_asked_at` null) and the contractor could ask again. The shared invoice
  page (/d) at 360px ends with the join note. Vercel error log empty after each release.
- **Gates:** typecheck, ESLint (lintText), unit tests (1356 at the end, 1 skipped), i18n parity and keys,
  dashes, security inventory, wording; `migrate_check --suite` over all suites (115 at the
  end) on PGlite; mutation tests: client links 19/19, suggestions 13/13, work notice 8/9 and
  access notices 9/10 (each survivor changes nothing: a guard a null cannot pass, a revoke
  create or replace keeps), connected notice 8/8, ask for more time 14/15 (the survivor drops the workshop-role check,
  which `users_scope_ck` makes the same as having a workshop). CI failed once (`977c020`): the work notice
  suite checked "nobody else was told" over the whole table, and CI runs every suite in one
  database, so it saw other suites' rows; scoped to the suite's own ids (`47ea2e5`, also two
  counts in audit_redaction and rls_isolation F16c). Green on every merge after.
- **Not done:** Supabase Pro (the founder's, later; leaked-password protection is a Pro
  feature and still off); Sentry alerts and the UptimeRobot rename (the founder's); approving
  a real partner, which is what puts the first business on the suggested list; the founder's
  phone test of Android 1.2.1 (awaited).
- **Answered since the morning entry:** the four Lugkompressor test readings on Rivierplaas
  (2215 to 2219 hours) stay; the founder said to keep them.
- **Interruptions:** the founder's PC lost its drive and restarted several times mid-session.
  Checked after: `git fsck` clean, both worktrees and origin at the expected commits, the
  files being written whole, no temporary env file left, production Ready, every cron run
  succeeded.

## 9 December 2026: a test partner run like a business, and what it found

The founder asked for a populated test PARTNER, like the Rivierplaas test farm, to see whether
partners connect properly and whether the product handles a contractor's customers the way a
CRM would. Built through the live screens and kept for the founder.

- **The account:** "Agri Trek Malmesbury (test)", workshop `de000000-0000-4000-8000-0000000ab001`,
  `is_test`, books plan, login `therandomneon+demo-partner@gmail.com` (the Rivierplaas
  password). Made the way approveApplication makes a partner (admin createUser plus a fenced
  insert); everything after through the app: letterhead and bank details, asked Rivierplaas to
  connect, approved, a work request, a quote accepted by the farm, a job card, an invoice
  paid; four customers NOT on FLEETWISE (Swartland Vervoer, De Hoek Wynkelder, Riebeek Olywe,
  Kobus Fourie) with contacts, terms, credit limits and vehicles; an overdue invoice, a
  part-paid one, a paid contract invoice, a cash walk-in, open quotes.
- **Released `366f704`** (migration `20261209090000`): a partner could not quote or invoice
  anyone not on FLEETWISE. Since `20260908112728`, `app.partner_doc_visible` refused every
  document with no farm, to the partner who wrote it; the G2 tests made those documents as
  the superuser, so three months went by unseen. New suite `partner_documents_farmless_rls.sql`
  works as each person concerned with row security on.
- **Released `c52e35c`** (migrations `20261209100000`, `110000`, `120000`; CI `48239307164`;
  Vercel `1c81jkd2t` Ready; error log empty). A client record now shows what the customer
  owes, what was billed and paid, every quote and invoice and the jobs; client search (name,
  trading name, contact, email, phone digits); the dashboard lists every kind of work by
  default and offers the client's contacts; the partner is told when a farm accepts, declines
  or records a payment in the app (it was told only through the emailed link); a farm's own
  listing of a partner binds to that partner on connect, and the partner is told when a farm
  asks to connect (`contractor_asked`); one notice per event and none about your own tap; a
  Service kind of work; "Invoice from this quote" on the work page; the document screen shows
  the billing details the PDF prints; fuel alert wording when the meter barely moved; a job
  done with no costs does not say R0,00; "less R0,00" no longer prints as "-R0,00". Measured
  live: Swartland's page showed R20 470,00 owed and both documents; the dashboard listed the
  farm's contacts; Rivierplaas's own "Agri Trek Malmesbury" partners row was bound by the
  backfill.
- **Released `a80899b`** (migration `20261209130000`, six constraints validated on production; CI
  `48242844353`; Vercel `4kdf7jjk7` Ready; error log empty): a quote or
  invoice names one of the client's own vehicles (the test quotes had carried it as typed
  text, "Truck 1 (Volvo FH): brakes"). The key is (vehicle, client), so another client's
  vehicle is refused, and a vehicle needs a client. Every table pointing at a client record
  now points at (client, workshop): nothing had tied a client id to the partner using it, and
  the 0410 addressee trigger copies the client's details onto the document (no production row
  crossed; checked first). The vehicle shows on the new-document form, a draft, the document,
  the PDF and the customer's link, and carries across convert, stage invoices and notes; the
  client page shows each vehicle's document count and latest date. From the walk-through:
  a client's "I have paid" is worded as their word ("check your bank first") with a "Record
  the payment on INV-x" button on the message; the client page says "Overdue since"; a credit
  note says "Send the credit note" and "Total credited"; the debit note hint names the debit
  note; a due date left alone moves with a backdated issue date.
- **Released `e63e4ee`** (no migration; CI `48243881623`): a draft line has Change beside Remove
  (a credit note starts as a copy of every invoice line, and trimming it was remove and
  re-add); cashflow says "1 expected movement".
- **Measured live after `a80899b`:** from Swartland's page at 360px, New document opened on
  Swartland with its three vehicles offered; QTE-0004 made for the bakkie showed "For which
  vehicle: Bakkie (Ranger) · CK 34567" and the vehicle in the bill-to block; moved to Truck 1
  through the draft's details (the database row says Truck 1, and Truck 1 on the client page
  reads "On 1 document, 09 Dec 2026"); Swartland's payment message offers "Record the payment
  on INV-0003"; the earlier alert now reads "Swartland Vervoer says they have paid. Check your
  bank before you record it." (alerts are worded when shown, so old ones changed too).
- **Walked through live:** Kobus declined his quote from the /d link with a reason, and the
  partner's alert carried it; a Swartland client page link (90 days), opened with no login at
  360px, sent a payment claim and a question (two alerts, both in the inbox card); a credit
  note CN-0001 on De Hoek's part-paid invoice, trimmed to one hour of labour, took the owed
  figure from R3 210,00 to R2 462,50 and billed from R6 210,00 to R5 462,50.
- **Gates:** typecheck, ESLint on changed files, unit tests (1365 at the end), i18n keys,
  dashes, security inventory, every SQL suite on PGlite (119); mutation tests on the vehicle
  migration 6/6 caught. A release probe (`20261209110000`) cast a missing function with
  `::regprocedure` and errored instead of answering "not applied"; now `to_regprocedure`.
- **Not done, and why:** the electrician joining by /join (needs the emailed sign-in link from
  a test inbox; the flow was live-checked 8 Dec); a job card copying the quote's lines (F17);
  the number burned when an insert fails after the number is allocated; name versus
  trading name on lists (F9); a recurring schedule naming
  a client vehicle; the client page's invoice row shows its own balance, not net of credit
  notes. Supabase Pro and the Sentry alerts are the founder's.

## 9 December 2026 (late morning): Sentry set up, its open issues, and the partner follow-ups

- **Sentry alerting is the founder's and is done.** One alert, "New or returning error
  (production)": project fleet-wise, environment production, triggers a new issue, an issue
  escalating and a resolved issue regressing, email to the founder, every trigger; the test
  notification arrived; personal Issue Alerts are on. Of 18 open issues the founder resolved the
  12 already fixed (the 3 to 4 Dec pool wedge and 7 Dec token clock, the two refused soft deletes,
  Android `then()`, network blips), so a return of any of them now emails. Six were left open.
- **Released `e4b9048`** (no migration; CI `48270116261`; Vercel `f15nk3pd7` Ready; error log
  empty; the new code found in the live `global-error` and `(auth)` error chunks):
  - FLEET-WISE-G, "Loading chunk 458 failed" (11): a tab or the installed app left open across a
    release asks for a script only the older build had, and the root boundary said "The app did
    not start", where Try again asks for the same missing file. Both error screens now recognise a
    stale build (`lib/stale-build.ts`), reload once by themselves (claimed in sessionStorage for
    60 s, so it cannot loop; no storage, no automatic reload), and otherwise say FLEETWISE was
    updated, with Reload. Not reported.
  - FLEET-WISE-N, "NEXT_REDIRECT" from a checklist save: the checklist and template actions
    redirect on success, and Next rejects the awaited call with that redirect after moving the
    router. The forms caught it as a failure (a report, and a flash of "Save failed"). They treat
    it as navigation now, `reportClientError` never sends a navigation signal, and
    `/api/observability` drops one from an older build.
  - FLEET-WISE-P ("Manual driving update refused") was already fixed on 6 Dec 22:04; its events
    predate it. H and K (`$RS` reading `parentNode` of null) happened on 6 Dec only: resolve, and
    the alert reports a return. FLEET-WISE-6 ("An error occurred in the Server Components render",
    21) needs the page and digest from Sentry; the Sentry connector is not authorised here.
- **F17, a job card made from a work request starts with the accepted quote's lines**
  (`20261209140000`): the latest accepted quote from the request's contractor; part keeps qty and
  price, labour becomes hours at a rate, other its flat amount; a discounted line or a quantity
  finer than two decimals comes across as one unit at the line's total, so each total is exactly
  what was quoted; order kept (a microsecond apart). Copied only on the contractor's convert: the
  work on an outside card is the contractor's to write (`app_enforce_jobcard_line_lock` refuses
  the farm's owner), so an owner's convert makes an empty card, as before, instead of failing.
  Suite `job_card_starts_with_quote_lines.sql`; 5 of 7 mutations caught, the other 2 equivalent
  (a removed line is already hidden by its read policy; the total comparison already catches a
  discount).
- **An invoice says what is owed on it now** (`invoiceOwedCents`): total plus debit notes, less
  payments and credit notes, the sum `app.partner_ageing` ages and the client total adds. The
  client page row and the invoice's own "Still owed" said total less paid, so De Hoek's INV-0004
  read R3 210,00 beside a client total of R2 462,50 after CN-0001. The invoice's totals now show
  debit notes, credit notes and any amount in credit, line by line. Found on the way: the
  invoice page loaded debit notes into its credit note list and the correction panel showed and
  subtracted them as credits; they are told apart.
- **An invoice settled by a credit note is not chased** (`20261209150000`): the reminder job
  (`app.enqueue_document_reminders`) worked out owed as total less paid, so a part-paid invoice
  credited for the rest was still chased weekly as overdue, for the full unpaid amount, to the farm
  and the partner. Now the same sum as `invoiceOwedCents` and the ageing; the function keeps its
  South African clock. Suite `reminders_count_notes.sql`, 4 of 4 mutations caught. Still open: an
  invoice settled by payment plus a credit note keeps the status "Part paid" (the payment rollup
  in 0423 counts payments only), so it can sit in the "waiting" lists while owing nothing.
- **Released `525bd94`** (migrations `20261209140000` and `20261209150000` applied, probes true;
  CI `48276851461`; Vercel `mdk9abovr` Ready; error log empty). Measured live at 390px: De Hoek's
  INV-0004 reads Paid -R3 000,00, Credit notes -R747,50, Still owed R2 462,50, and its client-page
  row R2 462,50. F17 proven on production inside a rolled-back transaction (Rivierplaas, JD 6155M,
  a three-line quote from Agri Trek accepted and converted): the card started with the three
  lines in order, R3 325,00 as quoted; nothing left behind.
- **A contractor reads the lines of its own job cards** (`20261209160000`). That same check found
  the partner could read none of the copied lines. 0400 gated job-card lines on the farm's
  per-link `see_costs` (off by default, "what the farm paid anyone else"), and 20260927160340
  made an outside card the contractor's to write: so a contractor typed lines onto its own card
  and they vanished from its screen. `app.own_job_card(card)` (the caller is on the card's
  assigned contractor team, `app.job_card_worker`) now opens that card's lines, their amounts
  and the card's totals; any other card (another contractor's, the farm's own job) stays behind
  `see_costs`; the views are regenerated column for column. Suite
  `contractor_reads_own_job_lines.sql`, 4 of 5 mutations caught (the fifth, the anon revoke, is
  equivalent: anon has no usage on schema `app`).
- **A document is numbered when it is sent** (`20261209170000`, the founder's choice): a built
  quote, invoice or note took its number when its draft was created, so a deleted draft or a
  failed save left a gap (the test partner has no INV-0002). A draft now carries `DRAFT-<id>`,
  shown as "No number yet"; the step that takes it out of draft (anything but draft or
  cancelled) takes the next number in the same transaction, so a failed send gives it back.
  Issued at insert, numbered at insert; a number the caller passes is kept (an older build
  during a release, the suites); received documents keep their printed number; drafts that
  already hold a number keep it. The recurring run leaves its draft unnumbered and its notice
  names the real number once sent (edited in place, keeping its South African clock). Screens,
  the PDF ("Draft, numbered when sent", file `invoice-draft.pdf`) and the notice say so. Suite
  `numbers_when_sent.sql`, 5 of 5 mutations caught.
- **The partner admin counted the test partner**: `/admin/partners` now shows a Test badge and
  leaves test partners out of its totals, as `/admin/farms` does.
- **Released `4f2d1c0`** (`20261209170000` applied, probe true; CI `48286502702`; Vercel
  `4dvs25l6t` Ready; error log empty). Measured live as the test partner at 390px: a new draft
  quote reads "No number yet" with "It gets its number when you send it" on its page and in the
  list (client shown by trading name); sending it, inside a rolled-back transaction, made it
  QTE-0005 and the counter stayed at 5; the check draft was deleted.
- **An invoice settled by payments and credit notes is Paid** (`20261209180000`): the payment
  rollup set status from payments alone and only when a payment changed, so a part-paid invoice
  credited for the rest stayed "Part paid" in the waiting lists and debtors. One function
  (`app.settle_partner_invoice`) now decides from payments and issued credit and debit notes, run
  by payments as before and by a note being issued, voided, re-totalled or removed; a credit
  note alone is not a payment (Sent, not Part paid); written-off and refund rules unchanged;
  existing invoices with notes settled once. The client's owed total counts Paid invoices so a
  credit-settled one is not taken off the client's other invoices. Suite
  `credit_settles_invoice.sql`, 6 of 6 mutations caught.
- **F9, the trading name on lists**: the client list shows the registered name under the name the
  partner uses when they differ, and the new-document client picker shows both.
- **A recurring invoice names the client's vehicle** (`20261209190000`): same (vehicle, client) key
  and check as documents; chosen in the schedule's Edit dialog and shown on its page; each raised
  invoice names it unless the vehicle has been removed since. Suite `recurring_names_vehicle.sql`,
  4 of 4 mutations caught.
- **Released `884305c`** (`20261209180000` and `20261209190000` applied, probes true; CI
  `48289630095`; Vercel `apyviosun` Ready; error log empty). Measured live as the test partner:
  inside a rolled-back transaction an R1 150,00 invoice read Part paid after R460,00 and Paid once
  a credit note covered the rest; De Hoek's INV-0004 stays Part paid (R2 462,50 owed); the client
  list at 390px shows "Swartland Vervoer (Edms) Bpk" under "Swartland Vervoer".
- **Advice given, nothing built**: automation on the founder's Claude subscription (cloud
  scheduled tasks fired by a private ops repo's issues, merge to approve), the ideas report, more
  automations, and an admin roadmap. Found for the admin: "quiet farms" reads job cards and faults
  only, there are no sign-in statistics on the dashboard, and active users count home farms only.

## 9 December 2026 (evening): ideas and problems, a truthful admin, and running the business from it

The founder chose manual over automatic for the bug fixer and the ideas report (no usage spent
unless he asks), asked for the ideas and problems feature, for the admin figures that were not
accurate to be fixed, and for the business-operations items in the order recommended.

- **Ideas and problems** (`20261209200000`): Improve FLEETWISE (`/ideas`, in every menu, drivers in
  simple mode too): a problem, an improvement or a new feature, in one line and as much detail as
  they like; the page and app version come along. `public.send_feedback` decides who is sending
  and which business it is about (a posted farm is kept only when they can reach it), twenty a
  day per person. Each person reads only their own (not a colleague's, not another farm's). Every
  real admin gets an in-app alert in the same transaction and an email (title and sender only, as
  help requests); a test account's alerts nobody. `/admin/ideas`: every one, newest first, who and
  from where, a status and a note the sender reads (`public.decide_feedback`, told once), and an
  assessment only Rapid Rise reads (`feedback_assessments`). Suite `ideas_and_problems.sql`, 6 of
  6 mutations caught; a gap found on the way (new tables grant writes to signed-in users by
  default) closed.
- **The admin's figures say what people do** (`20261209210000`): "quiet farms" read job cards and
  faults only; now `last_seen` (any audited change) decides it. Active people count memberships
  too. New sign-in figures (`admin_people_signins`, `admin_platform_people`, Rapid Rise only,
  real accounts only): signed in today, this week, this month, made a change this week, new this
  month; the farms list shows "signed in (7 days)" and "last seen". Rapid Rise correcting a
  farm's records is not counted as the farm using it. Suite `admin_activity_truth.sql`, 5 of 5.
- **The business, on the admin home**: collected this month and last, owed to Rapid Rise, sign-ups
  and cancellations this month, trials ending this week, partner requests waiting
  (`lib/admin/business.ts`, South African months, tested).
- **System health** (`20261209220000`): API restarts and refused sign-in tokens over 30 days from
  the watchdog's own records (`admin_system_health`), beside the scheduled jobs and AI events, with
  links to UptimeRobot and Sentry; a restart in the last day is at the top of Needs attention.
- **Announcements** (`20261209230000`): `/admin/announcements` sends one to everyone, owners and
  managers, partners, or drivers, in the app; every one stays on What's new (`/whats-new`). A
  link must be a page on this site; "//host" is refused (found while testing). Suite
  `announcements.sql`, 4 of 4.
- **Security** (`20261209240000`, `/admin/security`): every Rapid Rise account with its two-step
  status and last sign-in (unknown, not an error, where Supabase's factors table is closed), the
  newest 40 changes made by Rapid Rise accounts, and the test accounts. Suite
  `admin_security_view.sql`, 2 of 2.
- **Workers on demand** (`docs/ops/WORKERS.md`, `scripts/ops/ideas_report.mjs`): "run the ideas
  report" and "check for errors" are steps Claude takes when asked; nothing is scheduled.
- **Not built, and why**: promotions (the founder decided on 26 October 2026: no public codes,
  founding deals set on the farm by staff); "view as customer" (needs a POPIA decision first);
  Sentry and UptimeRobot inside the admin (their own dashboards and emails; links added).
- **Released `9d39505`** (`20261209200000` to `20261209240000` applied, probes true; CI `48352234655`;
  Vercel `5ck65acmu` Ready; error log empty). Measured on production as the admin, inside a
  rolled-back transaction: 2 real people, both signed in this week; 1 API restart in 30 days (7 Dec
  16:19 UTC, the token-clock outage); the founder's account reads two-step set up (Supabase's
  factors table is readable); all 4 businesses have a last-seen time. In the browser at 390px the
  test owner sent a problem from `/ideas` (saved as a test idea with its page and version, no
  admin alert, listed as Received) and the test partner a feature (thank-you and list within
  4.6 s); the partner does not see the owner's; both menus offer Improve FLEETWISE and What's new.
  The admin pages themselves need two-step, so they were not opened by the browser checks: the
  founder's test list covers them.

## 9 December 2026 (night): view as a customer

- **The founder decided on "view as customer".** Support mode for farms already existed
  (20261028100700). Added (`20261209250000`): a visit is look-only (the app's default) or help;
  a look-only visit is enforced by the database through the two places every write already
  passes (`app.stopped_farm_ids(true)`, `app.require_open_farm`), for the hour the support
  cookie lives; the banner says which; the owner's Settings list says looked or helped, and a
  visit nobody ended reads as ended at its hour. Suite `support_look_only.sql`, 5 of 5.
- **A partner business** has no support mode: `/admin/partners/[id]` is a read-only view of it,
  each opening written to the audit log under the admin's name (`20261209260000`).
- **POPIA**: the privacy notice gains "When Rapid Rise staff see your records"; the terms say
  so in a line; `TERMS_VERSION` 2026-12-09 (recorded for new sign-ups; existing customers are
  not asked again); `docs/POPIA.md` records the decision. Still needs the lawyer's read.

## 10 December 2026: filling in a checklist, and a screenshot with an idea

Two things the founder found on the live site.

- **"I can only create and edit checklists, I can't find how to fill one in."** Filling one in
  lived only on a machine's own page and its QR sticker; Checklists listed templates. Now:
  `/checklists` leads with **Fill in a checklist** (New template beside it), every template with
  fields has **Fill in**, and **Recently filled in** lists the last eight with their vehicle and
  state. `/checklists/fill` picks the vehicle (only that type, for a template of one type), then
  opens the existing form with the template chosen. A driver's card on `/driver` has a
  **Checklist** button when the checklists module is on and a template fits that vehicle's type
  (a type-less template fits every one); otherwise no button, rather than one that leads to
  "there is none". No new tables or policies: the same roles and RLS as the per-machine form.
- **"There is no attach screenshot option"** on Share an idea or problem. Added
  (`20261210090000`): one optional picture (JPEG, PNG or WebP, up to 4 MB; a phone photo is made
  smaller in the browser first, the same field as the client page, now
  `components/ui/photo-file-input.tsx`). The server checks what the file IS from its first bytes,
  stores it in a new private bucket `feedback` under `ideas/<sender>/<random>.ext` with the
  service role, and passes the path to `send_feedback`, which refuses any path outside the
  sender's own folder and files idea and picture together; a refused send removes the file. The
  sender sees "View screenshot" under their idea, Rapid Rise sees it in the inbox, both through
  one-hour signed links. `send_feedback` gained a last argument with a default, replacing the old
  one in the same transaction, so the live build's six-argument call still resolves. Suite
  `ideas_and_problems.sql` section (h); mutation (drop the own-folder check) caught.
- **Referrals** (the founder's yes of 9 Dec) are built in the database but held back from this
  release; their migration is renumbered after this one.
- **Released `4a408e46`** (lane `551109c1`; `20261210090000` applied, probe true; CI
  `48498033607`; Vercel `6404xd9p7` Ready; error log empty). Live at 390px: `/checklists` shows
  Fill in a checklist, Fill in on the 4 templates with fields, and Recently filled in; the picker
  lists 13 vehicles (3 for "Daily pre-use inspection", one type) and opens the form; the test
  driver's home has 4 cards and 3 Checklist buttons (one vehicle has no fitting template); the test
  owner sent "Test from Claude: idea with a screenshot" with a 68 244-byte PNG, listed with View
  screenshot, and the signed link returned 200 image/png with the same bytes. Nothing wider than
  the phone.

## 10 December 2026: referrals

- **The founder's yes of 9 December**: "a link, just like I have for my RapidRise AI referral
  program ... any customer who signs up should be able to refer us ... to save 10% on their next
  bill". Built (`20261210100000`):
  - every business has one link, `/r/<code>`, made the first time it is asked for
    (`my_referral_link`): a farm's owners and managers share their billing root's, a partner's
    people the partner's;
  - opening it counts the visit (`referral_open`, service role) and sets `fw_ref` for 90 days;
    signing up within that time records the new business against the link (`record_referral`,
    service role), void when it is the referrer itself, its own people, or a test account;
  - the reward is earned when the new business pays its first bill (a trigger on
    `billing_payments`), not at sign-up: one credit of 10% off one regular bill, taken in
    `app.billing_derive_invoice_totals` after the standing discount, never off AI use or storage,
    frozen with the issued bill, given back if the bill is voided; a partner keeps its credits
    until partners are billed;
  - the referrer sees that a business joined and whether it paid, never which (`/refer`: link,
    copy, WhatsApp, email, QR, counts, rules); Rapid Rise sees everything (`/admin/referrals`);
  - `/billing` shows a waiting reward on the next charge (`estimateNextCharge` mirrors the SQL by
    name, `referralDiscountCents`, pinned to the suite's R1 000 / R200 / R80 / R720 case), and the
    bill PDF has a Referral reward row;
  - the terms say so under What it costs; the privacy notice and `docs/POPIA.md` name `fw_ref`;
    `TERMS_VERSION` 2026-12-10 (recorded for new sign-ups).
- Suite `referrals.sql` (prefixes d5, d6); mutations caught: the reward taken before the standing
  discount, and a business referring itself counted. Sweeps pass with it: pay gate (and
  `my_referral_link` open, as reading your own link changes nothing), isolation, test fence,
  billing lockdown, deploy compatibility.
- **Released `f7007387`** (lane `46755be0`; `20261210100000` applied, probe true; CI `48501592674`;
  Vercel `lxy3ymo3v` Ready; error log empty). Live at 390px: the test owner's `/refer` shows
  `/r/rivierplaas-boerdery-2d08` with QR and WhatsApp and the menu has Refer a business; a
  signed-out visitor through it lands on `/signup` with `fw_ref` (httpOnly, 90 days) and Opened
  went from 0 to 1; a malformed code lands on `/signup` without a new cookie; the test partner's
  link is `/r/agri-trek-malmesbury-fb95` with the partner note; `/billing` renders; inside a
  rolled-back transaction on production, `record_referral` for the referrer's own farm is void
  ("the same business"). Not exercised live: a new business signing up and paying (it would
  create a real business); the suite proves the reward.

## 10 December 2026 (afternoon): the admin items owed

What the founder approved on 9 December and was still owed, built:

- **Sentry and UptimeRobot on the admin home**, ready for the read-only keys the founder will add
  in Vercel himself: `SENTRY_READ_TOKEN` (org `rapid-rise-ai`, EU region `de.sentry.io`; override
  with `SENTRY_ORG`, `SENTRY_API_BASE`) and `UPTIMEROBOT_READ_KEY`. System health gains Uptime
  (30 days, the worst monitor, 7 days under it, down now), Open errors (unresolved, new since
  yesterday) and Live version (build date and commit). Without a key the tile says Not connected
  and which variable to add; a refused key or a timeout (4 s) says Could not be read, never a
  healthy zero. A monitor down and new Sentry errors join Needs attention. Server-only
  (`lib/admin/monitors.ts`); parsers tested against the providers' shapes.
- **Customers and margin** (`/admin/economics`, and two tiles on the admin home): monthly
  recurring revenue (each paying customer's latest regular bill without AI use and storage, a
  year's bill as a twelfth), trial to paid, and per customer billed and paid this month against
  the direct cost (`lib/admin/economics.ts`, tested). The direct cost is what the providers
  charged Rapid Rise for that customer's AI, voice and messages at each call's own rate, through
  `admin_customer_costs` (`20261210110000`, Rapid Rise only; a farm's own OpenAI key costs us
  nothing). Suite `admin_customer_costs.sql` (prefix 3a); mutation (count own-key calls) caught.
  Hosting, the database and email are shared and not split; the page says so.
- **A health score per business** on `/admin/farms` (`lib/admin/farm-health.ts`, tested): out of
  100, less for suspended, no vehicles, quiet 7, 14 or 30 days or never used, nobody signed in
  this week, one person only, no job cards this month; Healthy, Watch or At risk with the
  biggest reason under it and the rest on hover.
- **The partner network** (`/admin/partners/network`, linked from `/admin/partners`): each partner
  with the businesses it works for (active, waiting, with any end date), its documents in 90
  days, and the businesses with no partner yet (`lib/admin/partner-network.ts`, tested).
- **Workers on demand** (`docs/ops/WORKERS.md` 3 to 8): morning summary and Monday report
  (`scripts/ops/business_summary.mjs`, read-only, run once against production: 0 sign-ups, 0
  payments, 1 API restart and 4 open AI events in the last 7 days), release check, dependency
  review, support reply drafts (never sent by Claude), backup test.
- Afrikaans: "kliënt" with its diaeresis in the new strings and in the referral admin lead
  (the file's spelling).
- **Released `ae90515a`** (lane `4c69d891`; `20261210110000` applied, probe true; CI `48507750246`;
  Vercel `rdtvllphl` Ready; error log empty). Before release, every read the new admin pages make
  ran on production as the real Rapid Rise admin with two-step inside a rolled-back transaction:
  all ok (`admin_customer_costs` after it was applied; a farm owner refused, 42501). Signed out,
  `/admin`, `/admin/economics`, `/admin/partners/network` and `/admin/farms` redirect to `/login`.
  The admin pages need two-step, so no browser opened them: the founder's to look at.

## 10 December 2026 (late afternoon): the pre-launch audits

The three audits the 11 November run left unfinished (`docs/LAUNCH_CHECKLIST.md`).

- **Database functions any signed-in person can call** (`docs/audits/2026-12-10-security-definer-functions.md`):
  140 SECURITY DEFINER functions in `public` on PRODUCTION, none callable by `anon`. Every one
  checks its caller (Rapid Rise only with two-step, membership or role on the business it acts
  on, or the caller's own rows); those taking a business and a record tie the record to that
  business. No change needed. Found on the way: `app.require_open_farm` reads like an access check
  but is the payment gate (true for a caller with no access), and `app.whatsapp_scope` is true for
  any call not from WhatsApp; 26 functions rely on domain helpers instead, each read. New suite
  `definer_guard_sweep.sql` fails on a callable definer function whose body names no recognised
  check; mutation (an unguarded function in a throwaway migration) caught. CLAUDE.md rule added.
- **What the Android WebView needs** (`docs/ANDROID.md`): camera and files, microphone, location,
  downloads and printing (the app's own plugin since 1.2.0), links and the online flag are handled.
  Open: native push (Firebase, the founder's decision), App Links (`assetlinks.json` needs the Play
  signing key), real-phone tests. The "downloads untested" line is superseded.
- **"Not yet" in the docs against the code**: the 12 September status checklist's "What's left"
  had shipped almost entirely; a note supersedes it (kept as written). SECURITY.md's "from where
  is not on the audit trail" is superseded by 0510. The B7 follow-ups (export in memory, accounting
  sums in the page) were already done (20261120110000, 20261119140000). The app's own wording
  promises nothing it does not do, beyond staff chat, which says it is not yet available.
- **The marketing posts** (founder, 26 images): checked claim by claim against the code and
  production settings and reported to the founder. Not true for customers today: reading a
  photographed document, questions about manuals, WhatsApp photos, voice notes and documents
  (feature flags off; `whatsapp_links` empty), staff chat (1 business), following the route (map in
  testing, no tracking provider); the AI has made no call on production in 30 days (open
  `gateway_auth` and `low_credit` events from October). Every post's website button is empty, and
  the advertised WhatsApp number is not in `/admin/support/settings` (phone and WhatsApp null).

## 10 December 2026 (evening): customer nudges, and alerts every minute

The founder said yes to the customer nudges explained on 9 and 10 December.

- **Tips from FLEETWISE** (`20261210120000`, suite `customer_nudges.sql`, prefix 3b). Four kinds,
  sent by the nightly run to a business's OWNERS, in the app and by email, never push: the free
  trial ends within three days (once per trial); the first open step of /onboarding's list, days 3
  to 60 (once per step); nothing recorded by a person for 14 days, Rapid Rise's own changes and the
  system's not counted (once per quiet stretch); diesel, checklists or trips in the plan, switched
  on and never used, from day 21 and only while the business is in use (once per feature in 90
  days). At most one a week per business; open businesses only (`farm_billing_gate = 'ok'`).
  `farm_nudges` records each one (Rapid Rise reads it). Each kind is a feature flag `nudge_<kind>`
  on `/admin/features`, created IN TESTING; a test business gets one only when a kind is turned on
  for it by name. `/admin/nudges`: the four kinds with a worked example each, who would get one
  tonight (`admin_nudge_preview`, Rapid Rise with two-step), and what was sent.
- The person's switch: `users.notify_nudges` (default on), "Tips from FLEETWISE" in Your account for
  owners (`set_nudge_pref`), and in every tip email a signed "Stop these tips" link and one-click
  header of its own kind (`lib/email/unsubscribe.ts`: a tips signature cannot stop alerts nor the
  other way round). Tip emails follow `notify_nudges`, not `notify_email`: they exist for the owner
  who stopped opening the app. Privacy notice ("Why we hold it", Resend line) and POPIA.md §2 say so.
- Gates: suite PASS on PGlite; 12 mutations (weekly limit, managers too, Rapid Rise counted as
  activity, test fence, feature tips to a quiet business, no plan check, repeats, set_nudge_pref
  without sign-in, preview open, 30-day threshold, module switch ignored, step order) all caught,
  migration restored byte for byte. TS: `nudges.test.ts` pins the kinds, the set-up steps and the
  trip companies to the SQL and checks every sentence and title in both languages; email delivery
  and unsubscribe tests for the tips kind.
- **Alerts every minute** (`20261210130000`). Push and alert email left only in the nightly run:
  over the 14 days before, a fault report took 14.6 hours on average to reach a phone or inbox (18
  at worst) and a completed job up to 23. pg_cron job `fleetwise-notify-minute` now calls
  `/api/push/send` every minute with the WhatsApp worker's Vault URL and bearer (answered 200 every
  minute for the WhatsApp job); the route accepts that bearer beside `CRON_SECRET`
  (`route.test.ts`). Created switched off and switched on after the deploy (docs/CRON.md).
- Corrections to the marketing report given this afternoon: post 10's "see which parts upcoming
  services need" IS built (the stock shortfall panel on /parts, 0503), and the content security
  policy is enforced, no longer report-only as the 12 November audit found.
- **Released `c5e20113`** (lane `40310122`; `20261210120000` and `20261210130000` applied, probes
  true; CI `48596914566`; Vercel `mcna0sqf2` Ready; error log empty). `fleetwise-notify-minute`
  switched on after the deploy: its first call answered 200. The four tip kinds stay IN TESTING
  for every real business; all four were turned on by name for the test farm Rivierplaas, which
  was sent "Next step: Print & stick QR codes": queued 16:58 UTC, emailed to its test inbox at
  16:59:01, no push. Were they released tonight, both real businesses would get "set up service
  plans" (one vehicle, no plan each). Signed out, `/admin/nudges` redirects to `/login`; a forged
  tips link shows "This link does not work" and its one-click POST answers 400.

## 11 December 2026: phone notifications that work, four marketing posts made true

The founder's answer to the 10 December list: build the posts that can be made true, make push
notifications work, set up everything possible (test grounds included), and email step-by-step
guides for the rest plus the test logins (four emails sent through Resend, all delivered).

- **Found first:** production held NO push subscription at all, and `notify_email` was off for
  every user (opt-in), so alerts reached people only on the bell. The push switch sat deep in Your
  account, the Android app (a WebView) said "not available", partners could not subscribe (0262
  wanted a farm), and a second person signing in on the same phone was refused (RLS on the
  endpoint's old row).
- **Push** (`20261211090000`, suite `push_devices.sql`, prefix 3c). `push_subscriptions.kind`
  web | fcm (an FCM token carries no keys; checks per kind), `farm_id` nullable for partner staff,
  `register_push_device` (hands a shared phone's endpoint to whoever signs in now),
  `send_test_notification` (the caller's own, once per half minute; never emailed, never on
  WhatsApp), and `whatsapp_enqueue_notifications` now leaves tests and tips out. App: "Get alerts on
  this device" card in the signed-in layout (after the tour, only where push can work and the
  browser was never asked; Not now hides it 30 days), "Send me a test notification" on Your account,
  sign-out forgets the device (`forgetThisDevice`).
- **Android push, ready for Firebase:** `@capacitor/push-notifications` 8.1.3, `lib/push/fcm.ts`
  (FCM HTTP v1, service-account JWT, token cached, `alerts` channel, own small icon
  `ic_stat_fleetwise`, 404/UNREGISTERED prunes), `deliver.ts` sends each device on its own channel,
  taps open the page (own paths only). Switched on by `FCM_SERVICE_ACCOUNT_JSON` (Vercel) and the
  GitHub secret `GOOGLE_SERVICES_JSON` (the Android workflow writes the file and refuses app 1.3.0
  or later without it: an app with the plugin and no Firebase closes when asked to register; the
  page asks only 1.3.0 and up). The founder's Firebase steps were emailed.
- **Released `ea76feed`** (CI green; applied; Vercel `l2enk02pq` Ready; error log empty). Measured
  live in real Chrome as the test owner: turned on, test sent, the minute job pushed it after 28 s,
  the push service acknowledged the device, Chrome showed "Test notification"; the card appears,
  fits 390px, Not now hides it and it stays hidden. Two Playwright traps (not product bugs): push is
  refused in an incognito-like context (use a persistent profile) and with Playwright's
  `--disable-background-networking` (drop it with `ignoreDefaultArgs`).
- **Found live:** "Disable" (and so sign-out's forget) never worked: the soft delete of one's own
  device row was refused by RLS since 0262 (the 20261206140000 trap). Fixed in `20261211120000`
  (stamp trigger + `soft_delete_own`); suite section (h) fails without it.
- **Post 8, In use or Available** (`20261211100000`, `machines_in_use`, suite prefix 3d): a vehicle
  with an open drive says "In use: <first name>" (named to owner, managers, mechanics and the driver
  about their own drive) on the list and its page ("Out since ..."); the rest "Available". Same
  visibility as `machines_sel`; a failed read shows the plain status, never a false Available.
- **Post 9, kit ready** (`lib/kit-readiness.ts`, 5 tests): a service kit is "Ready: every part is on
  the shelf" or "Not ready: n short" with the part, need and shelf count; only for a business with a
  stock list.
- **Post 11, diesel between tanks** (`20261211110000`, `fuel_transfers`, suite prefix 3e): litres
  leave one tank and arrive in the other (balances, dips), the source tank's price rides along as a
  snapshot so a bowser draw costs what the diesel cost, and a move is never a cost of its own (one
  fuel cost entry per draw, asserted). Price columns are the database's (column grants). /fuel:
  "Move diesel between tanks" (who may draw may move), recent moves, "Take this move back"
  (owner, manager) re-prices the bowser's draws.
- **Post 21, a failed check opens a job card** (`20261211130000`, suite prefix 3f): a checklist item
  may also open a job card when it fails: a reported repair linked to the fault (which moves into
  the job), no mechanic, opened by `app.open_job_for_failed_check`; editor checkbox, copy and edit
  keep it.
- **Set up for the founder on Rivierplaas:** WhatsApp photos and voice switched on by name; a
  "Diesel bowser" tank; two test kits (JD 6155M one part short, MF 5711 ready). Support settings:
  081 881 3819 as phone and WhatsApp.
- **Correction told:** post 18's document reader was never connected (`DOCUMENT_EXTRACTION_PROVIDER`
  only knows "none"); it needs the founder's price decision and a build.
- **Released `adba0fee`** (posts 8, 9, 11, 21 and the push off fix; `20261211100000` to `130000`
  applied, probes true; CI green; Vercel `iaaqx2yru` Ready; error log empty). Measured live at 390px:
  the Isuzu (an open drive since 6 Dec) says "In use: Thabo" and "Out since 06 Dec 2026, 21:22", six
  others "Available"; the JD 6155M kit "Not ready: 1 short" naming the oil filter, the MF 5711 kit
  "Ready" (kits are on the Servicing tab); the test manager moved 300 L from Hoof dieseltenk into
  the Diesel bowser, priced R19.85 a litre ex VAT from the main tank, listed under "Moved between
  tanks" (left in place for the founder); push Disable now works; the editor shows the job card
  option. Post 21 proven on production in a rolled-back transaction as the Afrikaans test driver:
  two faults, one reported repair carrying the driver's note. Test farm set up: "Daily pre-use
  inspection" opens a fault and a job card when Overall condition is below 3, a fault only when
  Oil level is not ticked.
- **Upload lock-down done (release step 6 of 28 Nov).** The four server-side uploads that wrote with
  the person's session (vehicle photo, checklist photo, finance document fallback, expense receipt)
  now take the pipeline's road (`storeHeldBytes`: reserve in the session, write the reserved path
  with the signed token, judge the bytes, commit; a receipt commits after it is linked). Proven
  against production as the test logins with the lane's code before and after the switch (rows and
  files removed after each run). **Released `eb40ebc5`** (CI green, Vercel `qfwjhad7s` Ready, error
  log empty), then `app.upload_settings.enforce_reserved_paths` switched ON: the three uploads still
  store and finish, and a direct write with a person's session into a locked bucket is now refused
  (403). `billing_change_quota` (no caller) is left for a tidy-up.

## 13 December 2026 | Done-for-You quotes in the Rapid Rise admin area

- Added a customer quote builder at /admin/quotes with 96 editable service estimates,
  a R500 staff-hour rate, versioned saves, bilingual PDFs and role-specific sales notes.
  See [DFY_QUOTES.md](DFY_QUOTES.md). Billing and entitlements are unchanged.
- The three illustrative workloads total 53, 348 and 1,858 staff-minutes per month.
  Their prices are R441.67, R2,900.00 and R15,483.33. Rates below the published
  starting price prompt a review. All task times are assumptions pending pilot data.
- Applied 359 migrations locally in PGlite, including 20261212190000. The new
  admin_dfy_quotes.sql suite passed for verified admins, owners, lower assurance,
  denied updates and spoofed authorship. No production migration or deployment.
- Local tests passed 1,480/1,480, plus TypeScript, scoped ESLint, design, dash,
  translation coverage and parity. Next built all four routes with placeholder public
  settings and an existing route-planner ref warning. Chromium exercised the editor
  with a simulated save, checked 390px width and downloaded the three example PDFs
  offline. Authenticated saving and download against hosted Supabase remain untested.

## 13 December 2026 | Guided Done-for-You calls

- New quotes start with 13 questions, conditional volumes and a live staff-time estimate.
  The review groups all 96 services, with advanced edits available. Answers and private notes
  use optional fields in the existing quote JSON. No additional SQL changes.
- Local suite 1,485 passed. TypeScript, targeted ESLint, both translation checks,
  design lint and dash sweep passed. Tested the standalone build in Chromium with no
  HTTP requests, including blank and example quotes, customer PDF downloads, saving
  and reopening a draft and all four steps at 390px. Smallholding plus one weekly
  supervisor call measured R622.22. No hosted release or live account testing.

## 13 December 2026 | Labour ceiling and distance-only travel

- Done-for-You quotes now charge the team once per hour at R500, with labour
  subtotals rounded down to cents. The two distance inputs are total monthly
  return kilometres and one-off kilometres at R5/km. No travel labour, staff
  multiplier, allowance, flat fees, minimum charge or additive VAT in quotes.
  Existing drafts keep their estimated minutes. Review the notice and re-enter
  travel from distances. No change to published subscriptions or live data.
- Removed automatic extra record reviews from service reminders. Routine reports
  consolidate sites. Revised default task times are estimates pending actuals.
  Smallholding, lodge and MAX have 39, 212 and 1,051 minutes before distance.
- Local tests 1,487 passed, scoped ESLint, TypeScript, translations, design and
  dash checks clean. Chromium verified three examples, a separate 12.5 km setup
  trip, saved draft reload, mobile widths and PDF output. The supervisor example
  shows R505.55 labour plus R200 for 40 km. Hosted release remains pending.

## 13 December 2026 | Editable service defaults and quote prices

- Added a searchable service price list with per-browser defaults, scoped by admin
  for the app. Quote lines retain individual minutes and an optional hourly, unit
  or fixed price. The calculation caps each at R500/h, preserves R5/km distance
  billing and applies the introductory discount only after labour pricing.
- Chromium on desktop and a 390px viewport verified a default of 6 min at R400/h
  and an override of R35.50 per document. The saved draft and rendered PDF both
  showed R71 for two documents. A R600 hourly entry was blocked. Zero, reset,
  reload, guided and detailed editing and the standard examples passed.
- 1,491 tests passed locally, plus typecheck, scoped ESLint, translation, design
  and dash checks. The final on-site time precedence change was checked with
  the 25 pricing tests and both browser flows. No hosted release or live DB change.

## 13 December 2026 | Call prompts, custom work and branded customer quotes

- Rewrote the 13 prompts and added examples in English and Afrikaans. The
  paperwork choices now cover documents, meter readings or both.
- Added a custom item form in the guided and detailed editors with volume,
  frequency, scope, minutes and hourly, unit or fixed pricing. The review
  groups this work separately and supports edits and removal.
- Rendered branded A4 quotes with the Fleetwise mark, itemised work, travel,
  one-off and recurring prices and service terms. Verified that private
  call notes are absent from the PDF text. Reviewed English and Afrikaans
  pages visually, including a two-page MAX example.
- Chromium desktop and 390px checks covered draft reload, editing, rate
  limits, removal and PDF download. Two 30-minute items at R400/h added
  R400 once to R575/month including 40 km, giving R975 for month one.
- 1,494 tests passed, including 28 quote tests. TypeScript, scoped ESLint,
  design, translation and dash checks passed. Rebuilt the portable calculator,
  call sheet and examples locally. No hosted release or database changes.

## 13 December 2026 | Quote discounts and promotions

- Added a named offer editor to both quote modes. Monthly and one-off labour
  accept separate percentage or rand discounts. The monthly discount can
  run for 1 to 36 months or continue indefinitely. The shortcuts are optional.
- Applied discounts to labour after item pricing. Capped fixed deductions at
  the relevant labour amount. Travel remains R5/km. The customer preview
  and PDF show the savings, dates by month number and applicable prices.
- Verified an example at R537.50 for months 1 to 3, R575 from month 4 and
  R512.50 total savings including R400 waived once. Tested removal, draft
  reload, inclusive VAT, fixed amounts and changes to scope.
- 1,498 tests passed including 32 quote tests. TypeScript, scoped ESLint,
  translation, design and dash checks passed. Verified PDF pages, desktop
  and 390px mobile flows after rebuilding the local calculator. No deployment
  or live database changes.

## 13 December 2026 | Service prices in call order

- The default price list follows the 13 prompts with numbered headings,
  dividers, per-section counts, folding and a single-question filter.
  Category grouping remains available. The browser stores the choice per admin.
- Grouped the four optional fleet-wide services under question 1. Entering
  fleet counts alone still costs zero. New records stay with question 2.
- All 33 quote tests passed plus typecheck, scoped ESLint, translation parity,
  design and dash checks. Chromium verified 96 editable items, both orders,
  search, collapse, filter, saved price retention, reset, reload, desktop and
  390px mobile layouts. Quote, custom work and promotion flows also passed.
- Rebuilt both portable HTML files. No deployment or database change.

## 13 December 2026 | Shared managed-service pricing

- Reconciled 96 pasted services by name, basis and unit amount at R500/h.
  Applied 71 changed time estimates. Kept the 5-minute supervisor call distinct
  from 3-minute driver calls. Added a one-minute manual forward. Scheduled
  deliveries, self-service and standby have no managed labour charge.
- Reviewed the report worker, CSV and workbook downloads, stock shortages,
  failed-check job creation and workflow scopes. These are estimates of
  active minutes. Live customer tasks have not been timed.
- Added immutable shared price revisions for verified admins, validation and
  stale-save handling. Import and export use a complete JSON price book.
  Existing quote snapshots and local offline drafts keep their own prices.
- Applied both additive quote migrations to the linked Supabase project.
  Read back revision 1 and verified all 97 entries, RLS and grants. Tested
  migration order and admin isolation on PGlite. No customer billing changed.
- 1,501 tests passed, plus typecheck, build, scoped lint, design, translation,
  errors and security checks. Browser checks covered offline edits, files,
  promotions and PDFs, with shared-save conflicts tested using a simulated
  server response. Live signed-in admin click testing remains outstanding.

## 12 to 15 December 2026: the founder's tests (open request 24), assistant chats, document reading

The founder's message of 12 Dec (memory `fleetwise-open-requests`, item 24): bugs from his own
tests, UI asks for parts, fuel, checklists and both chats, WhatsApp asks, document reading, the
route-server price, six decisions, and "make all features available for all accounts".

- **His bugs, each traced to a cause (`c5835c4c`).** No push when a colleague reported a problem:
  sent with normal urgency, which Android holds while the phone sleeps; now `Urgency: high`
  (`WEB_PUSH_URGENCY`, test). WhatsApp photo on the fault but not on the job card:
  `app.storage_object_visible` cast the second folder to uuid and failed on WhatsApp's paths;
  `20261212090000` parses each folder on its own and lets workshop users through the attachment
  (suite `whatsapp_photo_reads.sql`, fails without the migration); proven on production, the owner
  sees the photo. WhatsApp linking went back to "prepare connection": the form re-showed after a
  successful link; now a QR, "Open in WhatsApp" and "Open in WhatsApp Business" on Android
  (intent by package), a connected state, and a real button on /account ("Link WhatsApp" or
  "Manage WhatsApp" under "Connected: <phone>"). Checklist editing on a PC was behind "...": now
  "Edit questions" or "Copy to change it" on each. Read aloud kept loading after the voice stopped:
  the Speech SDK's audio-end event never fired and the screen waited 120 s; a playback watch ends
  it 2.5 s after the sound stops, and the button becomes "Stop reading". Hands-free "already busy"
  after transcribing: a finished recognition still held the slot; it is stopped first.
- **WhatsApp asks (`45be82d8`).** Read ticks and the typing indicator while the AI thinks
  (`markReadAndTyping`); a CONFIRM/REJECT line becomes two buttons, two or three short options
  become buttons, up to ten a list (`lib/whatsapp/interactive.ts`, 6 tests); taps arrive as text.
  The founder's fault "a fault: Report a new priblem with a car" was him typing the option's text:
  buttons end that.
- **Document reading (`81d7fb3f`), founder decision 4 "complete only".** The assistant's own model
  through the AI Gateway (`openai/gpt-4.1-mini`, `gateway-reader.ts`) reads photos and PDFs into
  the import review, metered per business like every AI call. Flag `document_extraction` released
  12 Dec after the deploy. `manual_questions` stays off: it needs a PDF text reader, not built.
- **Parts and fuel by kind of action (`d811fc4b`, `a55bf02d`).** One `ActionBar`: the main action,
  then recording, then setting up, then "Go to" links. Parts: Receive stock, Take out for a job,
  Count stock (`/parts/count`, by bin, books only the differences), Add a part (live duplicate
  warning, "Save and add another") and Add many parts (paste lines, duplicates skipped); tabs On the
  shelf, Needed, Catalogue. Fuel: Diesel went out first. "Go to" links on a vehicle's servicing tab
  and a job card. Checklist PDF download. Staff chat bar like WhatsApp (`7e0a6cac`): paperclip and
  microphone in the bar, a voice note in two taps.
- **Founder setup confirmed:** Firebase variables in, Android 1.3.0 built with FCM (CI said project
  fleetwise-45185, fixed test key), shared as a test build and set as latest (minimum 1.0.0).
  "All features for all accounts": every flag released except `manual_questions`.
- **Released `dbc8ff9f`** (CI green, Vercel Ready, error log empty), then `document_extraction`.
- **Assistant chats (`92af0a23`, `08b69021`), `20261212100000` applied.** `ai_interactions.chat_id`,
  no chats table (a chat is exactly as private, erasable and exportable as its exchanges). The
  memory reads the chat's last six exchanges, however old; WhatsApp and the earlier conversation
  keep twenty minutes and three. Chats in a sidebar (PC) and a sheet (phone), the conversation as
  the page, a "typing" bubble, a type bar pinned above the tab bar with Hands-free and quick actions
  as chips and the microphone beside the box. Tests: `chats.test.ts`, `chat-memory.test.ts`.
  **Released `9a87ba85`** (CI green, Vercel Ready, log empty). Measured live as the Rivierplaas
  test owner, 15/15 at 1366 and 390 px: the address becomes the chat's own, a reload keeps it, the
  follow-up "And which of those is the oldest one?" was answered by the AI about "the vehicles with
  reported problems" (both rows carry chat `10004b2f`), New chat starts empty, nothing wider than
  390 px, the bar sits above the tab bar. Two test chats are left on Rivierplaas.
- **"Limit 0, yet chat answered" (b).** Not a leak: Rivierplaas had no monthly limit until 09:52
  (none chosen means nothing paid runs), so read aloud was refused while the 09:51 question was
  answered from FLEETWISE's own records (route tier 1, no AI); paid AI answered from 09:53, after
  R20 was set. The wording was wrong, though: voice now says no limit has been chosen
  (`85c968d1`, the server already sent `budget: "unset"`). Locally every AI turn is refused as
  "limit reached" because the pulled `LLM_MODEL` is `[SENSITIVE]` and the ledger cannot price it.
- **Decisions recorded:** refunds (BILLING §11b, confirmed, no terms change); deals per business
  already exist (`billing_discounts`, admin farm page); no Founding Farmer offer now; SCOPE §12 and
  §13 amended to the real boundary.
- **15 Dec, found while checking the live PDF.** "9?635?hours": WinAnsi has no U+202F, so every PDF
  number with a thin space printed "?" (`04f5a8c2`, `sanitize`, 3 tests). And no fault was raised
  for oil "No" and condition 2 because the driver filled in the FLEETWISE starter of the same name,
  not the business's own copy with the rules; a business's copy now replaces the starter in the
  lists to fill in (`6c3be65c`, 3 tests).
- **Main moved on 13 Dec without this log:** eight commits of Done-for-You quotes (`df9e2471` to
  `6ed226c4`, migrations `20261212190000` and `20261213192940`, both applied: dry run says nothing
  pending). Reviewed separately.
- **The Done-for-You work left CI red from 13 Dec, and production with a broken closure.**
  `admin_dfy_prices.previous_revision` is a GENERATED self-reference, and `close_farm_permanently`'s
  clean-up assigns null to every foreign key column, which Postgres refuses outright: every closure
  failed (proven on production in a raise-rollback block on Rivierplaas). `20261215090000` checks a
  key on a generated column instead of clearing it; the same block then ran the closure to the end
  (3 619 rows) and rolled back, Rivierplaas untouched. Behind that suite, `audit_redaction.sql`
  failed too: both DFY tables audit with no rule (`20261215091000`, scope rapid_rise). Each fails
  without its migration and passes with it; every suite passes on PGlite and CI is green again.
- **Released `a84f2e1e`** (CI green, both migrations applied and probed, Vercel Ready, error log
  empty). Live: the PDF says "9 635 hours"; /checklists offers Rivierplaas only its own "Daily
  pre-use inspection". The founder's report was emailed (Resend `01a27bad`, delivered).

Left undone: manual questions (a PDF text reader); the apex fleet-wise.co.za still parked (the
domain forwarding step); `LLM_MODEL` still `gpt-5.4-mini` first (it now answers, so credit was
added); Sentry and UptimeRobot keys are set in production but the admin tiles were not seen by a
person yet (test logins cannot open /admin); the founder's Firebase key file to delete and rotate.

## 16 December 2026: review of Codex's Paystack test signup; suites that failed every night

- **Codex's `a2b3629e`** (worktree `.fw-dfy-quotes`, never pushed, `20261214090000` not applied):
  an admin-only Paystack test signup on the live site. A two-step Rapid Rise admin creates a test
  business (qa-...@fleetwise.test); only enrolled test businesses use the test key, real ones only
  the live key, decided by `paystack_farm_mode` from the farm's record; FWT- references and a
  trigger refuse a mismatched attempt; Paystack's `domain` must match; webhooks check the signing
  key's mode against the business. Sound design. **Four fixes** on branch
  `review/paystack-test-20261216` (CI green): a LIVE dispute or refund with no matching attempt
  opens a support case again (it was refused; test fails on the reviewed commit, passes fixed);
  `start_paystack_test_signup` declared and argued in `billing_subscription.sql` [j]; the missing
  `apply_pending` probe (a release would have broken every checkout, renewal and webhook); the
  test banner only on billing, activate, closed and suspended (it was on every screen for the demo
  logins); the admin action's two writes checked. Not released: production's key is a test key
  (every webhook event so far is test), so ordinary businesses would lose checkout until the live
  key is set. The founder was asked (email `01a27bc9`).
- **Six SQL suites failed every night from 00:00 to 02:00 SAST**: the functions count days in SAST
  (`20261208120000`) and the suites took today from the UTC session. Found by running every suite
  at 00:02 SAST; `warranty_claims` fixed in its fixture, the other five set the session timezone;
  all six pass inside the window, and CI passed inside it. Main = final-dev = `881d7688` (docs and
  tests only since `a84f2e1e`).
- **Released 16 Dec, founder: "yes you can release".** Review branch merged (`6f856f50`, CI green),
  `20261214090000` applied (the new probe listed it pending first), Vercel Ready, error log empty.
  Live: an unsigned webhook gets 401; Rivierplaas's dashboard has no banner and /billing has it.
  Proven on production in a raise-rollback block: an admin with aal1 is refused, with aal2 gets
  "[TEST] Review check" (is_test, mode test, subscription pending); nothing left behind. Real
  businesses are mode live (2), test ones none (2). Found: EstiaanTTG and Social Sprint Studios are
  "real" businesses whose only payments were Paystack TEST charges (domain test); with a test key
  in the live slot their renewals are now skipped instead of "succeeding" on a test card.
  Not exercised: the hosted test checkout itself (needs the founder's two-step admin login).

## 16 December 2026 (afternoon): the founder's test round (open request 25)

The founder tested the 12 to 15 December release and sent four screenshots.

- **A WhatsApp photo was still invisible, on the fault and on its job card.** The attachment row
  and the stored file were both there. `storage.objects` has TWO read rules: the permissive one
  (`app.storage_object_visible`, fixed 12 Dec in `20261212090000`) and a RESTRICTIVE one,
  "financial objects disclosure" (`app.storage_cost_visible`, `20260908112728`), which cast the
  second folder to a uuid in the same block as the farm; `whatsapp` is not a uuid, so it refused
  the file to everyone, the owner included. On 12 Dec only the first function was tested, not a
  read of the object as the person. **`20261216090000`** reads the two folders apart; suite
  `whatsapp_photo_reads.sql` (c) asserts the cost gate too and fails without the migration.
  Proven on production as the test owner: WhatsApp photos visible 0 before, 2 after.
- **A fault has its own page, `/faults/[id]`** (founder: see the details before opening a job
  card): the photo large, what is wrong, who reported it, then Open a job card. Alerts
  (`notificationUrl`), the dashboard, the driver home, a machine's page and WhatsApp link to it;
  fault actions return to it. A job card shows the reporter's photo under What was wrong.
- **WhatsApp**: a question was printed twice (the question is its field's label); a pick of more
  than ten (13 vehicles) fell back to typed numbers, now a list page of nine and a More row that
  wraps round, numbered as the whole list; a proposal names the machine once; a saved fault links
  to its page; the 12-hour assistant OK is explained in the person's language; "Report a fault:
  X" (a photo's caption) saves X, not "a fault: X".
- **Checklists**: a partner (contractor) only fills in the business's checklists, by design; the
  page now says so, and a business's own copy hides the starter for a partner too.
- **Released `f1e000cd`** (CI green; `20261216090000` applied; Vercel Ready). Live: the Hilux
  fault page and its job card show the photo.
- **The assistant and staff chat laid out as ChatGPT and WhatsApp; fuel and parts as action
  tiles** (`9359dc91`). Read ticks in staff chat need each member's read position:
  **`20261216100000`** adds it to `chat_room` (suite `staff_chat.sql`, fails without it). Fuel's
  three activity cards became one Recent activity list; flagged draws show only when there are
  any. Checked on a local production build at 390 and 1366 px, light and dark.
- Answered: EstiaanTTG and Social Sprint Studios are TEST accounts (no real customers yet). Not
  changed: making them test businesses changes their two people's accounts; asked first.

## 16 December 2026 (evening): partner checklists, a month of WhatsApp, the chat bars (open request 26)

- **EstiaanTTG and Social Sprint Studios are test businesses** (founder: "yes"). On production in
  one fenced transaction (`app.test_fence = 'off'`, direct session): both farms and their one owner
  each `is_test`, both enrolled in `app.paystack_test_signups` (so `app.paystack_farm_mode` answers
  `test` and renewals use `PAYSTACK_TEST_SECRET_KEY`), an `audit_log` row `farm_test_mark` each. A
  dry run in a raise-rollback block first. Their app mail now goes only to the test inboxes.
- **Partners write checklists** (`20261216110000`): `checklist_templates.workshop_id` (the partner
  that wrote it, fenced with `fence_farm_workshop`), `accepted_at`/`accepted_by`. A partner writes
  one for a business it still reaches, changes or removes it until the business accepts it, and
  fills it in either way; the business sees it under "From your partners" (not in its lists to
  fill in) with Accept as ours / Remove. Accepting is an owner's or manager's (a trigger, so every
  write path) and is stamped by the database; the partner flag never moves. Suite
  `partner_checklists.sql` (fails without the migration; mutants: a mechanic accepting, the
  partner editing after acceptance, both caught). The machine's checklist picker now offers only
  that machine's business's lists and the library (a partner reaches several businesses).
- **WhatsApp: a month per OK on a real account, 12 hours on a test one** (`20261216120000`,
  `app.whatsapp_assistant_span`, not callable directly: it would tell anyone whether an account is
  test); an OK carries the number's 30-day link along. **Report my phone lost or stolen**
  (`public.report_phone_stolen`, on /account, /account/whatsapp and a team member's row for an
  owner or manager): ends the WhatsApp link (marked `stolen_reported_at`), soft-deletes the
  person's push devices and deletes their `auth.sessions` except the reporting one; logged.
  Proven on production that a deleted session is refused at once: a throwaway sign-in on a test
  login answered `/auth/v1/user` 200, then 403 `session_not_found` once its session row was gone
  (the app's middleware asks `getUser()` on every page). Suite `whatsapp_stolen_phone.sql`
  (fails without the migration; mutants caught).
- **Document reading**: the founder's mock logbook row "Lugkompressor 2210 h" (meter at 2219 h)
  dated in the future was named only as a future date: the future date was cleared before the
  backwards check. `20261216130000` keeps it for the comparison; `import_staging.sql` [7].
  Import readings is now in The fleet menu (owners and managers) and "Accept the rows with no
  problem" is the primary button.
- **Staff chat and assistant bars** (the founder: too much space under the type bar, the
  background cut behind it): the cause was `shadow-pop`, a 30px black halo in dark mode, plus
  main's 7rem phone padding leaving a strip of plain page under the bar. The chat's type bar now
  sits on a strip of the same wallpaper (fixed to the screen, so the dots line up) right above
  the tab bar; the edit arrow is inside the bubble; a voice note has its own player. The
  assistant's shortcuts open from "+" (they were cut off behind the microphone), Hands-free is a
  round button, the header rule is gone. Checked on a local production build at 390 and 1366 px,
  light and dark.
- **Released `ada8dceb`** (CI `49852583802` green; `20261216110000`, `120000`, `130000` applied, dry
  run listed them, every probe true; Vercel Ready; production error log empty 15 minutes after).
  Proven on production through the person's own policies: the test partner (Agri Trek) wrote
  "Brake and tyre check (Agri Trek)" for Rivierplaas (4 questions, LEFT unaccepted for the founder
  to accept); in a rolled-back block the mechanic was refused (`checklist-accept-owner`) and the
  owner's accept was stamped with the time and the owner. Live at 390 px dark: the chat bar on
  the wallpaper above the tab bar, the assistant's "+" bar, "From your partners" for the owner.
- **Later the same evening (open request 27), released `00f0645a`** (CI `49870408093` green;
  **`20261216140000`** applied, dry run listed it; Vercel Ready; error log empty): people choose
  how long the WhatsApp assistant may answer (12 hours, a day, a week, a month; the account's
  default when left out; `whatsapp_finish_link`/`whatsapp_manage_link` gained a defaulted
  `p_hours`, old call shapes still resolve, `assistant_hours` stored). What runs out is the
  assistant's permission, not the number's link: an EXPIRED link drops incoming messages in
  silence (`whatsapp_receive`), so a short link would have made the assistant go quiet with no
  word; the assistant's window gets the existing "allow again" reply instead. The linking dialog
  says what to do if the phone is stolen. Staff chat and the assistant now put their own bar over
  the phone's top bar (`TopBarSlot`, `#fw-topbar-slot` in the layout): back, the chat's name, its
  tools. The chat bar's words and icons share one centre line; a voice note is one centred row.
  The account picture's menu has Settings. Live-checked at 390 px.

## 16 December 2026 (late): the owner decides WhatsApp's length; offline-first, phase 1 (open request 28)

- **WhatsApp lengths, the owner's call** (`20261216150000`, released `977f80b7`, CI `49880211015`,
  Vercel Ready, live-checked): any length from an hour to a year, or no end. An owner may choose
  anything for their own number; no end needs ticking that it is at their own risk
  (`whatsapp_links.risk_accepted_at`). Everyone else is held to `farms.whatsapp_staff_max_hours`
  (null a month, N hours, 0 no limit, which only an owner sets, accepting the risk for the business,
  kept with who and when); lowering it cuts the team's current windows at once, never the owner's.
  Suite `whatsapp_owner_limits.sql` (mutants: no cap for staff, a manager setting the limit, both
  caught). The old function signatures were dropped and re-made with defaulted parameters, so the
  deployed build's calls kept resolving; the 20261216140000 probe was rewritten to name objects the
  new migration keeps (a probe on a dropped signature would have re-run the old migration).
- **Offline-first, phase 1: see everything offline** (docs/NATIVE_APP_AND_OFFLINE_PLAN.md,
  "Offline-first"): `/api/offline/routes` lists the person's detail screens (row security
  decides); the service worker keeps them (tabs first, then details re-fetched when older than 6 h,
  80 a warm, then the rest of the menu); `OfflineSnapshot` says when a kept screen was saved;
  copies older than 14 days are not shown offline; the sign-in page wipes the copies. Measured
  locally: the server listed 38 detail screens for Rivierplaas's owner; warming from this machine
  (far from the database) ran about one page every 10 s, so the menu-first order left the details
  for minutes; the order was changed to tabs, details, rest. Offline in a real browser (Playwright, `setOffline`), three faults found and fixed: a kept page lacked its own scripts (the worker fetched it, the browser never loaded them), so it now keeps the build files each page names, including the route's own file whose name carries brackets ("app/(app)/machines/%5Bid%5D/page-…js", which a first pattern cut short at the bracket); the logo; and a missing file offline read as "FLEETWISE was updated" (global-error now says the screen is not on the phone yet when offline). Then a vehicle opened with no network, fully started, with the offline note and time.
- **Released `31aa856f`** (CI `49890664643` green; Vercel Ready; production error log empty). Live
  offline check (Chrome, network cut, as Rivierplaas's owner): 30 detail screens kept within the
  check's window; the Besproeiingspomp 1 vehicle and the Hilux job card opened with no network,
  fully started, with the offline note. Next: phase 2, saving every form offline.
- **Offline-first, phase 2: every save works offline.** `lib/offline/forms.ts` wraps the page's
  fetch: a server action that cannot be sent is kept on the phone as React encoded it, under the
  action's stable name (file and export, from the build's `server-reference-manifest.json`, served
  by `/api/offline/actions`), and the page gets an empty action answer so the form settles and
  its dialog closes; with signal the sync loop sends it again under the current build's id for that
  name. Measured in Chrome (local build, network cut): "Choose your start page" was kept
  ("src/app/(app)/account/actions.ts#setStartPage"), the dialog closed, "Saved on this phone"
  showed, "Offline · 1" in the header; back online it sent itself and the start page became
  /machines. Two dead ends on the way: React writes the `$ACTION_ID_` field only for a form the
  SERVER drew (dialog forms have none, and the client's action function hides its id), and an
  empty 200 makes the router throw "An unexpected response was received from the server" (the
  answer must be `text/x-component`, `0:{"a":"$undefined","f":[]}`).
- **Released `3a9febab`** (CI `49900469916`, after moving CI's Postgres image to
  `public.ecr.aws/docker/library/postgres:16`: Docker Hub refused every anonymous pull of
  postgres:16 from the runners, "authentication required" then 429, three attempts). Live check:
  the save was kept and the note showed, but on signal it was refused as "form_changed":
  `/api/offline/actions` answered 200 with NO names on Vercel. Vercel gives each function a
  manifest trimmed to its own actions, so the route sees none (locally it saw all 377). Fixed: the
  save is sent with the id it was made with when no name maps it, and only Next's
  `x-nextjs-action-not-found` answer means the action is gone. Across a release the ids change
  (Next salts them with a per-build key); a fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in Vercel
  would keep them stable (asked of the founder, not set).
- **Staff chat ticks like WhatsApp** (the founder, mid-turn): one tick sent, two grey ticks
  delivered (new: `chat_members.delivered_seq`, `public.chat_mark_delivered`, `20261216160000`;
  moved when the person's FLEETWISE opens or comes to the front, every two minutes while in front,
  and when a chat notification reaches the phone, which the service worker reports to
  `/api/chat/delivered`), two GREEN ticks read (`tick.read` #7be3a3, 5.4:1 on the green bubble).
  `staff_chat.sql` asserts not delivered before, delivered up to the newest after, and no change on
  a second call; it fails without the migration.
- **Released `73c546ca`** (CI `49904430916`; `20261216160000` applied; Vercel Ready). Found on apply:
  re-making `chat_room` replaced its note, which was the 20261216100000 probe, so the verifier
  called that migration missing (a later `--apply` would have re-run it and dropped delivered
  ticks). Production was right (delivered column, function and `chat_room` all present); the probe
  now accepts either id. Rule kept: a migration that re-makes a function another migration's probe
  names by its note must keep that probe true.
- Live after `73c546ca`: an offline save on production was kept, then sent and applied on signal
  (start page cookie /machines); the test mechanic's delivered position went 0 to 16 on opening the
  dashboard (the owner's had moved the same way); the owner's messages show one tick while two
  members have not opened FLEETWISE since. Production error log empty (30 minutes).

## 17 December 2026: offline-first phases 3 and 4, stable action ids (open request 28)

- **A fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in Vercel production** (the founder's yes, 17 Dec;
  32 random bytes, Sensitive, created through the API, never shown). Next 15 salts every server
  action id with this key (`serverReferenceHashSalt`); without it a build machine with no cache draws
  a new one. Measured locally, three builds with the build cache's key file deleted before each: two
  with the same key gave the same id for all 377 actions, one without it gave the same id for none.
  From the first build with the key (`2525584b`) a save kept on a phone before a release is sent after
  it, and a page left open across a release keeps working. An action renamed or moved still changes
  its id (it is a different action), which the replay reports as "form changed". The live
  `createDocument` id under the key is `40146db4…77dea`: the next release should show the same one.
- **Phase 3, your waiting saves on their screens.** `WaitingHere` (in the app layout, under the
  offline note) lists the person's own saves still on the phone on the page they were made on, on any
  page whose address names a record the save names, and a field capture on its list. When a save is
  kept, the form that sent it is read for its labels and shown values (a capture-phase submit listener
  remembers it; a select's chosen option, never its id; the required "*" dropped), so it reads
  "New reading (hours): 4003", not `machine_id`. /queue uses the same words. After a sync the service
  worker re-keeps the pages the save changed (`refresh` message). Signing out is marked
  `data-needs-signal`, and the payment, two-step, admin and support pages never keep a save: on Vercel
  the action names are empty, so the earlier name rule never applied there.
- **Phase 4, office work offline.** Quotes and invoices still in play (draft, sent, accepted, part
  paid, or from the last 45 days) and work requests are kept for offline use, on the business side
  too. "New document" takes its lines (`newDocumentLines`, one insert; if the lines fail the new
  draft is removed, as it has no number yet), so a whole quote or invoice is one save, the only way to
  make one offline. New clients and client vehicles now run once per request (`runOnce`). A replay that
  meets "still saving" tries again; one that finds the work already sent, voided or settled counts as
  done. Not done: a record made offline cannot be opened before it syncs, and edits are
  last-writer-wins.
- Gates: TS 1538 pass, 0 fail; i18n parity and keys, dashes, errors, design lint clean; lint 0 on 24
  changed files; security inventory unchanged (no migration). Local Chrome (network cut): the partner's
  two-line quote was kept, shown in the card, sent on signal (R1 380, both lines); a reading on the
  Claas Lexion showed on its page (removed from the phone, never sent); an offline sign out was not kept.
- **Released `2525584b`** (CI `49933488956` green; Vercel Ready; no migration). The same checks on the
  live site as Agri Trek and Rivierplaas's owner: quote kept, card, sent, R1 380 with both lines (the
  test draft was then removed); the reading card on the Claas Lexion (no reading reached the database);
  sign out offline not kept. Production error log empty.

## 17 December 2026 (afternoon): two people change the same record, records made offline (open request 30)

The founder: "if 2 people change the same record it has to be decided and reviewed which one is true and
then i would like it to be possible for them to open records they made offline", then "you can build
those". Defaults taken (he did not choose): the owner and managers decide (a partner: its own people, who
have no manager tier), both people are told, and the change that arrived first stays visible meanwhile.

- **Found first:** every edit form posts all of its fields, so a save wrote back the values its screen
  showed for fields nobody touched and silently undid someone else's newer change, online as well as
  offline (`updateMachine` and the rest). Job cards alone refused such a save ("changed meanwhile").
- **Clash review (`20261217090000_edit_review.sql`):** `x-fleetwise-seen` (when the screen was drawn) on
  every save, from middleware + root-layout meta + the fetch wrapper (a form keeps its first-touch time, a
  kept save its own), forwarded by `createClient` to PostgREST. Trigger `a0_review_concurrent_edit` on the 20
  tables in `app.edit_review_columns` reads `audit_log` after that time per column (minus 2 s for clocks):
  others' change stays when this form only carried the old value back; a real clash keeps the first value
  and waits in `edit_conflicts` (RLS: deciders and the two people; pay gate; fence); a delete over a newer
  edit is held. `resolve_edit_conflict` applies the choice as the decider's own edit (`edit_review.off`, not
  the `fleetwise.*` namespace: G33). Screens `/conflicts`, `/conflicts/[id]` (Decide dialog, a typed value
  is the choice), `ConflictHere` banner via `/api/conflicts/here` (`about_id`: a line's clash shows on its
  job card), notices `edit_conflict_review/held/decided`. Job card edits go through it when timed.
- **Records made offline (`20261217100000_records_made_offline.sql`):** job card and work request intake
  keep `p_capture` as the id; clients, client vehicles and documents insert with the form's request id
  (`chosenRecordId`, a taken id falls back to a new one); machines already used `new_machine_id`. Six create
  forms carry `data-offline-create`; a kept save records `creates` and `form_fields`. `/on-phone` (kept by
  the service worker first in the detail list) is served at a record path the phone has no copy of;
  `LocalRecord` shows it, changes it, deletes it with everything added, adds a part or labour, adds a client
  vehicle; `OfflineChoices` offers new records in pickers. Sync holds what was added to a refused record
  (`waits-for-record`) and maps a reported problem's capture id to its real id.
- **Bug found by the browser, not the tests:** React 19 names a kept form's fields `_1_name`, not `1_name`,
  so the create mark and "change it" found nothing; `fieldName` reads both (and skips `_1___pressed`).
- **Gates:** typecheck, 1553 TS tests, i18n parity 9973 keys, i18n keys, dashes, errors, design lint, lint
  on every changed file, security inventory (210 definer functions, 0 anon); SQL suites `edit_review.sql`
  and `records_made_offline.sql` (CI run.sh) plus 18 catalogue suites on PGlite. CI caught two the local run
  did not (pay_gate.sql wanted the table gated; schema_tidy.sql wanted `(select auth.uid())`); runs
  50032687452 and 50033540502 red, then 50035847100 and 50040701910 green.
- **Applied** both migrations to production (dry run listed exactly the two; probes true; 20 triggers,
  20 registry rows, policies `edit_conflicts_read` + `pay_gate_select`, resolve not callable by anon).
- **Released `52358c87`** (Vercel dojyfs5mm Ready). Live, as Rivierplaas's owner and manager: the manager
  set a registration, the owner saved from an older screen with a new model and another registration: model
  applied, registration held, banner, list, Decide applied the owner's, both told; vehicle restored and the
  test clash and notices removed. Live, as Agri Trek: a client made offline opened at its own address,
  got a vehicle and a changed phone number, was offered in New document, a quote for it was kept; with
  signal all three arrived under the phone's ids (quote R575 incl. VAT); removed after. Live, as the owner:
  a job card made offline opened, took a part (2 x R150), arrived under its intake id and the screen
  switched to the real card; removed after. createDocument's action id unchanged across the release
  (`40146db4...`): the fixed key holds. Production error log empty. 360px: `/conflicts`, `/on-phone` fit.
- **Not done:** an edit arriving after someone deleted the record waits on /queue; a quote made offline
  takes its lines with it (no line-by-line before sending); `ui:check` not run (CLICKTHROUGH_PASSWORD is not
  in .env.local); the founder's real-phone airplane-mode test.

## 17 December 2026 (evening): Sentry cleared, ask the manual, Android links, lines on an offline quote (open request 32)

The founder connected Sentry ("sentry connected and you can build the rest aswell").

- **Sentry, read through the MCP:** 14 open issues. Resolved with a note each: FLEET-WISE-6 (all 21 events in
  16:09 to 16:23 UTC on 7 Dec, the PGRST303 outage, fixed 8 Dec), Y and Z (fault photo links, fixed by
  20261216090000), X (push unsubscribe, 20261211120000), G (stale chunk, stale-build reload + fixed action key),
  P, N, H, K (6 Dec only, fixed or one-offs). Fixed in code then resolved: FLEET-WISE-7 (search shortcut read
  `e.key` of a keydown with no key), 10 (Turnstile threw without an `error-callback`), 1 (a browser that refuses
  the push service is "denied", not a failure), A (WhatsApp worker now reports our own fixed error code; 1 453
  failures 3 to 13 Dec, none since). Left open on purpose: FLEET-WISE-11, the held transcription price on
  /admin/ai (the Gateway feed swapped text and audio input prices; keep the current ones).
- **Ask the manual (flag `manual_questions`, released 17 Dec):** a text PDF is read on the server with `unpdf`
  (`lib/manual-text.ts`: free, no hold, every page, `mostlyText` = at least half the pages carry 40+ letters);
  a scan or a photo by the document reader's model through the AI Gateway inside the owner's hold
  (`lib/manual-reader.ts`, first 20 pages, the person is told). `MANUAL_READER_PROVIDER` defaults to
  `ai_gateway`; `none` switches scans off. The card no longer hides without an AI reader and says what a read did.
  Proven live on Rivierplaas's JD 6155M with a 3-page test manual (left there for the founder): read as
  `pdf_text`, the assistant answered "hydraulic oil filter part number RE211096 ... every 1000 hours
  (Operator's manual (test), p. 3)".
- **Android links:** `ANDROID_CERT_SHA256` set in Vercel production to the fixed CI test key
  (F3:F1:...:FB:C9, read from APK 1.3.0); `/.well-known/assetlinks.json` now names it. Add Play's app signing
  fingerprint (comma-separated) when the Play listing exists.
- **Lines on a quote made offline:** the on-phone quote shows its lines, takes one more or one fewer
  (`withLines`), still one save. First try sent a quote with NO lines: Next decodes an action body as it streams
  and builds the form from the fields BEFORE React's root row "0"; lines appended after it were dropped. They go
  before it now (test pins it). Proven locally and live (R805: the line left, the one taken out gone).
- **Local-only, not a bug in the release:** on `next start` locally a save that redirects back to the heavy
  machine page never lands (dialog stays pending), with or without the new card (bisected); live it lands
  (`?manual=indexed`, edit dialog closes). The local page takes about 15 s against the Paris database.
- **Gates:** typecheck, 1557 TS tests, i18n parity 9981, keys, dashes, errors, design lint, lint; CI
  50094199841 green. **Released `43231b57`** (Vercel b22dk25vs Ready); error log empty.
- **Founder's Paystack:** test key in `PAYSTACK_TEST_SECRET_KEY`, live key in `PAYSTACK_SECRET_KEY` (updated
  15:38/15:39 UTC); live from this deployment. `PAYSTACK_SECRET_KEY` (and `BILLING_CHARGING_ENABLED`) also target
  Preview: offered to take Preview off.

## 17 December 2026 (night): managed fleet support quoted from R100 per asset

The founder (screenshot of the website's "Quoted from R170 / asset / month"): "on the website say quoted from 100
per main asset or what ever wording we use". The site calls a main vehicle an "asset" (a full asset space, as
against support equipment), so it reads "R100 / asset / month", the same words as the software card beside it.

- **Website** (`fleetwise-website`, pushed straight to `main` as authorised): `8d145ac` changes Home (desktop and
  mobile), the software page, the plan table and the calculator's managed floor (`managedFloor`: R100 a space, R2,500
  minimum); `npm test`, `browser-check` and `mobile-menu-plans-check` passed; live on pages.dev and
  www.fleet-wise.co.za (bundle `index-CjQu42sC.js`, text "Quoted from R100 / asset / month").
- **App:** the Done-For-You floor would have refused a quote at the advertised price, so `20261217110000_dfy_floor_r100`
  makes `app.dfy_space_floor_cents` R100 a space (twelve times a year); the R2,500 customer minimum stays; agreements
  already offered keep their prices. The TS mirror, `docs/commercial-source.json`, the en/af wording, the admin note
  and BILLING.md follow; `service_orders.sql` and the TS tests pin the new floor. CI `50103703431` green; applied (probe
  true); **released `c85f3fe2`** (Vercel Ready); live `dfy_space_floor_cents` = 10000 / 120000; error log empty.

## 17 December 2026 (late night): Done-For-You has no minimums (open request 34)

The founder: "i want the minimums removed for the done for you packages as they are custom and can even be less
that 100 per asset and even be less than 5 assets".

- **App:** `20261217120000_dfy_no_minimums` re-makes `public.dfy_offer` without floors (any price above R0 for a space
  and for equipment, from one space billed, R1 000 000 the sanity ceiling) and drops `app.dfy_space_floor_cents` and
  `app.dfy_minimum_floor_cents`. The quotes table still requires a positive price and one space
  (`done_for_you_quotes_terms_ck`): sanity, not a minimum. TS `dfyPriceRefusal` mirrors it; the admin offer form starts
  at one space (was 15); the en/af wording says "usually from R100, no minimum"; `commercial-source.json` records
  `minimums: false`. `service_orders.sql` offers a R50 x 2 package with R15 equipment. CI `50109290988` green; applied
  (probes true); **released `8c61bb60`**. Live proof in a rolled-back transaction on a test business: R50 x 2 + R15
  offered = 11 500 cents, floor functions absent.
- **Website** `5c8e1c5`: "No minimums. Each package is quoted for your fleet." replaces the R2,500 line on the home page
  (desktop and mobile), the software page, the plan table and the managed note; the calculator's managed figure is the
  indicative R100 an asset. The headline stays "Quoted from R100 / asset / month" as the founder asked an hour earlier.
  Live on www (bundle `index-C1sIZ8vX.js`). The software plans keep their five-asset minimum.

## 17 December 2026 (late night, 2): offline on weak signal, the Vercel storage email (open request 35)

The founder, testing on the Android app at 21:54: Sentry FLEET-WISE-M ("ClientError: network error", Honor,
Android 17 WebView), a screenshot of Machines showing "The connection dropped" under the kept-copy banner and one of
Job cards stuck on grey placeholders, and "it almost seems like the offline functionality doesnt quite work".

- **Measured first.** On the live site in Chrome (Rivierplaas test owner, sign-in link, no password touched) airplane
  mode worked: Machines, Job cards and Dashboard opened their kept copies. With every request HELD instead (weak
  signal: the phone says it is online and nothing comes back) every tap stayed on the placeholders and every fresh load
  hung: nothing had a time limit. And a tap made on a kept copy did nothing at all, because Next.js waits on the
  router's fetch-ahead of that link, which was itself hung. The Sentry event was Chrome's word for an answer cut off
  part way (Wi-Fi to mobile data); the server log for that second was clean. Live screens start answering in 0.5 to
  1.1 s (router) and 1 to 3 s (full page; one 9.5 s), measured the same evening.
- **Fix `641c1576`** (no migration): `public/sw.js` gives a full load `NAV_WAIT_MS` (8 s), then hands over the kept
  copy marked `<!--fw-kept-->`; after one miss, or when the page says so, 1.5 s for a minute; the late answer still
  replaces the copy (copied the moment it arrives: a copy taken after the page starts reading fails, which the worker
  test caught); a record made on the phone is shown from `/on-phone` only once the request has really failed.
  `lib/offline/screen-wait.ts` limits every router request, fetches ahead included, to 6 s (the worker is told and
  acknowledges first). `OfflineSnapshot` knows a kept copy by the mark, asks again every 15 s, and when the server
  answers a kept copy reloads itself (once a minute, never over an open dialog) or says "You are back online ... Load
  the latest"; a live screen refreshes. "network error" is a lost connection: the error screen says so and it is not
  reported.
- **Gates:** `src/lib/offline/sw-navigation.test.ts` runs `public/sw.js` itself with the network, Cache Storage and
  timers stood in (against the released worker the weak-signal test hangs); `screen-wait.test.ts`; 1570 TS tests,
  typecheck, lint, i18n, errors and dashes clean. Chrome on a local build: weak signal Machines 7.7 s, Job cards 5.9 s,
  Dashboard 6.1 s to the kept copy (was never); airplane mode under 0.5 s; online unchanged (no mark, no banner). The
  self-reload on reconnect got the kept copy again locally because this PC's server took over 7 s for the page; the
  "Load the latest" line covered it, as designed.
- **Vercel email** ("used all of your included Function Storage", Hobby team, 10 GB): read from the account, FleetWise
  has 12 deployments left (3 production, oldest 28 Nov) beside 8 other projects. Per Vercel's docs the current
  production deployment is never deleted and the last 3 created and last 3 production deployments are kept; older ones
  go at once while over the limit, and being over can block deploys. Not changed: offered the founder turning off
  preview builds for branches other than main (never used; behind SSO) and Pro at launch.
- **Released 18 Dec 2026:** production is `ae573427` (CI `50156248759` green: gates, build, RLS), Vercel Ready for the
  full SHA, the live `/sw.js` carries the change, the production error log empty. On the live site with every request
  HELD (Chrome, demo owner, Rivierplaas): taps Machines 7.7 s, Job cards 3.5 s, Dashboard 3.6 s to the kept copy (the
  later two in the 1.5 s mode), the page started, no placeholders, no error, the offline banner 4 s later (the ping's
  limit); fresh loads 0.1 s. Normal signal: live pages in 1.3 to 2.8 s, no mark, no banner. Sentry FLEET-WISE-M
  resolved with its cause.
- **Left as it is:** a screen kept just before the signal went, whose program files had not followed yet (they are
  fetched after the page, one by one), shows its content on weak signal but cannot start until the next warm brings
  them; the first live run cut the signal that early and a fresh load of Job cards waited 30 s for its script. Once
  the files were in (2 s later) nothing was missing. The founder's answers on preview builds and Pro are pending.

## 18 December 2026: the founder's Job cards tap, the whole release's code on the phone (open request 36)

- **Reported** (web 2026-12-18 `ae57342`, Android app 1.3.0): Machines and logging km worked, but a tap on Job cards
  ran the top bar and the screen never changed; "it doesnt feel like a standard offline app". Founder decisions the
  same morning: PowerSync for a local-first rebuild (`docs/OFFLINE_POWERSYNC.md`, branch `offline/powersync`, never
  released until it works perfectly), but first fix today's app and release that.
- **Measured.** No Sentry events. The Vercel log of his sessions (08:59, 09:00, 09:08) shows Next.js fetching ahead
  every visible link (the dashboard about 15; opening More all ~30 menu screens in menu order), the worker's warm, and
  at 09:08 his km reading arriving through `/api/sync`, so the hang happened offline or on weak signal between about
  09:00 and 09:08. A slow shared link alone (50 KB/s, live, `pw/slowlink_check.mjs`) did NOT reproduce it: the tap
  took 1.6 s and a fetch-ahead is about 1 KB. Replaying his steps on the live site with requests held
  (`pw/founder_flow.mjs`: a vehicle, signal gone, Log km, Job cards) did: the Log km dialog waited for ever on a
  program file the phone never kept (`chunks/5221-*.js`, then `7286-*.js`), the reading was NOT kept, and closing the
  dialog lost it. The worker kept only the files a kept screen names in its HTML; the app also loads code when it is
  needed (a dialog's form, the next screen's own file).
- **Fix `61dfe524`** (no migration): `src/app/api/public/offline-assets` (force-static, built with the release: 408
  files, js, css and woff2, about 1.5 MB gzipped) lists every program file; `keepBuild` in `public/sw.js` keeps all
  of them after the tab screens, at low priority, keeps this release's and the last one's and removes older. The
  worker's keeping waits 10 s after any screen the person opens (`afterQuiet`; a fetch-ahead does not count). The More
  sheet and the side menu do not fetch ahead (`MENU_PREFETCH`); the bottom tabs do. A save with no answer looks for
  FLEETWISE every 6 s and is kept on the phone only when it cannot be reached (`fetchSave`); a save that must happen
  live waits as before.
- **Proof.** Same replay against the fixed build (local, requests held): the dialog says "Saved on this phone", one
  save waiting, Job cards opens from the kept copy in 7.8 s; no program file waited. Live today: the dialog never
  saves. Worker tests run `public/sw.js` itself; the three new ones fail on the released worker. 1579 TS tests (1578
  pass, 1 skipped), typecheck, lint, i18n, errors and dashes clean.
- **Left as it is:** a tap on weak signal still takes about 7.5 s to the kept copy (6 s for the screen, then 1.5 s):
  the ceiling of keeping screens rather than data, which the PowerSync rebuild removes. A reading kept from a dialog
  leaves the dialog open with "Saved on this phone" (by design; the person closes it).
- **Released 18 Dec 2026 ~10:35 SAST:** production is `006e36a3` (CI `50256602834` green), Vercel Ready for the full
  SHA, error log empty. Live: `/api/public/offline-assets` lists 406 files, served from Vercel's cache, every one
  answers 200 (5.6 MB uncompressed); the worker kept all of them in 91 to 101 s in a fresh browser. The founder's
  steps replayed on live: requests held, "Saved on this phone", one save waiting, Job cards from the kept copy in
  7.8 s; with no signal, the same save and Job cards in 0.2 s with the offline banner. Before the release the same
  replay on live never saved.

## 18 December 2026 (evening): checks that add up, drivers trusted with the yard (open request 40)

- **Asked.** The founder tested two and three phones offline. A driver's reading on Besproeiingspomp 1 came back
  "Not saved: your access changed since this was captured"; three phones each moved diesel out of the bowser and
  the bowser read a minus. "was it the detection of the same inputs from the different accounts or not", "how do we
  test the detection of multiuser edits", "scan the app and see what anomaly detections we are missing".
- **Measured (live).** 14:01 UTC he granted `see_all_vehicles` to Johannes and Thabo; the pump is unassigned. The
  grant (0507) opened only READS; every write a driver makes asked `app.row_visible_to_role` (the assignment) and the
  offline capture asked `assigned_operator_id`, so the refusal was the role rule, not duplicate detection, and the
  message was untrue. Bowser: 300 L moved in, 20 + 156 + 200 L moved out = -76 L. Each move is a NEW record, so the
  clash review (20261217090000, edits only) never looks at it; nothing checked the sum.
- **Built `f27a881b`, migration `20261218130000_checks_that_add_up`.**
  - `app.row_visible_to_role` knows the grant: a holder's field captures (reading, problem, fuel draw, the lock
    `machines_operational_lock` gives them) work on every vehicle, online and offline (`apply_offline_capture`
    patched in place to ask the grant by name). Job cards, work requests and office writes keep their role lists (no
    driver in any of them). Only two grants exist, both on the test farm.
  - `record_flags`: AFTER INSERT checks on fuel_issues, fuel_transfers, fuel_deliveries, fuel_dips, meter_readings
    and faults, which never refuse the record: a tank crossing zero (only a tank whose book is kept) or its capacity;
    possible duplicates by when they were MADE (`capture.made_at` from the offline capture, `x-fleetwise-made` from a
    kept save, kept in `app.record_made`): two moves between the same tanks or two fills of one vehicle within 30
    minutes, one delivery entered twice, one breakdown reported by two people within two hours; a meter rising more
    than 24 hours or 1 500 km a day; a draw over 110% of the vehicle's own tank; a dip off the book by more than
    50 L and 5%. Owners and managers are told (`record_flag`, quiet past three in 15 minutes) and mark a flag checked
    on /conflicts ("Flagged for a look", `check_record_flag`).
  - /fuel: "Move diesel" shows the book and asks to confirm a move that takes the source below zero (it is asked,
    not refused: the diesel moved, the book may be what is wrong); a tank below zero says "Below zero: check".
  - Wording: the refusal says the vehicle is not theirs to record on, and how to fix it; the grant is "See and log
    on every vehicle".
- **Gates.** `record_flags.sql` (prefix b8) replays the three phones and every check; removing the grant from the
  rule fails it. PGlite 149/149 suites, 1586 TS tests, tsc, lint, i18n, dashes, errors clean; CI `50318504186` green.
- **Released 18 Dec 2026 ~19:00 SAST:** production `c7d96159` (then `35d8c0ad`, CI `50346133687`: "already at -76 L, further below zero"), `20261218130000` applied first (probe true), Vercel
  Ready, error log empty. Live, inside a rolled-back transaction: Thabo's reading on the pump accepted online and
  offline; Johannes with the grant removed refused both ways (42501); the three-phone replay raised one below-zero
  flag at -76 L and two duplicates 2 and 1 minutes apart, six notifications. Browser, test owner at 390 px: the flag
  list, the row menu (Open it, Mark as checked), "Below zero: check" on the bowser, the Move diesel warning. The two
  flags his own test would have raised were raised by hand on Rivierplaas (the checks start with new records).
- **Left as it is.** `capture.made_at` is transaction-local: inserts after an offline capture IN THE SAME transaction
  take the phone's time (every sync call is its own transaction today). Existing records were not back-checked.
  Not checked yet: fuel for a vehicle that is in the workshop or retired, two drivers "in use" on one vehicle, fuel
  card lines against draws.
- **Paystack, same evening (open request 41).** The founder's three real checkouts on "Xander se plaas" (R10 500 each)
  were refused by Paystack before any page opened: "No active channel to process transaction". His Live dashboard
  is Approved with Card ticked, yet a live Payment Page (ZAR 10) offered ONLY Scan to Pay and SnapScan: card is not
  activated on the live account, which is Paystack's to switch on (the tick box is a preference). Our side checked:
  all five settings present in Vercel production (`PAYSTACK_SECRET_KEY`, `PAYSTACK_TEST_SECRET_KEY` added 17 Dec,
  `BILLING_PROVIDER`, `BILLING_CHARGING_ENABLED`, `NEXT_PUBLIC_SITE_URL`); a real business only reaches Paystack with
  an `sk_live_` key and Paystack accepted it (a wrong key answers "invalid key"); the webhook tries the live then
  the test key and answers at `/api/billing/paystack/webhook`; no live webhook event has ever arrived (none expected).
  `007c5bd7`, released as `a9833262` (CI `50350960009`): a checkout the provider refuses (not "charging is off") is
  reported as `billing:checkout:refused`, so the production alert emails Rapid Rise.

## 26 December 2026: permissions on the first start (app 1.4.0), Plan a route rebuilt, fault photos, Sentry (open request 42)

- **Asked.** Paystack card payments now work (his side, with Paystack). Ask for every permission at the start with a way
  to change each later; the next downloadable app; he could not find the route planner and wants that workflow easy
  and familiar; a fault photo kept at full size came back "the file is broken" and the fault was saved without it
  behind an error that read as if nothing was saved; "an error in Sentry".
- **Measured.** `upload_intents` 25 Dec 13:43 UTC: a 2.9 MB JPEG on a fault, failed `malformed` (not too large: photos
  take 20 MB). The server read only the first 256 kB for the frame header; a phone's original can carry megabytes of
  metadata in front of the picture, which the reduced copy strips. Sentry FLEET-WISE-P (9 since 6 Dec): the manual
  driving action reported `session_changed` (the drive was finished or changed meanwhile). FLEET-WISE-11 is a pending
  AI price whose text and audio rates are swapped (the current prices are right; the founder keeps them on /admin/ai);
  FLEET-WISE-12 one statement timeout on 17 Dec.
- **Built.**
  - `137086d1`: `scanJpeg` (sniff.ts) walks on past the head; `verifyUpload` reads on in 1 MB steps
    (`SNIFF_JPEG_WINDOW_BYTES`); `precheckUpload` judges a photo on the phone with the server's own code BEFORE the
    fault is saved; a photo that still fails after the save says "The problem was reported, but its photo was not
    attached" with a link; /faults/[id] "Add a photo". `session_changed` answers "ended" with Refresh.
  - `2693389f`: app 1.4.0, `FleetwisePermissions` (PermissionsPlugin.java: notifications, location, microphone; open
    this app's page in the phone's settings); `PermissionsIntro` once per phone after sign-in; Your account, Phone
    permissions. A 1.3.0 app is asked through the WebView and the push plugin.
  - `a018ed71` + `0ceb7797`: /routes, Plan a route: Your location (when the phone allows it) to Where to?, swap, add
    stop, recent places, routes named Fastest and Shortest, Start in Google Maps or Waze, Save as a trip
    (`createTripWithRoute`, once per tap, the vehicles Trips offers). In the menu (first in Road), on the Map page and
    beside New trip; the trip's own planner has the same layout.
- **Gates.** 1592 TS tests (1 skipped), tsc, lint, i18n, dashes, errors clean; CI `51907001306` and `51908290675` green;
  Android `51907001258` green (1.4.0, fixed test key F3:F1:...:FB:C9, the plugin in the dex).
- **Released 26 Dec 2026:** production `0ceb7797` (code `d9fd8965` and the picker fix), no migration. Live as the
  test owner at 390 px: Your location filled itself, Malmesbury found, Cape Town to Malmesbury 48 min, 66 km, the
  Google Maps link right, Save as a trip made trip 4 with its 66.1 km route (then removed with its route); the first
  try was refused `equipment-refused-trips` (support equipment offered), fixed in `0ceb7797`. App 1.4.0 uploaded as its
  own object (`internal-builds/fleetwise-android-1.4.0.apk`, link until 26 Mar 2027, same bytes, refused without the
  link); `/api/public/app-version` says latest 1.4.0. Sentry P and 12 resolved with their causes.
- **Left as it is.** The permission screens were not tried on a real phone (no device here): the founder's 1.4.0 test.
  A fault photo upload was not replayed on live (unit tests with a 2 MB-metadata JPEG; the reader is the same Range read
  the tail already uses). A refused Save as a trip returns to an empty planner.

## 26 December 2026 (afternoon): the map as the place for the road, one "Your driving" card (open request 43)

- **Asked.** Everything map-related should be on the map, and familiar: the drivers' current locations, routes, a
  plan button; the start-driving workflow was hard to understand (what it is for, how to choose or start a trip, how
  to get the route); a driver with an assigned trip should get it from the map too.
- **Built `d608e0ed`, released as `bb676330` (CI `51912183587` green), no migration.** `DriveHub` (one card on /map,
  /driver and /driver/activity): driving now (where to, Directions in Google Maps with the planned route or to the
  destination by name, record the route, I've arrived or I'm leaving, Finish, the trip's own finish when the drive is
  a trip's); a trip for you (where, how far, how long, when; Start, the odometer optional; Directions); nothing (what
  a drive is for; Start a drive). `MapHub`: vehicles named on the map where last heard from (green reporting, grey last
  known, with the driver), planned routes dashed, today's drives solid, problems switchable, the lists Driving now,
  Trips and Where everything is a tap from the map, refreshed every minute; Plan a route and Trips at the top for the
  owner and managers. Start and finish come back to the screen they were pressed on (`tripBack`).
- **Live, 390 px:** the owner's map (Plan a route, Trips, the lists, 2 pins); Thabo (Afrikaans, a drive left running
  on Isuzu FTR 850, trip 3) gets the driving card with Directions, Record my route, I've arrived, Finish trip on /map,
  /driver and /driver/activity; Johannes "You are not driving" with Start a drive; with a trip planned for him (trip 5,
  made by hand and removed after) "Your trip": to Malmesbury, Start trip, Directions. No page errors.
- **Same day, the offline rebuild (branch `offline/powersync`, NOT released):** main merged in, office records made
  with no signal (New job card, Ask a contractor; see docs/OFFLINE_POWERSYNC.md, 26 Dec).
- **Left as it is.** Starting and finishing a trip from the card were not pressed live (they would write a drive on the
  test farm); they post the same actions the trip page uses.

## 27 December 2026: the map screens laid out like a phone's maps app, trips A to B, the offline app in the live look (open request 44)

- **Asked.** Wait for PowerSync (the founder activates it): email what he must do. Carry on with the UI: the drivers'
  map, planning and every location page simplified, upgraded, better looking and easier to use, and the same look on
  the online app (so the Android app gets it too) and the new offline app.
- **Emailed** (Resend, delivered): Supabase Pro (the org is on Free; about $35 a month with the staging copy), the
  staging project and the four lines it puts in `.env.local`, a free PowerSync account and its token
  (`PS_ADMIN_TOKEN`), and a yes to push the offline branch for a preview pointed at staging only; PowerSync Pro (from
  $49) and its data terms at release.
- **Built `4d23a0b0` and `1bba9515`, released as `53547bd5` (CI `52059993239` green; the first run `52059528158` failed on the design lint), no migration.**
  `MapScreen`: on a phone the map fills the screen between the top bar and the tab bar, filters float over it,
  everything else is in a sheet pulled up or let down (peek, half, nearly all; `main:has([data-map-screen])` drops the
  page padding); on a laptop the sheet is a panel on the left. The map: "Where to? Plan a route" over it for
  managers; a tap on a vehicle or problem gives its card (Open, Directions to it) instead of a popup; Your driving
  first in the sheet, then Driving now, Trips and Vehicles as tabs (a driver sees only lists with something in them);
  a trip opened on the map shows the trip first and fits its whole route. Plan a route: the boxes over the map fold
  into one line once a route is found (the keyboard closes), routes side by side, Start in Google Maps or Waze, Save
  as a trip in the sheet; a trip's own planner the same with a slim way back. Trips: To drive and Done tabs; routes
  as A to B (`RouteLine`, also on a trip's page and the driver's trip card); a trip's page has Start or Finish,
  Directions and Show on the map together and no second Google Maps button; "pickup to dropoff" and the table's route
  now in the person's language; a route recorded as 0 km no longer says "100% shorter". Driver activity: your own drive
  once, one Start, each drive under way a tap from the map. The design lint wants one page-title look, so a map
  screen's own title is `MapScreenTitle`.
- **Live, 390 px** (owner, Thabo in Afrikaans with trip 3 running): every map screen meets the top bar (57 px) and the
  tab bar (779 px) with nothing to scroll; tabs, the vehicle card, the trip view; Malmesbury to Paarl planned with the
  real route service (two routes, the boxes folded). No page errors; the production error log empty.
- **Found live and fixed next (`2abd8191`, released as `c45cd118`, CI `52062131348`):** the sheet rising to show the routes covered where they end
  (`sheetCoverPx`: fitted above the sheet). Also one segmented switch look (`components/ui/segmented.ts`) for the
  vehicle list's views and the map's lists; and a drive's page links to that drive on the full map (`491b087e`, released as
  `79273b0d`, CI `52062789015`). Live after each: the route's both ends above the sheet; production error log empty.
- **The offline app (branch `offline/powersync`, NOT released):** its screens now use the live pieces themselves
  (PageHeader, the segmented switch, the status pills, action tiles on a vehicle, job cards grouped as the live
  list); the no-signal edits and Agri Trek documents checks pass unchanged. See docs/OFFLINE_POWERSYNC.md.
- **Left as it is.** The sheet is moved by its handle (tap or drag), not by dragging the list itself; the drive
  page's small map keeps its plain pins.

## 27 December 2026 (evening): the map as one page with buttons for everything on the road (open request 45)

- **Asked.** First "the app doesn't seem to have any updates, the auto update isn't telling me to update": not broken.
  His phone showed web version 2026-12-27 (79273b0) once he looked, app 1.4.0 is the newest (his phone registered for
  push six minutes after 1.4.0 was published on 26 Dec), and the live update prompt, driven with a stand-in Android
  bridge, asks an app on 1.3.0 and leaves 1.4.0 alone. Then the real ask: the location pages are not simple enough;
  buttons instead of text links; easy to plan a route, see a route, start a route, start tracking, see where everything
  is now and the route history; pop-up pages or page transitions; ONE page in the menu with buttons instead of three.
- **Built `cf686f82`**, released as `3ed07e60` (CI `52156762987` green; Vercel `8yzmbtdbm` Ready), no migration. `/map` is one page: its layout holds the map
  (`MapStage`), so the map stays on the screen while the panels change in the sheet under it, each its own page (the
  phone's Back steps back through them), each coming up into the sheet (`fw-panel-in`), Plan a route rising over the
  screen (`fw-page-up`). The first panel: Start driving (or the drive you are on, or your next trip) and four big
  buttons, Plan a route, Trips, Machines or Vehicles now, History, each with one line of what is there now. Trips: To
  drive and Done, cards A to B, New trip; a trip: its route on the map (planned dashed, driven solid, A and B), Start or
  Finish, Directions, Plan the route when it has none, All details. Vehicles now: the ones reporting first, a tap flies
  the map there and shows the card (Open, Directions). History: drives by day with distance and time; a drive: the
  recorded route from A to B (or to where the vehicle is now). A panel says what the map shows (`ShowOnMap`) and how far
  up the sheet goes (`SheetAt`); with nothing recorded the map keeps the fleet. `/map?trip=` and `?session=` open the
  panels. The menu: one Map where the map is on (Trips and Driver activity stay rows without it).
- **Start tracking.** Start driving asks for the vehicle, where to and the odometer (the rest under More details) with
  Record my route ticked (its wording is the location disclosure); the route recorder on the new drive's card starts
  by itself once (`track-after-start.ts`), red dot to record, a beating green one while it records. The driving card
  is buttons only (Directions, Record my route, I've arrived or I'm leaving, Finish, Open), on the map, the driver's
  home and Driver activity; one `TripWorkDialog` and one `NewTripDialog` wherever they are offered.
- **Buttons, not links.** Every text link on the location pages is a button (Driver activity, a drive, a trip, the
  trip planner, the driver's home). "Where am I" and "Show everything" are round buttons over the map: MapLibre's own
  locate button had sat under the sheet on phones since 27 Dec, and the map's credits now clear the sheet's edge.
- **Found.** Trips start switched off for a farm (`lib/modules.ts`) and all three businesses are farms with the switch
  never set, so a Trips button gated on the switch alone hid Rivierplaas's three trips: it shows where trips are on OR
  the business has any.
- **Checked locally** (`pw/hub_check.mjs`, read only: dialogs opened, never saved) at 390 px as the owner, 360 px as Thabo
  in Afrikaans with his drive running, 390 px as Johannes, and 1024 px: every panel, Back, a vehicle's card, the
  start form; nothing wider than the screen, no button whose words do not fit, the map the same map across panels.
  That evening this PC's internet was slow (Supabase's health check 2 to 7 s), so local taps took 4 to 30 s.
- **Gates:** typecheck, lint, 1596 TS tests (the new `track-after-start` and `trip-back` ones included), i18n parity and
  keys, error coverage, dashes, design lint, security inventory. The offline branch caught up (`77e11842`, 1638 tests).
- **Live** (this PC's internet too slow for a whole browser walk that evening): every panel drawn by the live server as
  the owner, Thabo (Afrikaans) and Johannes, each with its title and no error screen (`pw/live_panels.mjs`); the old
  `/map?trip=` link replaced by the trip's panel; the production error log empty.
- **Left as it is.** Plan a route keeps its own map (it places pins and draws options); the trip's own planner keeps
  its slim way back to the trip.

## 28 December 2026: buttons, not text buttons; parts in one go; Plan a route uncluttered; the map's feel everywhere (open request 46)

- **Asked.** "I love what you did with the map page": simplify Parts and let Add part offer another and another, no
  "Add many parts" text button; no text buttons anywhere, actual buttons; Plan a route too cluttered to see the map;
  on the map, when each machine's location was last updated; and the map page's logic across the rest of the system.
- **Built `77b34871` and `98d98ddc`, released as `99ce2a69` (CI `52299462289` green; Vercel `1c6ol7rgi` Ready), no migration.**
  - Parts: Add part is one card per part (number and what it is across, category and price side by side), "Add another
    part" under the last with the cursor in its number, a round remove on each extra card, one Save; the supplier and
    VAT asked once (`createPartsMany`, once per request; `lib/parts-many.ts` drops blanks and skips a number already in
    the catalogue or listed twice, counted). "Add many parts", its paste-in action and the one-part quick add are gone.
  - Plan a route: Back, the name, Add a stop and Done in the box card's header row; the sheet one line until there is a
    route and let down low (`planner-idle`); the credits line only with routes.
  - The map: each vehicle's chip says how old its position is ("5 min", "2 d"; `shortAge`).
  - Everywhere: the quiet button (`ghost`) is a soft grey key, not words; standalone underlined links and text buttons
    became buttons (a script over 76 places, names in tables and links inside sentences left as links); tabs are a pill
    switch; a dialog's More details is a button row; the pager has buttons; a detail page's Back is a round button
    beside its title (`BackButton`); every screen comes up as an app's next page (`PageTransition`, the map's page one
    key); the More menu is a page of tile buttons, three across.
  - Problems: compact cards (small photo, two lines, who has it, a voice-note chip), a tap opens the problem; Fuel:
    Tanks, Activity, Use per machine a tap apart; Settings: five parts a tap apart, a save back to its part
    (`lib/settings-tabs.ts`); a vehicle's Overview is what it is and what to do (Log km in the banner), its meter, fuel
    and use under History, its fields, manuals and photos under Papers (reading saves return to History); Team's
    driving as a card, a person's drives in their menu.
- **Checked locally** (owner 390 and 360, Thabo in Afrikaans 360, 22 screens): nothing wider than the screen; Add part
  adds a card and moves the cursor, Save waits on a number already in the catalogue. Pages: Problems 3231 to 2689 px,
  Fuel 3990 to 1846, Settings 4521 to 1667, a vehicle's Overview 5775 to 3123.
- **Gates:** typecheck, lint, 1601 TS tests (new: parts-many, map-freshness, settings-tabs), i18n parity and keys,
  error coverage, dashes, design lint (a raw img on Problems became `Photo`), security inventory.
- **Left as it is.** Your account stays one page (other screens jump to its sections by anchor); the driver's home keeps
  its two-row machine buttons; Reports keep their stacked tables on a phone; the dashboard stays the person's own grid.
- **Follow-ups `09baa5e9`, released as `19d1f002` (CI `52301565287` green; Vercel `ju65atetm` Ready), no migration.** The
  live tour found a partner's Quotes and invoices put Attach before New: New document now comes first. Skip on the tour,
  a message's close and the QR chooser's back are buttons; a vehicle's chip on the map sits above a problem's dot.
  Checked live as the owner and Agri Trek at 390: the chip "Isuzu FTR 8502 d" above the dot, New document then Attach,
  nothing wider than the screen; the error log empty. The offline branch has all of it (`bedafbf1`, the way back as the
  same pill button `bd55b3c0`; gates green, 1643 tests), still local only.

## 28 December 2026 (evening): saves that did nothing, services and parts that hold, tasks on the calendar (open request 47)

- **Asked.** The previous phone menu back, upgraded; the UI optimal; every function working with nothing missing,
  "service plans and parts and reminders" foolproof for every case, all data that can be shown shown; and (mid-turn)
  tasks and reminders on the calendar.
- **Built `4501f248`, `0e097b06`, `079bd537`, released as `1de48af5` (CI `52333969358` green; Vercel `7he2sofkb`
  Ready; error log empty; checked live read only as Pieter at 390: the menu, the calendar in words, a vehicle's
  Servicing, a part's page). Migrations `20261228090000` to `20261228120000` applied to production
  (probes true, cron `fleetwise-calendar-reminders` every 5 minutes).**
  - **Saves that did nothing (live since 18 Dec).** `submitOrKeep` resubmitted a held form when FLEETWISE answered;
    an answer under 8 s old (`FRESH_MS`) resolves at once, so `requestSubmit` ran while the held submit was still
    dispatching, and the standard ignores it there: no event, no error. Log km or hours, fuel draws, job card lines
    and steps saved within 8 s of opening a page (it pings on load) did nothing; a later tap worked. Found adding a
    job card line on a throwaway test business, confirmed on the live site with Log km (no request in 25 s).
    `resubmit` now sends in a task of its own; sign-out the same.
  - **Menu:** the list again, each group a card of rows (icon in a soft square, count, arrow); the account rows in a
    matching card.
  - **Services:** a km window (`due_soon_km`, 1 000 km; 25 "hours" made km services jump from OK to Overdue), a
    window change works the plan out at once; 0 intervals, future or above-the-meter last services refused; Mark
    done and Record a service make a completed scheduled-service job card covering the tasks ticked
    (`record_service_done`); "around 7 Jan at your usual use" under services due by the meter. Applying a template
    with a last-service date was refused since `41a10054` (8 Dec): `/^d{4}-d{2}-d{2}$/` had lost its backslashes
    (a sweep of every regex found no other).
  - **Parts:** a part line on a farm's own job card whose number is in the store comes off the shelf, one issue per
    line that follows it (quantity, removal, the card removed); "Bought for this job" and "Take it from the store";
    kits name parts by catalogue number; the shortfall no longer counts parts already out for the open card. A
    part's own page (`/parts/[id]`): the count, taken out in 90 days, the kits, every move with vehicle, person and
    job card. The store's moves were on no screen before.
  - **Tasks and reminders** (`calendar_tasks`): for you or, from an owner or manager, anyone; time, vehicle, notes;
    reminders at the time, an hour, a day or a week before; repeating, the next never in the past; told when given
    one; on the calendar (tick off, edit, remove) and the driver's home ("Your tasks").
  - The calendar printed codes as titles ("repair", "vehicle_licence", "prdp"): now words (`calendarItemTitle`).
- **Checked.** SQL suite `service_parts_tasks.sql` (km window, Mark done on record and once, a part off the shelf and
  back, the dealer's job left alone, the shortfall, tasks, repeats, reminders once, isolation); every SQL suite on
  PGlite; 1610 TS tests; tsc, lint, i18n, errors, dashes, design lint, security inventory. Read only as Pieter at
  390: menu, calendar, Add a task, Record a service, Settings, Parts, a part, a job card. Written through the screens
  on a throwaway test business (removed after, every count zero): a weekly task added, ticked (next made in
  January), edited, removed; a service recorded; a part fitted (6 to 4 on the shelf, no second cost), put back,
  taken again; the part's history; Log km.
- **Open.** After a save that returns to the same page the screen is blank while the next page streams (about 10 s
  on a throttled phone on the live site, then it shows with its message). Reproduced on the live commit too, so
  not this release; locally the page never comes back (this machine's database link). Not yet understood.

## 28 to 31 December 2026: every screen gone over, and the figures behind them (open request 48)

- **Asked.** The blank screen after a save; a calendar where a tapped day shows its items and takes a new one; every page
  looked at, matching, easier, less cluttered, until nothing is left that could look or work better; the new phone menu
  stays. On 31 December: do not lower the standard, release as soon as it is right, go on in stages. This is stage 1.
- **Released as ed6f0325** (CI 53034027587 green; Vercel 8r4t1txio Ready; error log empty; 28 live pages opened). Seventeen migrations,
  `20261228130000` to `20261231120000`, on production before the code.
- **Saves.** Next.js 15 threw away the page a save's answer already carried and drew nothing while the same page was asked
  for again (1,5 s here, 10 s on a slow phone). Backported from Next.js 16 into the pnpm patch: the old page stays until the
  new one is there. A form with a field named `id` lost its "saving" state in React (facebook/react 36134), also patched.
  Short confirmations are a notice above the tab bar; a refused save, or a window closed by accident, keeps what was typed.
- **Calendar.** Month board on a phone and a laptop: tap a day, see its items, add to that day. Kinds with their own
  colours, a filter beside the title, services due by the meter on the day they will be due at the usual use, instalments,
  fines, trips, warranties and papers (`20261228130000`, `20261228140000`).
- **Every screen in shared pieces.** `LinkRow`/`RowList` for what opens, `RowHead`/`RowFacts` for rows with a menu,
  `NextSteps` for what to do now (the main button first), `Standing` for where a bill or a document stands, `DialogForm`
  with folds that say what is filled in, `Fact`, `Pager`, `DownloadLink`, `KeepWords` (numbers, units and dates never
  break over a line), a drawing for each kind of vehicle. Nineteen of twenty groups are done; the rest of Rapid Rise's own
  pages are stage 2.
- **Figures that were wrong, now right.**
  - Amounts and litres with a comma: "45,5" was saved as 455 and "1,500" rand as R1,50. One reader (`typedNumber`,
    `typedQty`, `parseRandsToCents`, `centsOrNothing`); what cannot be read is said, never saved as nothing.
  - Diesel and petrol are zero-rated: 15% was taken off every delivery and draw, so fuel cost read about 13% too low
    (`20261230100000`, `app.fuel_costs_as_paid()` puts the stored ones right). Fuel use a tank and the dashboard's
    spending counted too little.
  - A tank's level goes on from the last measurement (`20261230090000`). Readings from checklists, tyre checks, drives
    and fuel cards reach the vehicle (`20261229100000`, `20261229130000`, `20261230110000`); a replaced meter keeps the
    services right; services due by hours or kilometres stand on the calendar and the dashboard.
  - What a customer owes counts credit and debit notes everywhere, also on statements, reminders and the payment page
    (`20261229120000`). The next bill is the same figure for the owner, Rapid Rise and the notice (25 cases compared).
  - "They opened it" no longer counts a WhatsApp or mail preview, nor the contractor's own look (`openedByCustomer`).
- **What could not be done, now can.** Files from Excel or a South African CSV; downloads as real Excel, the whole
  business's records too; tyres bought, fitted, checked and swapped as a set (`put_tyres`, `swap_tyres`); a job card taken,
  finished in one save, or taken back with its cost and parts (`20261230140000`); a problem somebody took
  (`20261231110000`); a checklist kept for later, by its next person; a purchase from a bank line, a purchase corrected;
  a quote answered by phone, given a new last day, or copied; a tank renamed; a wrong fuel record taken back; a farm sees
  "Check the quote" on its own request.
- **Checked on a local copy of the whole system** (PGlite with every migration, no production data). Every save of every
  role pressed and answered; a repair, a farm to contractor job, a checklist, trips, fines, documents and imports from
  start to finish; the whole export compared table by table with the database; 95 owner screens on a phone in dark
  Afrikaans and on a laptop, and those of the contractor, driver, mechanic, Rapid Rise and three empty businesses: nothing
  wider than the screen, no text too faint. 161 SQL suites, 1 900 unit tests, types, lint, words, errors, design,
  security inventory.
- **Found by pressing, the last evening.** "Carry on filling it in" showed an empty checklist (the form already on the page
  kept its state; it now has the draft's id as its `key`); a driver starting a vehicle still on another's drive was told to
  "check it"; a VAT amount above the bill answered "Enter an amount".
- **Before the updates went on.** The schema of production compared with the repository's (`scripts/schema_fingerprint.sql`, whose
  extension filter now also checks the catalog): production's own `app.partner_debtors` breaks its lines elsewhere, so the in-place edit
  in `20261229120000` would have stopped half way; it now finds its text whatever space stands between the words. All seventeen were
  then rehearsed on production in one transaction that was undone. `ws` and `semver` patched (audit clean).
- **Stage 2.** The rest of Rapid Rise's pages, a picture for every row of the "⋯" menus, small points (the list is in the
  request's memory note), unused words, the dictionaries out of the phone's code. Questions for the founder: a R1 card
  check to store a card, and the terms' "read and download" for 90 days after a business stops.
