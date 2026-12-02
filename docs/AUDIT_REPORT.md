# Salon Suite — Master Requirements Audit

| Field | Value |
|---|---|
| Document | Existing-system audit against the master platform requirements |
| Version | 1.0 (audit baseline) |
| Date | 23 November 2026 |
| Repository | `salon-suite/` |
| Code state | v1.0.0, commit `d770855`, working tree clean |
| Application changes | **None.** This audit is read-only; no source, schema, seed, CSS or database file was modified |
| Status | Findings submitted for approval. No development starts until approval is given |
| Companion documents | `README.md` (documentation index), `PROJECT_OVERVIEW.md`, `FEATURES.md`, `DATABASE.md`, `WORKFLOW.md`, `DESIGN_GUIDELINES.md`, `FUTURE_ROADMAP.md`, `CHANGELOG.md` |

---

## 1. Executive summary

Salon Suite is a working, self-contained salon platform: a public booking website, a staff console, a booking engine, a customer CRM, a rota, packages with QR redemption, WhatsApp messaging and basic reporting. The core booking and diary workflow is real and usable, the design system is coherent, and the data model already contains most of the entities a larger platform needs.

It is **not yet** the platform described in `MASTER_PROMPT.md`. Five headline capabilities are missing or incomplete:

1. **Treatwell is a CSV import shell, not an integration.** There is no authorised API client, no webhook receiver, no scheduled sync, and no two-way protection. Worse, the booking importer currently cannot insert a new imported booking because the database rejects the `treatwell` source value (confirmed by a scratch-database probe).
2. **Loyalty is an accrual counter.** Points are added when an appointment is completed, but there is no points ledger, no redemption, no reward catalogue, no expiry and no adjustment history. The same appointment can accrue twice through status changes.
3. **Marketing is WhatsApp-broadcast only.** There is no email or SMS channel, no campaign record, no per-channel consent ledger (source, wording version, date, withdrawal) and no attribution. The broadcast UI claims marketing consent is enforced, but only one of the selectable segments actually filters it.
4. **Website content has no editorial workflow.** Content is a key/value table; offers have active and date fields but no draft, preview, approval, publish, schedule or unpublish states. The `/preview` endpoint returns the live site, not a staged version.
5. **Analytics stop at operational reporting.** Dashboard KPIs, a period report and a staff sales report exist. Staff targets, treatment profitability, retention cohorts, campaign attribution and an AI analyst do not. Revenue is calculated three different ways in three places, so figures do not reconcile.

The recommended approach is **preserve and extend**, not rebuild. Reuse the existing `customers`, `appointments`, `appointment_items`, `package_*`, `notifications`, `audit_log` and `settings` tables, the existing design tokens, the existing booking wizard and the existing role model. Add new tables and services alongside them, and fix the correctness defects first so new modules are built on trustworthy data.

### 1.1 Verdict by requirement cluster

| Requirement cluster | Verdict | One-line reason |
|---|---|---|
| Existing website and brand preservation | **Strong base** | Coherent tokens, responsive layout, no build step, low dependency surface |
| Treatwell / booking source | **Partial, defective** | CSV UI and mapping exist; booking insert fails; no API/webhook/sync |
| One central customer database | **Partial** | Single `customers` table and duplicate review, but uncertain matches overwrite data and consent is thin |
| Loyalty and rewards | **Not built as specified** | Accrual only; no ledger, redemption, rewards, expiry or evidence |
| Birthday rewards | **Partial** | Automatic discount and WhatsApp message; no unique voucher, single redemption, exclusions or minimum spend |
| Email/SMS marketing | **Not built** | WhatsApp only; no channels, campaigns or consent evidence |
| Consent management | **Partial, risky** | Two booleans plus one timestamp; broadcast consent gap |
| Website content workflow | **Partial** | Key/value editing, offers and notice bar; no draft/approval/schedule |
| Staff targets and analytics | **Partial** | Sales/commission and period report; no targets, cohorts, profitability |
| AI data analyst | **Not built** | No integration, no governed query layer, no approved data scope |
| RBAC and audit | **Partial** | Four roles enforced server-side and an audit table; no user administration, no administrator role, incomplete audit coverage |
| Customer PWA and accounts | **Not built** | Responsive public site only; no customer login, account area or installable app |

---

## 2. Scope, method and evidence

### 2.1 Scope

Audited:

- the running application and its repository (`server/`, `public/`, `scripts/`, `docs/`, configuration);
- the live SQLite database in read-only mode (row counts and schema only);
- the public site, admin console, API surface, scheduling engine, CRM, packages, messaging and reporting code;
- the seven baseline documents already created in `docs/`.

Not audited in depth (no tooling or credentials available):

- Treatwell's partner documentation and account entitlements — **must be confirmed with Treatwell, not assumed**;
- any email, SMS, payment or AI provider;
- production hosting, TLS termination, DNS, backups and monitoring;
- formal WCAG conformance, real-device matrix and load testing.

### 2.2 Method

1. Read the repository and configuration files.
2. Traced request flows from the public site and admin console into routes, services and SQL.
3. Queried the live database read-only for schema, row counts and constraint definitions.
4. Reproduced a suspected defect against a **copy** of the database in a temporary folder. The production database was not written to.
5. Cross-checked implementation against `MASTER_PROMPT.md` and `docs/13_MASTER_PROJECT_CHECKLIST.md`.
6. Recorded only what the code and data support; anything unverified is labelled as an assumption or open question.

### 2.3 Status legend used in this report

| Label | Meaning |
|---|---|
| **Implemented** | Working end to end, in the UI and API, with persistence |
| **Partial** | Some of the requirement works; named gaps remain |
| **API-only** | Backend exists but there is no usable UI, or the UI path is unreachable |
| **Not built** | No code or data model for the requirement |
| **Defect** | Implemented in intent but demonstrably incorrect or unreachable |

### 2.4 Verified data volumes (live database, read-only)

These are demo/sample volumes, useful for sizing and regression fixtures, not business figures.

| Table | Rows |
|---|---|
| customers | 24 |
| appointments | 424 |
| appointment_items | 424 |
| services | 19 |
| staff | 7 |
| users | 5 |
| package_purchases | 9 |
| package_redemptions | 16 |
| notifications | 7 |
| offers | 3 |
| reviews | 6 |
| treatwell_imports | 0 |
| audit_log | 2 |

The low `audit_log` count confirms that audit coverage exists for API mutations but not for seed data and not for every write path.

---

## 3. Technology stack

### 3.1 Verified stack

| Layer | Technology | Evidence |
|---|---|---|
| Runtime | Node.js `>=22.5` declared; v26.13.1 observed on this machine | `package.json` `engines`; `node -v` |
| HTTP | Express declared `^5.1.0`, installed and locked at `5.3.0` | `package.json`, `package-lock.json`, `node_modules/express/package.json` |
| Database | SQLite through built-in `node:sqlite` (`DatabaseSync`), WAL, foreign keys, 5-second busy timeout | `server/db.js` |
| Frontend | Static HTML plus vanilla ES modules; no framework, bundler or transpiler | `public/` |
| Styling | Hand-written CSS with custom properties; two stylesheets | `public/css/site.css`, `public/css/admin.css` |
| Auth | Custom scrypt password hashing and HMAC-SHA256 signed HttpOnly cookie | `server/auth.js`, `server/db.js` |
| Scheduling | In-process `setInterval` tick for notifications and the birthday job | `server/index.js`, `server/whatsapp.js` |
| Messaging | WhatsApp Cloud API when configured; `wa.me` click-to-send fallback | `server/whatsapp.js` |
| Runtime dependencies | `express` only | `package.json` |
| Tests / CI | None found (no test files, no `.github/`) | repository scan |
| Scripts | `start`, `dev`, `seed`, `reset`, `backup` | `package.json` |

### 3.2 Assessment

**Strengths**

- Very small dependency and attack surface: one runtime dependency, no build pipeline, no client framework.
- Node 22+ gives built-in SQLite, `fetch`, `crypto` and test runner if needed; new modules can avoid new packages.
- Plain ES modules are easy to read and deploy; static assets are served directly.
- Money is stored as integer pence; timestamps are UTC ISO; salon rendering uses `Europe/London`.

**Constraints**

- SQLite is single-writer. It is adequate for one salon and modest concurrency, but not for multi-branch write-heavy use without a migration decision.
- The in-process scheduler and in-memory rate limiter reset on restart and do not coordinate across processes. A second instance would duplicate scheduled sends unless work is claimed transactionally.
- No migration-version table. Schema changes are applied with defensive `ensureColumn`-style steps; drift between environments is possible.
- No automated tests, no CI and no linting, so every roadmap phase currently depends on manual regression.
- Node 22.5 is the declared floor but `node:sqlite` behaviour and warnings differ across versions; pin the runtime in deployment.

**Decision required:** keep the current stack for the next phases (recommended) and add tests, migration tracking and a single-instance deployment assumption. Replacing the stack or database is not justified by the audit and would violate the preservation constraint.

---

## 4. Architecture

### 4.1 Topology

```
Browser (public site) ─┐
Browser (admin console)┴─> Express 5 single process ─> SQLite file (WAL)
                                   │
                                   ├─ static files (public/)
                                   ├─ JSON API (/api/public, /api/auth, /api/admin)
                                   └─ in-process scheduler (60s tick)
```

- One Node process serves the API, static files, admin console and scheduled jobs.
- Data lives in one SQLite file under `data/`, with WAL sidecar files.
- Session state is stateless: a signed cookie carries the user id and expiry; the user record is re-read on each request.
- `sameOrigin` middleware guards mutating `/api/admin` requests.

### 4.2 Module responsibilities

| Module | Responsibility |
|---|---|
| `server/index.js` | App wiring, middleware, static hosting, error handling, scheduler start |
| `server/db.js` | Schema, defensive migrations, settings defaults, demo seed |
| `server/auth.js` | Password hashing, session cookie, roles, rate limiting, origin check |
| `server/scheduling.js` | Service bundles, qualified staff, availability, bookability, overlap checks, day windows |
| `server/bookings.js` | Customer upsert, booking creation, status changes, reschedule, dashboard, period report |
| `server/packages.js` | Package plans, purchases, payments, redemption, birthday logic, staff sales report |
| `server/treatwell.js` | CSV parsing, matching, imports, mappings, manual customer merge |
| `server/whatsapp.js` | Templates, queue, outbox, broadcasts, inbound opt-outs, delivery |
| `server/routes/public.js` | Public payload, availability, booking, lookup, cancel, waitlist, package purchase |
| `server/routes/admin.js` | All admin endpoints and role gates |
| `server/routes/auth.js` | Login, logout, current user |
| `public/js/site.js` | Public rendering and booking wizard |
| `public/js/admin.js` | Hash-router console and modals |
| `public/js/api.js` | Fetch wrapper and error handling |

### 4.3 Architectural observations

- The layering is pragmatic and consistent: routes validate and authorise, service modules own business rules, SQL is inline.
- Business rules are sometimes duplicated between `bookings.js`, `packages.js` and `routes/*.js`, which is how the revenue and consent inconsistencies arose. A shared reporting/consent service is the right extraction point.
- Side effects (loyalty accrual, thank-you messages, payment completion) are attached to status changes rather than modelled as explicit events. This makes them easy to duplicate and hard to audit.
- The scheduler is the only asynchronous worker. There is no outbox claim/lease strategy beyond status fields, no dead-letter queue and no provider retry policy beyond attempts.
- Static hosting revalidates files, so deploy-time cache busting is not an issue today.

---

## 5. Pages and modules

### 5.1 Public website

| Area | Status | Notes |
|---|---|---|
| Hero, about, footer and brand content | Implemented | Driven by `site_content` key/value store |
| Notice/announcement bar | Implemented | Text, link, tone, active flag; no scheduling or approval |
| Services with category tabs | Implemented | Live from `services`; no per-service detail pages |
| Team profiles | Implemented | Name, title, bio, colour, skills |
| Offers section | Partial | Active offers with date windows; no draft, approval or preview |
| Birthday band | Implemented | Shows configured percentage and window |
| Reviews | Implemented | Curated rows; optional Google Places sync |
| Booking wizard | Implemented | Six steps, live availability, service bundle, staff choice |
| Booking lookup and self-service cancel | Implemented | Reference plus phone |
| Online package purchase | **Defect / API-only** | Endpoint exists; `renderPackages()` is never called and `#packages`, `#packageGrid`, `#packageFormCard` markup is absent from `index.html` |
| Waitlist | **API-only** | `POST /api/public/waitlist` exists; the page says “join the waitlist below” but no form is rendered |
| Customer accounts / PWA | **Not built** | No customer login, account area, manifest, service worker or install flow |
| SEO essentials | Partial | Title, description, Open Graph; no JSON-LD, canonical, `robots.txt` or `sitemap.xml` |
| Accessibility | Not formally audited | Semantic landmarks and labels present; no test coverage or focus-management audit |

### 5.2 Admin console

The console is a hash-router SPA with 14 views. Server-side authorisation is the real control; sidebar hiding is convenience only.

| View | Status | Notes |
|---|---|---|
| Dashboard | Implemented | Day KPIs, diary, birthdays, alerts |
| Calendar | Implemented | Day/week diary, status changes, payment recording |
| Clients | Implemented | Search, segments, profiles, package history, manual merge |
| Packages | Implemented | Plans, in-store sales, approval, payment, QR redemption |
| Services | Implemented | CRUD, pricing, duration, buffer, deposit, online flag |
| Team | Implemented | Staff CRUD, skills, commission |
| Rota | Implemented | Shifts, copy/template, time off, conflict detection |
| Sales | Implemented | Per-staff sales, commission, CSV export |
| Website | Partial | Content keys, offers, notice, hours, reviews; no editorial workflow |
| Messages | Partial | Outbox, templates, broadcast; WhatsApp only |
| Reports | Partial | Period totals, by day/staff/service; no targets or cohorts |
| Settings | Implemented | Salon, booking, loyalty, birthday, packages, reviews, integration keys |
| Treatwell | Partial | CSV paste, history, mapping confirm/reject, enable toggle |
| Audit | Implemented | Read-only list with filters |

### 5.3 API surface

| Group | Approximate scope |
|---|---|
| `/api/auth` | login, logout, me |
| `/api/public` | site payload, services, staff, reviews, packages, availability, month availability, booking create, lookup, cancel, waitlist, package purchase, customer packages |
| `/api/admin` | dashboard, search, appointments, customers, services, staff, rota, time off, site/notice/hours, offers, packages and purchases, reviews, sales, reports, templates, broadcast, Treatwell, settings, audit, exports |

The API is coherent and REST-ish. Two route-order defects break CSV exports (see §13, R8).

---

## 6. Design and branding

### 6.1 What exists

- Two token systems, one per surface, built on CSS custom properties: warm paper/ink tones and a plum/gold accent for the public site; a denser neutral shell for admin.
- A consistent component vocabulary: buttons (`btn`, `btn-ghost`, `btn-sm`), cards, tables, badges, fields, modals, toasts, tabs, pills.
- Typography pairing (serif display for the public brand, system sans for UI), generous spacing and responsive breakpoints.
- Public brand voice is specific and coherent (“a salon that remembers you”), with an editorial layout rather than a generic template.
- Admin uses a persistent sidebar on desktop and an off-canvas drawer on mobile.

### 6.2 Implications for new modules

New modules must reuse the existing tokens, card/table/form patterns and modal conventions. No second design language, no component framework, no icon library. New views should be added as hash routes with the same header/`setHeader` pattern.

### 6.3 Gaps and risks

- No documented component inventory until `DESIGN_GUIDELINES.md`; new developers must read CSS to discover patterns.
- No dark mode, no density switch, no design-token export; not required, but avoid hard-coded colours.
- Contrast and focus states are plausible but not formally measured. Add an accessibility pass before the content and campaign modules ship, because those add the most forms.
- `admin.css` and `site.css` have some duplicated primitives; extend rather than fork.

---

## 7. Database and data model

### 7.1 Inventory

22 tables, grouped by purpose:

| Group | Tables |
|---|---|
| Identity and access | `users`, `staff` |
| Catalogue | `services`, `staff_skills` |
| Customers and bookings | `customers`, `appointments`, `appointment_items` |
| Rota | `shifts`, `time_off`, `opening_hours` |
| Website | `site_content`, `offers`, `offer_services`, `reviews` |
| Messaging | `message_templates`, `notifications` |
| Demand | `waitlist` |
| Packages | `package_plans`, `package_purchases`, `package_redemptions` |
| Configuration and governance | `settings`, `audit_log` |
| Treatwell | `treatwell_imports`, `treatwell_mappings` |

### 7.2 Conventions

- TEXT primary keys with prefixes (`cus_`, `apt_`, `svc_`).
- Money as integer pence; percentages as REAL where used for display/config.
- Timestamps as UTC ISO strings; salon-local rendering in `Europe/London`.
- Snapshot fields on line items (`name_snapshot`, `price_pence`, `duration_min`) so historical bookings survive catalogue edits.
- Foreign keys enabled; cascades used for dependent rows.
- `settings` is a global key/value table with typed-by-convention string values.
- Phone is the customer identity key (`UNIQUE`); email is not unique.

### 7.3 Data-model gaps against the requirements

| Requirement | Current state | Consequence |
|---|---|---|
| Visit-based loyalty with history | `customers.loyalty_points` integer only | No ledger, no earn/redeem/adjust events, no expiry, no audit trail |
| Unique birthday voucher, one redemption | Discount computed from DOB at booking time | No code, no redemption record, no limit, no exclusions, no minimum spend |
| Channel-specific consent evidence | `whatsapp_opt_in`, `marketing_opt_in`, one `consent_at` | Cannot prove source, wording/version, channel, or withdrawal history |
| Campaign records and attribution | `notifications` only | No campaign, audience snapshot, schedule, delivery/engagement or revenue attribution |
| Content draft/approval/publish | `site_content` key/value; `offers.active` and date window | No version, state, approver, schedule or expiry audit |
| Staff targets | None | Cannot compare actual against target |
| Treatment profitability | Price and commission only; no cost model | Cannot compute margin |
| Customer accounts | None | No authenticated customer identity beyond booking reference |
| Import identity | `treatwell_mappings` with confidence | Uncertain matches write to the customer before review (see §13) |

### 7.4 Integrity observations

- `customers.phone` is `UNIQUE`, but no normalised-email uniqueness or case-insensitive constraint. Duplicate emails are possible.
- `appointments.source` has a `CHECK` that excludes `treatwell`, while the importer inserts `treatwell`. This is the confirmed import failure.
- `appointments.status` has a `CHECK` but no transition rules. Any status can follow any other.
- Hard-deleting a customer cascades appointments (and, through foreign keys, dependent package rows), which conflicts with accounting retention.
- No schema-version table; migrations are defensive and idempotent but not ordered or recorded.
- Backups are scriptable (`scripts/backup.mjs`) but not scheduled or restore-tested.

Full table and column detail: `DATABASE.md`.

---

## 8. Booking flow and Treatwell

### 8.1 Public booking flow (implemented)

1. Choose one or more services (category tabs, live prices and durations).
2. Choose a team member or “any”.
3. Pick a date and slot from live availability, with a month view.
4. Enter name and phone; optional email, date of birth and notes; consent checkboxes.
5. Confirm; the server revalidates the slot inside a transaction, upserts the customer by phone, snapshots line items, applies any birthday discount and writes the booking.
6. Confirmation shows a reference; the customer can later look it up with reference plus phone and cancel.

Safeguards present: minimum notice, booking horizon, opening hours, staff skills, staff shifts, approved time off, overlap re-check, rate limiting, same-origin check, server-side validation, snapshot pricing.

### 8.2 Availability logic

- Builds free windows from opening hours and staff shifts.
- Subtracts existing non-cancelled appointments.
- Steps candidate starts by `booking.slot_step_minutes`.
- Blocks candidates inside the minimum-notice window and beyond the horizon.

### 8.3 Booking defects and limitations

| # | Finding | Impact |
|---|---|---|
| B1 | Staff breaks (`shifts.break_min`) are read but never subtracted from availability | Customers can book over a stylist's break |
| B2 | `services.online_bookable` is editable but not enforced when building the public service list or validating a booking | Services marked not bookable online can still be booked |
| B3 | Status transitions are unrestricted; re-completing an appointment accrues spend, visits and points again | Inflated loyalty balance and customer lifetime value |
| B4 | No optional online deposit or card payment; deposits are recorded manually | No protection against no-shows beyond policy |
| B5 | No public reschedule for customers (admin reschedule exists) | Avoidable cancellations and phone traffic |
| B6 | Waitlist endpoint has no UI | Demand capture advertised but unavailable |
| B7 | Online package purchase UI is unreachable dead code | Package revenue is in-store only — **resolved: the public site calls `/api/public/packages/:planId/purchase`** |
| B8 | `GET /customers/:id` shadows `GET /customers/export.csv`; `GET /appointments/:id` shadows `GET /appointments/export.csv` | Client and appointment CSV exports resolve to a record lookup and fail — **resolved 2 December 2026; static export routes now register first** |
| B9 | Dashboard and reports use UTC date boundaries (`substr(start_at,1,10)`, `T00:00:00Z`) | Late-evening summer bookings can land on the previous day |
| B10 | Revenue is gross item price in the staff sales report, paid amount in dashboard/report totals, and paid amount again in the by-day series | Sales, commission and dashboard figures do not reconcile |

### 8.4 Treatwell status

| Capability | Status | Evidence |
|---|---|---|
| CSV customer import | Implemented | Paste CSV, validation, import history, error list |
| CSV booking import | **Defect** | New appointments insert `source='treatwell'`, rejected by the `CHECK` constraint |
| Customer matching | Partial | Phone exact, email exact, Treatwell ID, fuzzy name+phone/email |
| Duplicate review | Partial | Mappings at confidence >= 0.9 are auto-confirmed; 0.7–0.8 are “pending” but the matched customer is **updated before review** |
| Manual merge | Implemented | Admin merge by customer ID, with audit |
| Import history | Implemented | Rows total/created/updated/skipped, errors, status |
| Authorised API access | **Not built / unverified** | No API client, no credentials, no partner documentation in the repo |
| Webhooks | Not built | No receiver |
| Scheduled export ingestion | Not built | Imports are manual paste only |
| Two-way calendar sync | Not built | No outbound writes to Treatwell |
| “Connected” status | Misleading | Enable toggle and `api_url` are stored, but no sync runs; status can read “Connected” without a working connection |

**Position:** Treatwell API access must be confirmed in writing with Treatwell. Until then, CSV import is the only lawful fallback. Never scrape Treatwell or bypass access controls. The system must not claim a sync capability it does not have.

**Strategic decision required:** Treatwell is described as the current booking source, while Salon Suite already has its own booking engine and diary. Running both without sync creates double-booking risk. Choose one of:

- **A. Treatwell remains source of truth:** Salon Suite must ingest bookings frequently (authorised API/webhook or scheduled CSV), and its own public booking should be paused or write through to Treatwell. This is the highest integration cost.
- **B. Salon Suite becomes source of truth:** Treatwell is used for discovery/profile only; imports are historical/one-off; the public booking stays in Salon Suite. This is the lowest risk and best fit for the current code.
- **C. Hybrid with manual reconciliation:** Keep both temporarily, block availability manually, and review daily. Acceptable only as a short bridge.

Recommendation: **B**, with a one-off and ongoing CSV path for any Treatwell-originated bookings during transition. Confirm with the salon before Phase 1.

---

## 9. Authentication, roles and audit

### 9.1 Authentication

| Control | State | Notes |
|---|---|---|
| Password storage | Implemented | scrypt with per-user salt, constant-time comparison |
| Session | Implemented | HMAC-SHA256 signed HttpOnly, SameSite=Lax cookie, 7-day fixed expiry |
| Session refresh | Not built | No sliding renewal; users are signed out after 7 days |
| Session revocation | Not built | Logout clears the cookie; a copied token remains valid until expiry |
| Password change/reset | Not built | No endpoints or UI |
| Login rate limit | Implemented | 8 attempts per 15 minutes per IP |
| API rate limits | Implemented | Booking and read limits; in-memory per process |
| CSRF | Partial | Origin check on admin writes, but requests with no `Origin` header pass; SameSite=Lax is the main mitigation |
| Cookie `Secure` flag | Not set | Must be added behind HTTPS in production |
| Demo credentials in UI | **Risk** | `admin.html` pre-fills `owner@lumiere.test` / `salon123` |

### 9.2 Roles

Implemented roles: `owner`, `manager`, `reception`, `staff`.

| Capability | Owner | Manager | Reception | Staff |
|---|---|---|---|---|
| Dashboard/calendar | Yes | Yes | Yes | Yes |
| Own appointments only | — | — | — | Yes |
| Client records | Yes | Yes | Yes | Read/limited |
| Packages and redemption | Yes | Yes | Yes | Redeem own |
| Services/team/rota | Yes | Yes | No | No |
| Sales and reports | Yes | Yes | No | No |
| Website/content | Yes | Yes | No | No |
| Settings/integrations | Yes | Yes | No | No |
| Customer erasure | Yes | No | No | No |

The requested **`administrator`** role does not exist. Decide whether “administrator” means business owner (map to `owner`) or system administrator (a new, narrower platform role). Do not rename roles without a migration plan; add a permission layer instead.

No general user-administration UI exists: accounts cannot be created, invited, have their password reset, or be deleted from the console. The one exception is a safe owner-only extension added after this audit: an owner can change the role or active flag of an existing login linked to a staff record (with self-lockout and last-owner guards). Safe staff onboarding/offboarding and password rotation still need a full account lifecycle.

### 9.3 Audit logging

- `audit_log` records actor id/name, action, entity, entity id, detail, IP and timestamp.
- Most admin mutations call `audit()`; customer erasure is explicitly recorded.
- Gaps: seed/demo writes, some bulk/importer paths, consent changes (only generic customer update), report/export reads, and failed authorisation attempts are not consistently recorded.
- The audit log is append-only by convention, not by database permission. An owner-level database user could alter it.
- No retention or export policy for audit records.

Recommendation: define an auditable-event catalogue, log consent and campaign events explicitly, and add read-only audit access for managers. Never log full customer records or secrets in `detail`.

---

## 10. Integrations

| Integration | Status | Detail |
|---|---|---|
| WhatsApp Cloud API | Implemented, optional | Env-gated; template queue and outbox; `wa.me` fallback; inbound STOP/START webhook handling |
| Treatwell | Partial, defective | CSV import/mapping/history; no API, webhook or scheduled sync; booking insert fails |
| Google reviews | Implemented, optional | Places API sync when `GOOGLE_PLACES_API_KEY` and place id are set; curated fallback |
| Payments | Not built | No Stripe/PSP; deposits and payments are recorded manually |
| Email | Not built | No provider, templates, unsubscribe or delivery tracking |
| SMS | Not built | No provider or consent record separate from WhatsApp |
| AI data analyst | Not built | No model integration, no governed dataset, no query boundary |
| Calendar sync | Not built | No ICS/Google Calendar feed |
| Accounting/export | Partial | CSV exports exist; client/appointment exports were broken by route shadowing (resolved 2 December 2026) |

Integration principles for delivery:

- Every external capability must be environment-gated and degrade to a documented manual fallback.
- Credentials live in environment variables or a secrets store, never in the database, repo, logs or browser.
- Inbound webhooks require signature verification, replay protection and idempotency.
- No integration may invent data, endpoints or capabilities.

---

## 11. Reusable assets

These are the assets worth extending rather than replacing.

| Asset | Reuse plan |
|---|---|
| `customers` table and client profile UI | Single source of truth; add consent ledger and identity fields alongside |
| `appointments` + `appointment_items` | Keep as booking history; add event/ledger links; fix status transitions and source constraint |
| `packages` and `package_redemptions` | Extend for visit-based loyalty rewards and voucher codes; do not duplicate redemption logic |
| `notifications` outbox | Generalise to channel-aware delivery with campaign id and provider message id |
| `settings` key/value store | Keep for configuration; add typed validation and an admin settings schema |
| `audit_log` | Reuse for all new write paths; add an event catalogue |
| `site_content`, `offers`, `offer_services` | Add version/state tables rather than replacing the content store |
| `treatwell_imports`, `treatwell_mappings` | Keep; add raw-row staging, match review before write, and a sync-run record |
| Booking wizard and availability engine | Extend with deposits, reschedule and voucher validation |
| Design tokens and component patterns | Reuse for every new view; no new visual system |
| Auth/session/role gate | Reuse; add permission checks and user administration |
| Reporting queries | Consolidate into one reporting service with one revenue definition |
| Seed/reset/backup scripts | Extend for test fixtures and restore drills |

---

## 12. Missing features and requirement gaps

### 12.1 Gap matrix

| # | Requirement | Status | What exists | What is missing |
|---|---|---|---|---|
| G1 | Treatwell import and sync | Partial / defective | CSV paste, matching, mappings, history | Working booking insert, staging, API/webhook, schedule, sync decisions |
| G2 | One central customer database | Partial | Single table, phone uniqueness, merge | Email identity, consent ledger, review-before-write, merge UI by search |
| G3 | Visit-based loyalty | Not built as specified | Points accrual per completed appointment | Ledger, redemption, reward catalogue, expiry, adjustments, statements |
| G4 | Birthday rewards | Partial | Auto discount, annual WhatsApp, settings | Unique voucher, one redemption, exclusions, minimum spend, consent gating |
| G5 | Email and SMS marketing | Not built | WhatsApp templates/broadcast | Channels, provider adapters, campaigns, scheduling, unsubscribe, delivery stats |
| G6 | Consent management | Partial / risky | Two booleans and one timestamp | Per-channel source, wording version, date, withdrawal, proof, segment enforcement |
| G7 | Content workflow | Partial | Key/value content, offers, notice | Draft, preview, approval, publish, schedule, unpublish, expiry, version history |
| G8 | Staff targets and analytics | Partial | Sales, commission, period report | Targets, attainment, profitability, retention cohorts, utilisation trends |
| G9 | AI data analyst | Not built | — | Governed data layer, allowlisted metrics, read-only access, “no data” behaviour, audit |
| G10 | RBAC and user administration | Partial | Four roles, server gates, owner-only role/active editing for linked logins | Account creation/invites, password lifecycle, full permission matrix |
| G11 | Audit logs | Partial | Mutation audit table | Event catalogue, consent/campaign events, coverage, retention, tamper resistance |
| G12 | Customer PWA and accounts | Not built | Responsive site, booking lookup | Customer auth, account area, saved details, installable app |
| G13 | Payments and deposits | Partial | Manual payment recording | PSP, online deposit, refunds, reconciliation |
| G14 | Waitlist and reschedule | API-only / partial | Waitlist POST, admin reschedule | Public waitlist UI, public reschedule |
| G15 | SEO and performance | Partial | Metadata, Open Graph | JSON-LD, canonical, sitemap, robots, image strategy, measured budgets |
| G16 | Quality assurance | Not built | Manual scripts and docs | Unit/integration/E2E tests, CI, fixtures, regression suite |

### 12.2 Explicitly absent (do not imply otherwise)

- No email or SMS provider.
- No payment provider.
- No marketing campaign object or attribution.
- No loyalty redemption.
- No unique birthday voucher.
- No content approval workflow.
- No staff targets.
- No AI analyst.
- No customer accounts or PWA.
- No Treatwell API or webhook.
- No automated tests or CI.

---

## 13. Risks register

Severity reflects business impact if shipped or relied upon as-is. Likelihood assumes the current code is used without the listed fix.

| ID | Risk | Severity | Likelihood | Evidence | Required mitigation | Phase |
|---|---|---|---|---|---|---|
| R1 | Treatwell booking import cannot insert new bookings | **Critical** | Certain | Scratch-DB probe: `CHECK constraint failed: source IN ('online','phone','walkin','instagram','admin')` | Add `treatwell` to the source domain (migration + test) and validate imported statuses | 0 |
| R2 | Marketing messages can reach customers without marketing consent | **Critical** | High | `segmentCustomers` filters `marketing_opt_in` only for the `marketing` segment; UI says all segments are consent-filtered | Enforce channel + marketing consent in the broadcast service regardless of segment; test each segment | 0 |
| R3 | Default admin credentials are pre-filled in the login page and seeded | **Critical** | Certain if deployed | `public/admin.html` values; seed users with `salon123` | Remove prefill, force first-run password change, disable demo seed in production | 0 |
| R4 | Uncertain Treatwell matches overwrite customer data before review | **High** | High | Fuzzy matches at 0.7/0.8 update name/email/DOB/address/notes then queue a pending mapping | Stage imported rows; write only after confirmation; high-confidence auto-match must be documented | 1 |
| R5 | Loyalty and lifetime value can be inflated by status changes | **High** | Medium | `setStatus` allows completed→confirmed→completed; completion accrues each time | Add a transition matrix and idempotent accrual keyed by appointment | 2 |
| R6 | Revenue figures disagree across screens | **High** | Certain | Gross item price vs `paid_pence` vs by-day totals | One reporting service, one revenue definition, reconciliation tests | 0/5 |
| R7 | Reports and dashboard use UTC day boundaries | **Medium** | Certain | `substr(start_at,1,10)` and `T00:00:00Z` in dashboard/report | Compute salon-local day ranges in SQL parameters | 0 |
| R8 | CSV exports are unreachable | **Medium** | Certain | `/customers/:id` and `/appointments/:id` registered before the `.csv` routes | Reorder or constrain ID patterns; add route tests | 0 |
| R9 | Breaks do not reduce availability | **Medium** | High | `dayWindows` carries `breakMin` but never subtracts it | Subtract breaks from windows; add tests | 0 |
| R10 | `online_bookable` is not enforced | **Medium** | High | Public site payload and `serviceBundle` filter on `active` only | Enforce in public listing and booking validation | 0 |
| R11 | Customer erasure destroys financial history | **Medium** | Medium | Hard delete cascades appointments and dependent rows | Pseudonymise/anonymise by default; retain financial records per policy; separate “erase personal data” from “delete history” | 3 |
| R12 | No session revocation or password lifecycle | **Medium** | Medium | Logout only clears cookie; no user admin | Add session version/revocation, password change, admin reset, forced logout | 1 |
| R13 | Treatwell “Connected” status is cosmetic | **Medium** | High | `treatwell.api_url` stored, never used; no sync job | Rename to “Configured”, add real connection test, block enable until verified | 1 |
| R14 | Public package purchase and waitlist are advertised but unreachable | **Medium** | Certain | Missing markup and init call; waitlist text with no form | Either finish the UI or remove the claim until delivered | 4 |
| R15 | No automated tests or CI | **High** | Certain | No test files, no workflow config | Add regression suite and CI before Phase 1 exit | 0/1 |
| R16 | Schema drift between environments | **Medium** | Medium | No migration-version table; defensive column adds | Add `schema_migrations`, ordered migrations, startup check | 1 |
| R17 | SQLite single-writer and in-process scheduler limits | **Medium** | Low now | One file, one process, in-memory scheduler | Document single-instance assumption; add transactional job claiming | 1 |
| R18 | Customer health and personal data are unencrypted at rest | **Medium** | Medium | SQLite file stores allergies, formula notes, DOB, address | Host hardening, disk encryption, least-privilege file access, backup encryption | 3 |
| R19 | Consent evidence is insufficient for a complaint | **High** | Medium | One `consent_at`; no source/wording/version history | Consent ledger per channel with withdrawal events | 3 |
| R20 | Content changes publish instantly with no review | **Medium** | Certain | `PATCH /site` writes live values | Draft/version/approval/publish workflow with audit | 4 |
| R21 | No SEO structured data or crawl files | **Low** | Certain | No JSON-LD, robots, sitemap | Add LocalBusiness/Service schema, canonical, sitemap, robots | 4 |
| R22 | Accessibility is untested | **Medium** | Unknown | No a11y tests or audit | WCAG 2.2 AA pass on public site and admin forms | 4/7 |
| R23 | Audit coverage is incomplete | **Medium** | High | 2 audit rows in 424 appointments; consent changes generic | Event catalogue and coverage tests | 1 |
| R24 | AI analyst could fabricate or leak data | **High** | High if ungoverned | No AI code yet | Read-only allowlisted metrics, no raw PII, citations to queries, “insufficient data” response, audit prompts | 6 |
| R25 | Restore capability is unproven | **Medium** | Medium | Backup script exists; no schedule or drill | Scheduled backups, retention, quarterly restore test | 7 |

---

## 14. Proposed roadmap

Sequencing principle: **fix trust, then add capability.** Do not build loyalty, campaigns or AI on data that double-counts, misfires consent or cannot be reported consistently.

Durations are elapsed working weeks after approval, including tests and documentation. They are estimates, not commitments.

| Phase | Focus | Duration | Depends on | Exit criteria |
|---|---|---|---|---|
| 0 | Correctness and trust | 1–2 weeks | Approval | R1–R3, R6–R10 fixed; regression checklist green; no consent path can bypass `marketing_opt_in`; exports work |
| 1 | Identity, Treatwell and onboarding | 3 weeks | Phase 0; Treatwell decision | Staged imports, review-before-write, working booking import, sync strategy agreed, user admin and password lifecycle, migration table, CI |
| 2 | Loyalty and birthday rewards | 3 weeks | Phase 1 | Ledger, earn/redeem/adjust, reward catalogue, expiry, statements; unique birthday vouchers with one redemption, exclusions, minimum spend, consent |
| 3 | Consent, email/SMS and campaigns | 4 weeks | Phase 2 | Consent ledger per channel; email and SMS adapters; campaign object, audience snapshot, schedule, unsubscribe, delivery stats, attribution |
| 4 | Content workflow and public completeness | 3 weeks | Phase 1 | Draft/preview/approve/publish/schedule/unpublish/expiry for pages, offers and announcements; waitlist and package purchase UI completed or claims removed; SEO and a11y pass |
| 5 | Targets, profitability and analytics | 3 weeks | Phases 2–3 | Staff targets and attainment, treatment margin with a cost model, retention cohorts, reconciled revenue, exportable reports |
| 6 | AI data analyst | 2 weeks | Phase 5 | Read-only governed metrics, allowlisted questions, no raw PII, explicit “insufficient data”, prompt/response audit |
| 7 | Hardening and handover | 2 weeks | All phases | Load/restore drill, security review, documentation complete, runbooks, training, acceptance sign-off |

**Total: approximately 21 weeks.** This differs from the existing 17-week outline because it adds a dedicated correctness phase, test/CI work, consent evidence and a restore/security gate. Those are not optional if loyalty, marketing and AI are to be trustworthy.

### 14.1 Phase 0 work items (recommended first approval)

1. Decide the booking-source strategy (Treatwell vs Salon Suite).
2. Add `treatwell` to the appointment source domain and validate imported statuses.
3. Enforce marketing + channel consent in broadcast and birthday jobs, independent of segment.
4. Remove pre-filled credentials; force a first-run password change; separate demo seed from production.
5. Add status transition rules and idempotent completion side effects.
6. Consolidate revenue into one reporting service and define gross/net/collected.
7. Compute report day boundaries in salon-local time.
8. Subtract staff breaks from availability.
9. Enforce `online_bookable` in listing and booking.
10. Fix route order for CSV exports.
11. Add a small regression suite covering the above, plus CI.

### 14.2 Phase gates

- **Gate A (after Phase 0):** no known critical defect; consent cannot be bypassed; reports reconcile for a fixed test month.
- **Gate B (after Phase 2):** loyalty and vouchers reconcile to appointment history; every redemption has an actor and timestamp.
- **Gate C (after Phase 3):** every marketing send has provable consent and a campaign record; unsubscribe is honoured across channels.
- **Gate D (after Phase 6):** AI answers cite the metric and period; refuses when data is insufficient; no raw customer data leaves the server.

---

## 15. Preservation commitments

Until explicitly approved otherwise, development will:

- keep the existing public site, admin console, navigation, colours, typography, components and responsive behaviour;
- keep Express, SQLite/`node:sqlite` and the no-build frontend;
- keep the existing booking wizard and admin diary workflows;
- reuse existing tables and add new ones alongside; no duplicate customer database;
- avoid new dependencies unless a documented requirement cannot be met with Node built-ins or existing code;
- avoid deleting features to simplify delivery; deprecate only with a migration note and approval;
- keep Treatwell lawful: no scraping, no bypassing access controls, no invented endpoints;
- keep credentials and customer data out of logs, reports and source control;
- run migrations and backups before any schema change, and verify rollback.

---

## 16. Documentation structure

The documentation set is now:

| Document | Purpose |
|---|---|
| `docs/README.md` | Index, reading order and maintenance rules |
| `docs/AUDIT_REPORT.md` | This audit and approval baseline |
| `docs/PROJECT_OVERVIEW.md` | Stack, architecture, roles, operations |
| `docs/FEATURES.md` | Feature register with status and endpoints |
| `docs/DATABASE.md` | Tables, columns, relationships, conventions |
| `docs/WORKFLOW.md` | End-to-end operational and booking workflows |
| `docs/DESIGN_GUIDELINES.md` | Tokens, components, layout and extension rules |
| `docs/FUTURE_ROADMAP.md` | Prioritised future work beyond this audit |
| `docs/CHANGELOG.md` | Change history for documentation and application |
| `docs/00-overview.md` … `08-extras.md` | Original numbered specifications; historical, may be stale |
| `docs/Essential/01…12` | Earlier requirement analysis; historical reference |
| `docs/13_MASTER_PROJECT_CHECKLIST.md` | Master acceptance checklist |
| `docs/QA_TEST_PLAN.md` | Manual QA scenarios |

Rule: implementation is the source of truth. When code and documentation disagree, fix the document and raise a defect; do not silently follow stale specs.

---

## 17. Approval and next steps

**No application code has been changed.** The next action requires explicit approval.

Recommended approval package:

1. **Approve the audit findings** and the preserve-and-extend approach.
2. **Decide the booking-source strategy** (recommendation: Salon Suite becomes source of truth; Treatwell for discovery/history, with lawful CSV import).
3. **Approve Phase 0 only** (1–2 weeks) so correctness is fixed before feature work.
4. **Confirm the role model**: map “administrator” to `owner`, or approve a new system-administrator role with a permission layer.
5. **Confirm Treatwell access**: ask Treatwell in writing about API, webhooks and scheduled exports; do not assume availability.

After approval, the first deliverable will be a Phase 0 work plan with tests, migration steps, rollback notes and a short demo script — still without changing the visual identity.

---

## Appendix A — Reproduced evidence

### A.1 Treatwell booking insert failure

A copy of `data/salon.db` was placed in a temporary folder. A single appointment row was inserted with `source='treatwell'`, using an existing customer and staff member, then rolled back/cleaned up.

Result:

```
INSERT FAILED: CHECK constraint failed: source IN ('online','phone','walkin','instagram','admin')
```

The live schema confirms the constraint:

```
source TEXT NOT NULL DEFAULT 'online'
  CHECK (source IN ('online','phone','walkin','instagram','admin'))
```

The importer writes `source` as `'treatwell'` (`server/treatwell.js`), so every new imported booking is rejected. Existing bookings can only be updated.

### A.2 Dead online-package UI

- `site.js` defines `renderPackages()` and reads `#packages`, `#packageGrid` and `#packageFormCard`.
- `init()` never calls `renderPackages()`.
- `index.html` contains none of those ids.
- `POST /api/public/packages/:planId/purchase` exists and is functional, but no customer can reach it from the site.

### A.3 Consent bypass in broadcast

- `SEGMENTS.marketing` requires `marketing_opt_in = 1 AND whatsapp_opt_in = 1`.
- `SEGMENTS.all`, `vip`, `colour`, `nails`, `lapsed`, `new` and `birthday_month` do not.
- `segmentCustomers()` always appends `whatsapp_opt_in = 1`, never `marketing_opt_in = 1`.
- The Messages UI states: “Only clients with WhatsApp and marketing consent are included.”
- Therefore a broadcast to “All clients” can include customers without marketing consent.

### A.4 Route shadowing — **resolved 2 December 2026**

> Historical finding. The static CSV routes are now registered before the parameterised routes, so
> both exports return `200` with `text/csv`. The registration order below is the original audit
> evidence, not the current file order.

Registered order in `server/routes/admin.js` at audit time:

```
GET /customers/:id          (line 190)
GET /customers/export.csv   (line 293)
GET /appointments/:id       (line 72)
GET /appointments/export.csv (line 1151)
```

Express matches in registration order, so the literal `.csv` paths are handled as IDs.

### A.5 Revenue inconsistency

- Dashboard: completed appointments, sum of `paid_pence`.
- Period report: completed appointments, sum of `paid_pence` for totals; `SUM(ai.price_pence)` for by-service.
- Staff sales report: `SUM(ai.price_pence)` for service revenue, `paid_pence` for packages, and `paid_pence` again in the by-day series.

Three definitions coexist: gross list price, collected amount, and mixed. Discounts, birthday reductions and partial payments therefore produce different totals on different screens.

### A.6 Live run verification (23 November 2026)

The application was started from `salon-suite/` with `npm start` and checked over HTTP.

| Check | Result |
|---|---|
| `GET /health` | `200` — `{"ok":true,"db":"…\\data\\salon.db","whatsapp":"link"}` |
| `GET /` (public site) | `200` |
| `GET /admin` | `200` |
| `GET /api/public/site` | `200` — 19 services, 7 staff, 5 package plans, 3 offers |
| `GET /api/auth/me` without a session | `401` (expected) |
| `POST /api/auth/login` as owner | `200`, session cookie set |
| `GET /api/admin/dashboard` as owner | `200` |
| `GET /api/admin/customers/export.csv` | `404` at audit time — resolved 2 December 2026 |
| `GET /api/admin/appointments/export.csv` | `404` at audit time — resolved 2 December 2026 |
| `GET /api/admin/sales/export.csv` | `200` |

This confirms that the stack runs as documented and that the CSV export defect is observable in the running application, not just in route order.

---

## Appendix B — Key files inspected

| Concern | Files |
|---|---|
| Wiring and static hosting | `server/index.js` |
| Schema, migrations, seed, settings | `server/db.js` |
| Auth, sessions, roles, rate limiting | `server/auth.js`, `server/routes/auth.js` |
| Availability and booking rules | `server/scheduling.js`, `server/bookings.js` |
| Packages, redemption, birthday | `server/packages.js` |
| Treatwell | `server/treatwell.js`, `server/routes/admin.js` |
| WhatsApp and consent segments | `server/whatsapp.js` |
| Public API and payload | `server/routes/public.js` |
| Admin API and gates | `server/routes/admin.js` |
| Public UI | `public/index.html`, `public/js/site.js`, `public/css/site.css` |
| Admin UI | `public/admin.html`, `public/js/admin.js`, `public/css/admin.css` |
| Scripts | `scripts/seed.mjs`, `scripts/reset.mjs`, `scripts/backup.mjs` |
| Config | `package.json`, `package-lock.json`, `.env.example`, `.gitignore` |
| Requirements | `MASTER_PROMPT.md`, `docs/13_MASTER_PROJECT_CHECKLIST.md` |

---

## Appendix C — Open questions for the owner

1. Is Treatwell to remain the booking source, or is Salon Suite to become the source of truth? (Recommendation: Salon Suite.)
2. Does the salon have a written Treatwell partner agreement that includes API, webhook or scheduled export access?
3. What is the loyalty unit: points per pound, points per visit, or both? What expiry and minimum redemption rules apply?
4. Which birthday exclusions and minimum spend should apply, and is the reward a fixed amount or a percentage?
5. Which email and SMS providers are approved, and what sender identities and templates are permitted?
6. Who may approve website content and marketing campaigns? Is a second approver required?
7. What staff targets apply (revenue, services, retail, utilisation) and over what periods?
8. What customer data must be retained for accounting, and for how long, after an erasure request?
9. Is multi-branch planned within 12 months? This changes the database and reporting design now.
10. What is the production hosting model, and who owns TLS, backups and monitoring?

---

## Appendix D - Delivered since this audit

The following capabilities were added after the audit baseline without changing the stack, theme or
existing data model. Each is additive and preserves the original endpoints and fields.

| Area | What changed | Verification |
|---|---|---|
| Admin calendar | Day and Week multi-staff views, mini-calendar, waiting-list banner, 30-second refresh, now-line, pause/off blocks | Browser walkthrough on a scratch database |
| Quick add | `+ Add` menu (Appointment, Block, Multiple blocks, Waiting List) and `Add to Calendar` drawer with repeat support | Browser walkthrough; recurrence pre-validates every occurrence |
| Client import | Treatwell-compatible CSV import with name fallback, consent mapping, duplicate-phone protection and `gender`/`language` columns | Import run against a scratch database |
| Service menu | Category pills, reorderable headers, service cards with nested pricing tiers, 4-tab editor, archive/restore, distribution flags | Browser and API smoke tests |
| Team & rota | Monday–Sunday matrix with opening-hours row, weekly totals, cell popover (Edit day / Add time off / New schedule), recurring patterns, shift provenance and a Team directory with access pills and owner-only access editing | Browser and API walkthrough on a scratch database |
| Client scale-out | Server-side pagination and sorting on `GET /api/admin/customers`, FTS5 trigram search, B-tree name/email/sort indexes, pager and page-size selector in the Clients view | 12,000-row scratch DB and the 11,759-row live DB; browser checks |
| Desk walk-ins | Calendar `+ Add → Walk-in` starts at today's exact arrival minute, ignores the online notice with a 5-minute grace, and validates that exact minute | Browser and API checks |
| CSV exports | Client and appointment export routes registered before `/:id`, so both download correctly | Route inspection and running-app checks |
| Service import | Service CSV/Excel import with templates and update-in-place | `node --check` and import smoke test |

Treatwell API and webhook access remain unverified, so CSV remains the lawful import path. The service
menu intentionally reads and writes the existing `services`, `staff_skills`, `offers` and `categories`
records rather than introducing a parallel catalogue.
