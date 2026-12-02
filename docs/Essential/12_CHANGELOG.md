# 12 Changelog

> **Document status (2 December 2026):** This is a historical design or planning note. Current behaviour is documented in `docs/FEATURES.md`, `docs/DATABASE.md`, `docs/WORKFLOW.md` and `docs/PROJECT_OVERVIEW.md`; where this file disagrees, those documents and the code win.

Record all changes made.

## [1.0.0] - 2026-11-22
### Added
- Initial project audit and documentation framework scaffolded.
- Established essential files for architecture, CRM, security, loyalty, marketing, and roadmap.
- **MASTER_PROMPT.md** — Full project specification and development rules.
- **docs/Essential/01_EXISTING_SYSTEM_AUDIT.md** — Comprehensive audit of current tech stack, architecture, database, features, gaps, risks, and roadmap.
- **docs/Essential/02_DESIGN_GUIDELINES.md** — Design system extracted from CSS (colours, typography, spacing, components, brand mark, rules for new modules).
- **docs/Essential/03_SYSTEM_ARCHITECTURE.md** — Backend/frontend/database structure, data flow, scheduler, security controls, scalability notes.
- **docs/Essential/04_BOOKING_AND_TREATWELL.md** — Current booking engine, Treatwell integration requirements, adapter pattern, schema additions, API endpoints.
- **docs/Essential/05_CUSTOMER_CRM.md** — Current CRM, gaps vs target, schema changes for favourites/loyalty/consent, duplicate management, GDPR compliance.
- **docs/Essential/06_LOYALTY_AND_REWARDS.md** — Visit-based loyalty (5 visits = £10), transaction ledger, birthday vouchers with unique codes, settings, API endpoints.
- **docs/Essential/07_MARKETING_SYSTEM.md** — Campaign manager (email/SMS/WhatsApp), templates, sends tracking, segment builder, consent compliance, provider abstraction.
- **docs/Essential/08_WEBSITE_CONTENT_MANAGEMENT.md** — CMS workflow (draft/preview/publish/schedule/expire), content blocks, announcements, media library, rich text.
- **docs/Essential/09_TEAM_AND_ANALYTICS.md** — Staff targets, retail sales, service costs, analytics modules (treatment, customer, staff, marketing, cohorts), AI analyst design.
- **docs/Essential/10_SECURITY_AND_PERMISSIONS.md** — Permission matrix, PII encryption, retention policies, enhanced audit, compliance checklist.
- **docs/Essential/11_DEVELOPMENT_ROADMAP.md** — 7-phase, 17-week roadmap with tasks, deliverables, workflow rules, risk mitigation, success criteria.
- **docs/Essential/12_CHANGELOG.md** — This file.

### Notes
- All documentation reflects the codebase as of 2026-11-22.
- No application code modified — audit phase only.
- Awaiting approval before Phase 1 implementation.

---

## Template for Future Entries
## [X.Y.Z] - YYYY-MM-DD
### Added
- Feature descriptions

### Changed
- Modifications to existing features

### Fixed
- Bug fixes

### Removed
- Deprecated features

### Database
- Migration descriptions

### Settings
- New/changed setting keys

### Documentation
- Updated docs