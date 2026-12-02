# Roadmap

## Phase 1 — Foundation (this build)

- [x] Schema, migrations, seed data
- [x] Auth, roles, sessions, rate limits
- [x] Availability engine + conflict detection
- [x] Public site: services, staff, offers, booking wizard, lookup, cancel; waitlist API (no public form)
- [x] Admin: dashboard, calendar, clients, services, staff, rota matrix, team directory, time off, offers, site content, messages, reports, settings
- [x] Client book scale-out: server-side pagination, sorting and FTS5 trigram search validated on 12,000 rows
- [x] Desk walk-ins at the exact arrival minute, with the online notice ignored only for the desk
- [x] WhatsApp outbox with templates, retries, `wa.me` and Cloud API adapter
- [x] Audit log, CSV export, backup script

## Phase 2 — Daily-driver polish (next 2 weeks)

- [ ] Drag-and-drop rota
- [ ] Two-way WhatsApp inbox (read replies, reply from the app)
- [ ] Card deposits via Stripe Checkout
- [ ] Email channel alongside WhatsApp (nodemailer adapter)
- [ ] PWA install for staff tablets
- [ ] Calendar sync (ICS feed + Google Calendar push)
- [ ] Recurring appointments (every N weeks)

## Phase 3 — Growth (month 2)

- [ ] Multi-branch with per-branch rota and pricing
- [ ] Online gift vouchers
- [ ] Package deals ("6 cuts for the price of 5")
- [ ] Automated win-back campaign for lapsed clients
- [ ] Review capture + Google review deep link
- [ ] Inventory: colour stock deducted per service formula
- [ ] Payroll export from commission report

## Phase 4 — Scale (quarter 2)

- [ ] Postgres migration path (same schema, `pg` adapter)
- [ ] Queue worker split (BullMQ/Redis) for messaging
- [ ] Public API keys for partner integrations
- [ ] Multi-language site content
- [ ] Mobile apps (React Native) over the same API

## Definition of done (per feature)

1. Documented in `01-features.md` with an ID.
2. API contract in `04-api.md`.
3. Server-side validation with a friendly message.
4. Permission check.
5. Audit row on mutation.
6. Works at 375 px width and by keyboard.
7. Seed data still loads (`npm run reset`).

## Known limits of v1

- Single process, single SQLite file — fine for roughly 20 staff and a few thousand bookings a month; the client list itself is validated at 12,000 records.
- WhatsApp Cloud API needs approved templates for proactive messages.
- No payment processing; deposits are recorded, not charged.
- No email sending out of the box.
- Staff breaks do not currently reduce availability; `services.online_bookable` is not enforced.
- Treatwell booking import still violates the `appointments.source` CHECK (which allows `online`, `phone`, `walkin`, `instagram`, `admin`). Customer CSV import works; booking import is blocked until the schema or importer is corrected.
