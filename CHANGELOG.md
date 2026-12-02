# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-02

### Added
- Server-side pagination and sorting on `GET /api/admin/customers` (`page`, `limit`, `sort`)
- FTS5 trigram client search plus B-tree name, email and sort indexes for 10,000+ records
- Clients view pager, page-size selector, sort selector and reset-to-page-one behaviour
- Calendar walk-in flow that starts at the exact arrival minute and ignores the online notice at the desk
- Rota matrix, recurring weekly schedules, copy week, pattern fill and shift provenance
- Team directory with access/capability pills and owner-only role/active editing
- Search-first service picker and selected-service chips in the public booking wizard
- Service CSV/Excel import with templates and update-in-place
- Sell-a-package client search by name or phone

### Changed
- Public booking wizard documented as five steps (services, stylist, date & time, details, confirmation)
- Client list no longer loads the full book; the UI requests pages and resets to page 1 on filter changes

### Fixed
- Client and appointment CSV exports now register before their `/:id` routes and download correctly
- Walk-in bookings validate the exact requested minute rather than snapping to the slot grid

### Known issues
- Treatwell booking import still inserts `source='treatwell'`, which the `appointments.source` CHECK rejects
- Staff breaks do not reduce availability, and `services.online_bookable` is not enforced
- WhatsApp quiet hours are stored but unused

---

## [1.0.0] - 2026-11-22

### Added
- Initial release of Salon Suite
- Public booking website with the booking wizard (currently five steps)
- Admin management console (dashboard, calendar, clients, packages, sales, rota, messages, reports, settings)
- In-store package sales (plan-based and single-service)
- QR code verification and staff redemption
- Treatwell Connect CSV import (customers + bookings)
- WhatsApp notifications (click-to-send + Cloud API modes)
- Birthday automation
- Staff rota with conflict detection
- Time-off management
- Sales reports with CSV export
- Audit logging on all mutations
- Role-based access control (owner, manager, reception, staff)
- Scrypt password hashing + HMAC cookie sessions
- English-only UI copy (no translation layer)

### Changed
- N/A (initial release)

### Deprecated
- N/A

### Removed
- N/A

### Fixed
- N/A

### Security
- CSP headers, rate limiting, SameSite cookie + same-origin check
- Prepared statements only (no SQL injection)
- XSS prevention via textContent/escapeHtml

---

## [Unreleased]

### Planned
- Email/SMS marketing campaigns
- Website CMS (content blocks, announcements, media library)
- Advanced analytics (treatment profitability, cohort retention)
- Staff targets & performance tracking
- AI Data Analyst (natural language business queries)
- Stripe integration for online payments