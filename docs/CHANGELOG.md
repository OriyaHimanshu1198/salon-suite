# Changelog

All notable changes to Salon Suite are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses semantic versioning as
declared in `package.json`.

**Important:** the repository has no tagged releases or release dates recorded. The `1.0.0` entry
below describes the current code baseline, not a dated launch. Add a dated entry for every future
change.

---

## [Unreleased]

### Added - 2 December 2026

- Clients list now uses server-side pagination: `GET /api/admin/customers` accepts `page`
  (default 1), `limit` (default 50, maximum 200) and `sort` (`name`, `last_name`, `recent`,
  `last_visit`, `spend`, `visits`) and returns a `pagination` object with `page`, `limit`, `total`,
  `totalPages`, `from`, `to`, `hasPrev` and `hasNext`. The Clients view adds a sort selector, a
  page-size selector and first/previous/next/last controls.
- Live client search is indexed with an SQLite FTS5 trigram table (`customer_search`) over first
  name, last name, phone and email, plus B-tree indexes for name, email, created date, last visit,
  spend, visits and marketing consent. Terms of three or more characters use FTS; shorter terms fall
  back to `LIKE`. Insert, update and delete triggers keep the FTS rows current, and the index is
  rebuilt once at startup if its row count differs from `customers`.
- The Sell a package dialog now searches clients by name or phone instead of loading a 200-row
  dropdown, so it works with large client books.
- Benchmarked on a scratch database with 12,000 clients: first and mid pages load in 2–10 ms,
  a 12,000-row last page in about 60 ms, and typical live searches in 3–20 ms (local SQLite).

### Changed - 1 December 2026

- **New booking** service selection is now search-first: type part of a service name or category,
  press Enter or click a result to add it, and remove choices from the selected chips. Availability
  still reloads on every change. The old Ctrl/Cmd-click multi-select list is gone.
- The stylist dropdown now only lists team members qualified for **all** selected services, so an
  unqualified choice can no longer produce a dead-end "No slots that day".
- The Time step shows how many times are available and, when none are, an explicit reason
  (closed, no shift, no qualified stylist, fully booked, too soon or outside the booking window).
- `GET /api/public/availability` returns `reason` and `message` alongside an empty `slots` array.
- Calendar walk-ins: **+ Add → Walk-in** opens the Add to Calendar drawer on today with the next free
  time selected and booking type set to Walk-in. The drawer reads `GET /api/admin/availability`, so
  the desk can use the free hours still left today; online booking still enforces the 2-hour notice.
  Past slots and occupied slots remain blocked, and the booking is saved with source `walkin`.
- Walk-in start times are flexible: choosing **Walk-in** swaps the 15-minute slot list for an
  **Arrival time** field pre-filled with the current salon time (for example `16:01`), so the booking
  starts at the minute the client arrived rather than snapping to a slot. **Use next free slot**
  fills the first free start when the exact time does not fit. Repeat is disabled for walk-ins.
- The Add to Calendar drawer now has a **Booking type** field (Desk booking, Walk-in, Phone) and a
  live availability hint showing how many times remain or why none do.

### Added - 30 November 2026

- Team & Rota workspace rebuilt around a Monday–Sunday matrix: staff rows with avatar, role and
  `n.n hrs/week` totals, plus a **Salon opening hours** summary row read from `opening_hours`.
- Week range stepper (`DD/MM/YYYY - DD/MM/YYYY`) with previous, next and This week; Copy week and Apply
  pattern remain available.
- Clickable day cells open a popover headed with the staff name and `DAY, DD/MM/YYYY` offering **Edit day**,
  **Add time off** and **New schedule**.
- `POST /api/admin/rota/recurring` creates weekly shift patterns for 1–26 weeks; every occurrence is
  validated before writing and clashes are skipped without leaving a partial series.
- `shifts.source` column (`manual`, `recurring`, `copy`, `pattern`) with subtle highlighting for recurring
  series and custom overrides.
- **Team directory** sub-tab listing all staff with access pills (Owner/Manager/Reception/Basic access,
  Can log in, No login, Provides services) and an **Add team member** action; cards open the profile editor.
- Staff editor gains an **Access & permissions** block. Owner-only `PATCH /api/admin/staff/:id/access`
  updates the role/active flag of an existing linked login with self-lockout and last-active-owner guards
  and an audit entry.
- Time-off requests opened from a rota cell pre-fill the staff member and date.

### Changed - 30 November 2026

- Rota cell edits, copy and pattern inserts now record `source`; editing a recurring occurrence marks it
  `manual`.
- `GET /api/admin/rota` also returns `weekEnd` for the range header.

### Added - 28 November 2026

- Service Menu rebuild in the admin console: sub-nav tabs (Services / Pricing Levels / Discounts),
  horizontal category filter pills with counts, active/archived service filter, `Add new...` action,
  and service cards grouped under reorderable category headers.
- Service cards show channel pills (Online, Widget, Internal, Archived), a discount badge, nested
  pricing rows (`Option | Duration | Regular | Sale`) with struck-through regular prices and an
  explicit warning when a price is missing or zero.
- Four-tab service editor: **Services and Pricing** (title, treatment type, discount, select-all and
  per-staff team assignment, multi-tier pricing rows with level name, duration, price, sale price and
  delete, plus cleanup time), **Description**, **Fine print** and **Distribution** (online booking,
  widget, internal only). Footer actions are Cancel, Archive/Restore and Save.
- `service_options` table for per-service pricing tiers. `services` gains `widget_bookable`,
  `internal_only`, `fine_print` and `discount_offer_id`; `categories` gains `sort_order`. All changes
  are additive `ensureColumn` migrations, so existing databases upgrade in place.
- `POST /api/admin/categories/reorder` and ordered category reads; service create/update accepts
  `options`, `staffIds` and distribution flags.
- Public service payloads now exclude `internal_only` services.

### Changed - 28 November 2026

- `services.duration_min` and `services.price_pence` stay in sync with the first pricing tier, so the
  booking engine, imports and public pages continue to use the original fields unchanged.
- Category creation (service form, category modal and CSV import) assigns the next `sort_order`.
- Service removal from the UI now archives (restorable) instead of deleting; the delete endpoint
  remains available for permanent removal.

### Added - 23 November 2026

- `docs/AUDIT_REPORT.md` — audit against the master platform requirements: stack, architecture,
  pages, design, database, booking flow, authentication, integrations, reusable assets, missing
  features, risk register and phased roadmap. Includes reproduced evidence for the Treatwell booking
  import failure, unreachable online-package UI, broadcast consent gap, route shadowing and
  inconsistent revenue definitions.
- `docs/README.md` — documentation index, reading order, concern map, status vocabulary, proposed
  `docs/modules/` structure and maintenance rules.

### Changed — 23 November 2026

- Documentation only. No source code, stylesheet, template, database schema, seed data or runtime
  configuration was modified. The Treatwell defect was reproduced against a temporary copy of the
  database; the live database was not written to.

### Notes — 23 November 2026

- The audit is the approval baseline. Application development should not begin until the findings
  and the recommended correctness phase are approved.

### Added — 22 November 2026

- `docs/PROJECT_OVERVIEW.md` — stack, repository map, request flow, roles, configuration, security
  posture, scope and verified implementation gaps.
- `docs/DESIGN_GUIDELINES.md` — colour tokens, typography, layout, components, responsive rules,
  accessibility and a consistency checklist.
- `docs/WORKFLOW.md` — public booking, availability algorithm, appointment lifecycle, packages,
  birthdays, reviews, website content, clients, rota, messaging, reporting and settings.
- `docs/DATABASE.md` — every table and column, relationships and deletion rules, settings defaults,
  seed data, conventions, reporting caveats and migration guidance.
- `docs/FEATURES.md` — feature register with implementation status and the full endpoint appendix.
- `docs/FUTURE_ROADMAP.md` — prioritised correctness fixes, operational work and growth proposals.
- `docs/CHANGELOG.md` — this file.

### Changed

- Documentation only. No source code, stylesheet, template, database schema, seed data or runtime
  configuration was modified.

### Fixed

- Nothing in this change. The documentation records existing issues rather than resolving them; see
  `FUTURE_ROADMAP.md` P0.

### Notes

- The seven new files sit alongside the earlier numbered specifications (`00-overview.md` through
  `08-extras.md`). Where the two sets disagree, the current code and the new documents take
  precedence.
- Verified implementation gaps are listed in `PROJECT_OVERVIEW.md` §12 and tracked in
  `FUTURE_ROADMAP.md`.

---

## [1.0.0] — Current build baseline

No release date is recorded in the repository. `package.json` declares `"version": "1.0.0"`.

### Public website

- Single-page salon site served at `/` with editable hero, about, contact and footer content.
- Notice bar with gold and plum tones and per-message dismissal.
- Service menu grouped by category with prices and durations.
- Team profiles with accent colours, titles and bios.
- Opening hours with closed-day rendering.
- Time-limited offers with promo codes and linked services.
- Curated reviews with aggregate rating and optional Google Places sync.
- Treatment package showcase and inline online reservation.
- Birthday promotion band and automatic birthday discount at booking.
- Social links for Instagram, Facebook, TikTok, Google, YouTube and WhatsApp.
- Five-step booking wizard with multi-service basket and live availability.
- Booking lookup and self-service cancellation with a notice window.

### Booking and diary

- Shared availability engine for public and console bookings.
- Qualified-staff matching through `staff_skills`.
- Shift and approved-time-off awareness.
- Notice period, booking horizon, slot stepping and conflict re-check.
- Alternative slot suggestions on conflict.
- Booking references in the `LS-XXXX` format.
- Appointment statuses: pending, confirmed, arrived, completed, no-show, cancelled.
- Reschedule, notes, internal notes, payment recording and package redemption.
- Dashboard KPIs, day list, team sales and upcoming birthdays.
- Calendar view with one column per active staff member.

### Clients and team

- Client book with search, segments, tags, preferences, allergies, formula notes and consent flags.
- Appointment history, notification history, next appointment and package summary.
- Owner-only GDPR erasure.
- Staff records with skills, commission, employment type, colour and optional login link.
- Weekly rota with shift creation, copy week, pattern fill, time-off requests and approvals.
- Rota conflict warnings for overlaps, leave, outside-hours and unrostered bookings.

### Packages

- Package plans with paid sessions, free sessions, covered services, price and validity.
- Online reservation and in-salon sale.
- Payment recording capped at the plan price.
- Session redemption with optional appointment discounting.
- Free-session and completion messaging.
- Lazy expiry and owner/manager cancellation.
- Staff sales attribution where a linked staff member exists.

### Messaging

- WhatsApp outbox with twelve seeded templates.
- Click-to-send `wa.me` mode and optional Meta Cloud API mode.
- Automatic confirmation, reminder, cancellation, reschedule, thank-you, package and birthday
  messages.
- Internal alerts surfaced on the dashboard.
- Segment broadcasts with a 200-customer cap.
- Retry backoff and manual mark-sent.
- Inbound webhook for STOP/START style opt-outs and opt-ins.

### Reporting and operations

- Staff sales report with service and package revenue, commission and breakdowns.
- Sales CSV export.
- Period report with daily revenue, staff performance, top services, top clients and utilisation.
- Audit log for mutations, logins and key actions.
- Settings read for all roles (session secret removed) and owner-only writes.
- Health check, seed, reset and backup scripts.
- Birthday job and WhatsApp dispatch loop every 60 seconds.

### Known issues in this baseline

- Client and appointment CSV routes are shadowed by parameterised routes and return 404. (Fixed
  2 December 2026: static export routes now register first.)
- `services.online_bookable` is stored but not enforced.
- Shift breaks do not reduce availability; `rota.block_break` is unused.
- WhatsApp quiet hours are stored but unused.
- Loyalty points accrue but cannot be redeemed.
- Online package sales are excluded from staff sales rows.
- Some reporting uses UTC rather than salon-local day boundaries.
- Staff service revenue and daily service revenue use different bases.
- No user administration, password reset or MFA.
- No automated tests, linter or CI configuration.
- No scheduled backup.

---

## Versioning policy

| Change type | Version bump |
|---|---|
| Breaking API, schema or data-format change | Major |
| New feature, endpoint, table or user-visible behaviour | Minor |
| Bug fix, copy change, styling correction, documentation | Patch |

Until a release process exists, use `[Unreleased]` for work in progress and add a dated section when
the build is deployed.

---

## How to update this file

Add a short entry under `[Unreleased]` in the same change as the code:

```markdown
### Added
- Public waitlist form on the booking step.

### Changed
- Availability now subtracts shift breaks.

### Fixed
- Client and appointment CSV exports return files instead of 404.
```

Rules:

- Write for a reader who needs to know what changed and whether it affects them.
- Reference the affected document when behaviour, schema or design changes.
- Do not list internal refactors unless they change behaviour or operations.
- Move items out of `FUTURE_ROADMAP.md` when they ship.
- Never rewrite past entries; add a correction note instead.
