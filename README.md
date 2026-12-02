# Salon Suite

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-green.svg)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5-blue.svg)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/SQLite-3-orange.svg)](https://sqlite.org/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A complete, self-hosted salon management platform combining a public booking website, staff management console, treatment packages, WhatsApp notifications, and business analytics — all in one lightweight Node.js application.

---

## 🎯 Overview

Salon Suite replaces paper diaries, WhatsApp groups, and scattered spreadsheets with a single integrated system:

| Area | What it handles |
|------|-----------------|
| **Public Website** | Services, team, live availability, 5-step booking wizard, offers, self-service cancel |
| **Admin Console** | Dashboard, calendar, clients, packages, services, team, rota, sales, messages, reports, settings |
| **Packages** | In-store sales, online reservations (unpaid), QR verification, staff redemption |
| **WhatsApp** | Confirmations, 24h reminders, cancellations, broadcasts, birthday offers |
| **Treatwell** | CSV customer import, duplicate detection and mapping review; booking import is blocked by the `appointments.source` CHECK |
| **Analytics** | Revenue, utilisation, per-staff performance, CSV exports |

---

## ✨ Features

### 🌐 Public Booking Website
- Service menu with categories, prices, durations and pricing levels
- Team profiles with specialities
- Live availability computed from shifts, services, existing bookings
- 5-step booking wizard (services → stylist → date & time → details → confirmation)
- Search-first service picker with selected-service chips
- Multi-service basket (summed duration + max buffer)
- Self-service lookup & cancel (reference + phone)
- Waitlist join and opening notices are supported by the API; the public site has no waitlist form yet
- Mobile-first, accessible (WCAG AA), no JS framework

### 📅 Admin Dashboard
- **Today view** — timeline per stylist, colour-coded by status
- **KPIs** — revenue, bookings, utilisation, no-show rate, new clients
- **Quick actions** — new booking, block time, mark arrived/complete/no-show
- **Upcoming birthdays** — next 7 days

### 👥 Client Management (CRM)
- Profiles: name, phone (unique), email, DOB, address, tags
- Preferences: preferred stylist, colour formulas, allergies, notes
- Visit history: past/upcoming appointments, total spend, visit count, last visit
- Consent tracking: WhatsApp opt-in, marketing opt-in, consent timestamps
- Segments: VIP, Colour, Nails, New (30d), Lapsed (90d)
- Live search, server-side pagination and sorting built for 10,000+ client books
- CSV/Excel import with header mapping, validation report and duplicate skipping
- Duplicate detection (phone/email normalisation)
- GDPR: CSV export, hard erase endpoint

### 🎁 Treatment Packages
- **Plan-based**: pre-defined (e.g., "Cut ×5 + 1 free")
- **Single-service**: any active service as 5 paid + 1 free
- **Online reservation**: the public site can create an unpaid purchase; staff record payment
- **In-salon sale**: records the seller and optional payment
- No expiry, treatment-locked (cannot swap)
- QR code per customer for verification
- Staff redemption: scan QR → select package → confirm completion
- Audit trail: every purchase, redemption, reversal, correction

### 📱 WhatsApp Notifications
| Mode | How it works |
|------|--------------|
| **Click-to-send (default)** | Staff click "Send" → opens `wa.me` link with pre-filled message |
| **Cloud API** | Automatic send via Meta WhatsApp Business API |

**Templates:** booking_confirmed, reminder_24h, booking_cancelled, booking_rescheduled, thank_you, waitlist_open, offer_broadcast, payment_receipt, birthday_offer, package_purchased, package_free_ready, package_complete

**Compliance:** inbound `STOP` flips opt-in flags; a broadcast queues up to 200 opted-in clients
per send. Quiet-hours settings exist but are not enforced yet.

### 🎂 Birthday Automation
- 15% discount (configurable) valid ±7 days around birthday
- Auto-queued WhatsApp for customers with marketing opt-in
- Runs daily via in-process scheduler

### 🗓️ Rota & Time-Off
- Monday–Sunday rota matrix with staff rows, opening-hours summary and weekly totals
- Weekly shifts per staff member (start/end, break, notes), including recurring schedules
- Copy week, pattern fill from recent history, and per-cell day editing
- Conflict detection: double-booking, leave overlap, outside hours, unrostered bookings
- Team directory with access/capability pills and owner-only role/active editing
- Time-off types: holiday, sick, training, unpaid (pending/approved/declined)

### 📊 Reports & Analytics
- Revenue by day / service / staff
- Utilisation (booked minutes ÷ rostered minutes)
- Commission (completed revenue × commission %)
- Top clients by spend / visits
- CSV exports: appointments, clients, sales

### 🔐 Security & Auth
- **scrypt** (N=16384) password hashing + per-user salt
- **HMAC-SHA256** signed HttpOnly cookies (7-day sliding)
- **Roles:** owner / manager / reception / staff (server-enforced)
- **Rate limits:** login 8/15min, booking 20/hr, reads 240/min
- **CSP, X-Frame-Options, Referrer-Policy, SameSite cookie + Origin check**
- **Audit log** on every mutation

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Browser                                 │
│  Public Site (index.html)    Admin Console (admin.html)      │
└──────────────────────────┬──────────────────────────────────┘
                           │ HTTPS
┌──────────────────────────▼──────────────────────────────────┐
│                    Express 5 Server                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │ /api/public │  │ /api/admin  │  │ Static files        │  │
│  │ (no auth)   │  │ (auth+RBAC) │  │ (public/, admin.html)│  │
│  └──────┬──────┘  └──────┬──────┘  └─────────────────────┘  │
│         │                │                                    │
│         ▼                ▼                                    │
│  ┌─────────────────────────────────────────────────────┐     │
│  │              Business Logic Modules                  │     │
│  │  scheduling.js  │  bookings.js  │  whatsapp.js      │     │
│  │  packages.js    │  treatwell.js   │  auth.js        │     │
│  └────────────────────┬────────────────────────────────┘     │
│                       │                                      │
│                       ▼                                      │
│  ┌─────────────────────────────────────────────────────┐     │
│  │              SQLite (WAL mode, FKs)                  │     │
│  │  data/salon.db  (single file, trivial backup)        │     │
│  └─────────────────────────────────────────────────────┘     │
└─────────────────────────────────────────────────────────────┘
```

**Stack:**
- **Runtime:** Node.js 22.5+ (ES Modules, built-in SQLite)
- **HTTP:** Express 5
- **Database:** `node:sqlite` (DatabaseSync, WAL, FKs, FTS5 trigram search)
- **Frontend:** Vanilla ES Modules, CSS Custom Properties
- **Scheduler:** In-process `setInterval` (60s tick)

---

## 🚀 Quick Start

### Prerequisites
- Node.js 22.5+
- npm 10+

### Install & Run
```bash
git clone https://github.com/OriyaHimanshu1198/salon-suite.git
cd salon-suite
npm install
npm run dev          # http://localhost:4321 (with --watch)
# or
npm start            # production mode
```

### Demo Login
| Email | Role | Password |
|-------|------|----------|
| `owner@lumiere.test` | Owner | `salon123` |
| `manager@lumiere.test` | Manager | `salon123` |
| `reception@lumiere.test` | Reception | `salon123` |
| `anya@lumiere.test` | Stylist | `salon123` |

---

## ⚙️ Configuration

### Environment Variables
Copy `.env.example` to `.env` and edit:

| Variable | Default | Required | Description |
|----------|---------|----------|-------------|
| `PORT` | `4321` | No | HTTP port |
| `SESSION_SECRET` | auto-generated | **Yes (prod)** | 32+ char hex for cookie signing |
| `WHATSAPP_TOKEN` | — | Cloud API only | Meta Cloud API token |
| `WHATSAPP_PHONE_ID` | — | Cloud API only | Meta phone number ID |
| `WHATSAPP_VERIFY_TOKEN` | — | Cloud API only | Webhook verify token |
| `SITE_URL` | `http://localhost:4321` | No | Used in WhatsApp links |
| `SALON_DB` | `data/salon.db` | No | Alternate SQLite path (scratch/test databases) |
| `GOOGLE_PLACES_API_KEY` | — | No | Enables optional Google review sync |
| `WHATSAPP_API_VERSION` | `v21.0` | No | Meta Graph API version |

### Salon Settings (via Admin → Settings)
| Setting | Default | Description |
|---------|---------|-------------|
| `salon.name` | Lumière Hair & Beauty | Brand name |
| `salon.timezone` | Europe/London | Display + rota timezone |
| `booking.slot_step_minutes` | 15 | Slot grid |
| `booking.min_notice_minutes` | 120 | Min booking lead time |
| `booking.horizon_days` | 60 | How far ahead to book |
| `booking.max_services` | 4 | Services per booking |
| `whatsapp.mode` | link | `link` or `api` |
| `packages.default_sessions` | 5 | Paid sessions per package |
| `packages.default_free` | 1 | Complimentary sessions |

---

## 📦 Package Business Rules

1. **In-salon sale or online reservation** — online reservations stay unpaid until staff take payment
2. **5 paid + 1 free** — configurable via settings
3. **Complimentary unlocked after the 5th completion** — not on booking
4. **No expiry** — packages never expire
5. **Treatment-locked** — only the purchased service
6. **QR verification** — customer shows code, staff scans
7. **Staff redemption** — explicit confirmation after treatment
8. **Audit trail** — every action logged
9. **No online approval** — staff sales active immediately

---

## 🔌 API Reference

### Public Endpoints (`/api/public/*`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/site` | Full site data (services, staff, offers, hours) |
| GET | `/services` | Active services list |
| GET | `/staff` | Active staff list |
| GET | `/availability` | Slots for service+staff+date |
| GET | `/availability/month` | Day counts for month view |
| POST | `/bookings` | Create booking (customer + serviceIds + start) |
| GET | `/bookings/:ref` | Lookup by reference + phone |
| POST | `/bookings/:ref/cancel` | Self-service cancel |
| POST | `/waitlist` | Join waitlist |
| GET | `/packages` | Services and plans available as packages |
| GET | `/packages/customer/:id` | Customer's active packages |
| POST | `/packages/:planId/purchase` | Create an unpaid online package reservation |

### Admin Endpoints (`/api/admin/*` — requires auth + RBAC)
| Method | Endpoint | Roles / notes |
|--------|----------|---------------|
| GET | `/dashboard` | all |
| GET/POST | `/appointments` | all / desk |
| PATCH | `/appointments/:id` | desk |
| POST | `/appointments/:id/status` | all (own staff only) |
| GET | `/appointments/export.csv` | manage |
| GET | `/customers` | all — `q`, `segment`, `page`, `limit`, `sort` |
| POST/PATCH/DELETE | `/customers(/:id)` | desk / owner |
| POST | `/customers/import` | desk |
| GET | `/customers/export.csv` | desk |
| GET | `/availability` | all — desk view, ignores the online notice |
| GET/POST | `/services` | all / manage |
| POST | `/services/import` | manage |
| GET/POST | `/categories` | all / manage |
| GET/POST/PATCH/DELETE | `/staff` | all / manage |
| PATCH | `/staff/:id/access` | owner |
| GET/POST/PATCH/DELETE | `/rota` | all / manage |
| POST | `/rota/recurring` | manage |
| GET/POST/PATCH | `/timeoff` | all / manage |
| GET/POST/PATCH/DELETE | `/offers` | all / manage |
| GET/POST/PATCH/DELETE | `/packages` (purchases) | all / desk |
| POST | `/package-purchases` | desk (in-store sale) |
| GET | `/verify/qr/:code` | desk |
| POST | `/verify/qr/:code/redeem` | desk |
| GET/POST | `/treatwell/*` | manage |
| GET/POST | `/broadcast` | manage |
| GET/POST/PATCH/DELETE | `/reviews` | all / manage |
| GET | `/reports` | manage |
| GET | `/sales/export.csv` | manage |
| GET | `/settings` / PATCH | all / owner |
| GET | `/audit` | manage |

---

## 💾 Database

**File:** `data/salon.db` (SQLite 3, WAL mode, FKs)

**Key Tables:**
| Table | Purpose |
|-------|---------|
| `users` | Auth (email, scrypt hash, role, staff_id) |
| `staff` / `staff_skills` | Profiles, commission, colour, service matrix |
| `services` / `service_options` / `categories` | Catalogue, pricing levels, categories |
| `customers` / `customer_search` | CRM (phone unique, consent, loyalty, tags) and FTS5 search index |
| `appointments` / `appointment_items` | Bookings (UTC times, status, source, payments) and 1:N services |
| `shifts` / `time_off` / `opening_hours` | Rota, leave and salon hours |
| `package_plans` / `package_purchases` / `package_redemptions` | Treatment packages |
| `notifications` | WhatsApp outbox (queue, retry, status) |
| `treatwell_imports` / `treatwell_mappings` | CSV import audit |
| `reviews` / `site_content` | Curated reviews and editable website copy |
| `settings` / `audit_log` | Key/value config and mutation history |

---

## 📜 Scripts

```bash
npm start       # Run server
npm run dev     # Run with --watch (auto-reload)
npm run seed    # Seed empty database
npm run reset   # Wipe & reseed demo data
npm run backup  # Timestamped DB copy to backups/
```

---

## 🚀 Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for production guide covering:
- Systemd service
- Nginx reverse proxy + SSL (Let's Encrypt)
- WhatsApp webhook registration
- Automated backups (cron)
- Logs & monitoring
- Docker alternative

---

## 📁 Project Structure

```
salon-suite/
├── .env.example          # Environment template
├── .gitignore
├── LICENSE               # MIT
├── CHANGELOG.md          # Version history
├── CONTRIBUTING.md       # Contribution guide
├── DEPLOYMENT.md         # Production guide
├── SECURITY.md           # Security policy
├── package.json
├── MASTER_PROMPT.md      # Project specification
├── docs/                 # Canonical documentation
│   ├── README.md         # Documentation index
│   ├── PROJECT_OVERVIEW.md
│   ├── FEATURES.md
│   ├── DATABASE.md
│   ├── WORKFLOW.md
│   ├── DESIGN_GUIDELINES.md
│   ├── FUTURE_ROADMAP.md
│   ├── CHANGELOG.md
│   ├── QA_TEST_PLAN.md
│   ├── 00-overview.md … 08-extras.md   # numbered specs
│   └── Essential/        # earlier analysis and design notes
├── public/
│   ├── index.html        # Public site
│   ├── admin.html        # Admin shell
│   ├── css/site.css      # Public styles
│   ├── css/admin.css     # Admin styles
│   └── js/
│       ├── api.js        # Fetch wrapper, formatting
│       ├── site.js       # Public site logic
│       └── admin.js      # Admin console (hash-router)
├── scripts/
│   ├── seed.mjs
│   ├── reset.mjs
│   └── backup.mjs
└── server/
    ├── index.js          # Bootstrap, static, scheduler
    ├── env.js            # .env loader
    ├── db.js             # Schema, migrations, indexes, seed
    ├── auth.js           # Sessions, roles, rate-limit
    ├── util.js           # Timezone, validation, CSV
    ├── scheduling.js     # Availability engine
    ├── bookings.js       # CRUD, status, reports
    ├── packages.js       # Packages, purchases, QR
    ├── whatsapp.js       # Templates, queue, dispatch
    ├── treatwell.js      # CSV import, matching
    ├── client-import.js  # Client CSV/Excel import
    ├── service-import.js # Service CSV/Excel import
    └── routes/
        ├── auth.js       # Login, logout, session
        ├── public.js     # Public API
        └── admin.js      # Admin API
```

---

## 🤝 Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

1. Fork → branch → changes → test (`npm run dev`)
2. `node --check server/index.js` (repeat for each changed `.js` file)
3. Clear commits, open PR

---

## 🔒 Security

See [SECURITY.md](SECURITY.md) for vulnerability reporting and security features.

- scrypt + HMAC cookies
- Rate limiting, CSP, CSRF
- Prepared statements only
- GDPR/PECR compliance

---

## 📄 License

MIT License — see [LICENSE](LICENSE)

---

## 🙏 Acknowledgements

- Built for independent salons needing a self-hosted, privacy-first alternative to SaaS platforms
- Inspired by real salon workflows: paper diaries, WhatsApp chaos, and Treatwell dependency

## 📁 Repository & Git Workflow

The project is a plain Git repository deployed from GitHub. The canonical remote is
`https://github.com/OriyaHimanshu1198/salon-suite.git` and the default branch is `main`.

```bash
git status
git add -A
git commit -m "Describe the change"
git push origin main
```

Recommended workflow:
1. Create a feature branch: `git checkout -b feature/your-feature`.
2. Make the change and run the app (`npm run dev`). Complete the relevant cases in
   `docs/QA_TEST_PLAN.md`.
3. Run `node --check` on each changed server or frontend module.
4. Open a Pull Request. There is **no CI workflow, automated test suite or linter** configured yet;
   manual QA is the current release gate.

There are no tagged releases. Version history lives in `CHANGELOG.md` (summary) and
`docs/CHANGELOG.md` (detailed, dated entries).

---

*Happy coding! 🎉*
