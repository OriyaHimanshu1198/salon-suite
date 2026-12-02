# Salon Suite Documentation

This folder is the documentation set for the Salon Suite platform. It describes the **existing implementation as it actually behaves**, records the audit against the master platform requirements, and sets out the proposed build sequence.

Implementation is the source of truth. When a document and the code disagree, the code wins: fix the document and raise a defect.

**Current baseline:** 2 December 2026. The live database holds 11,759 client records; the Clients view uses server-side pagination and FTS5 search designed for 10,000+ records.

---

## 1. Start here

| Order | Document | What it answers |
|---|---|---|
| 1 | [AUDIT_REPORT.md](AUDIT_REPORT.md) | Where the system stood against the master requirements, plus the dated post-audit addendum |
| 2 | [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) | Stack, architecture, request flow, roles, operations and known gaps |
| 3 | [FEATURES.md](FEATURES.md) | Every feature with status, behaviour and endpoint references |
| 4 | [DATABASE.md](DATABASE.md) | Tables, columns, relationships, conventions and data rules |
| 5 | [WORKFLOW.md](WORKFLOW.md) | End-to-end booking, client, package, rota, messaging and reporting workflows |
| 6 | [DESIGN_GUIDELINES.md](DESIGN_GUIDELINES.md) | Visual identity, tokens, components and rules for new modules |
| 7 | [FUTURE_ROADMAP.md](FUTURE_ROADMAP.md) | Prioritised future work, including P0 correctness items |
| 8 | [CHANGELOG.md](CHANGELOG.md) | Documentation and application change history |

The audit report records the original approval baseline. Its §18 addendum tracks items resolved since approval; read the addendum before acting on an audit finding.

---

## 2. Document map by concern

| Concern | Primary document | Also see |
|---|---|---|
| Technology stack and runtime | `PROJECT_OVERVIEW.md` §2, §9 | `AUDIT_REPORT.md` §3 |
| Architecture and module boundaries | `PROJECT_OVERVIEW.md` §3–§6 | `AUDIT_REPORT.md` §4 |
| Public site pages | `FEATURES.md` §1 | `DESIGN_GUIDELINES.md` |
| Admin console modules | `FEATURES.md` §3–§13 | `PROJECT_OVERVIEW.md` §5.2 |
| Visual design and components | `DESIGN_GUIDELINES.md` | `AUDIT_REPORT.md` §6 |
| Database and data rules | `DATABASE.md` | `AUDIT_REPORT.md` §7 |
| Booking and availability | `WORKFLOW.md` §2–§4 | `AUDIT_REPORT.md` §8 |
| Treatwell and imports | `FEATURES.md` §6, §13 | `PROJECT_OVERVIEW.md` §12 |
| Authentication, roles and audit | `PROJECT_OVERVIEW.md` §8, §10 | `AUDIT_REPORT.md` §9 |
| Integrations | `FEATURES.md` §12–§13 | `AUDIT_REPORT.md` §10 |
| Missing features and gaps | `FEATURES.md` §15 | `AUDIT_REPORT.md` §12 |
| Risks | `AUDIT_REPORT.md` §13 | `FUTURE_ROADMAP.md` §2 |
| Delivery sequence | `AUDIT_REPORT.md` §14 | `FUTURE_ROADMAP.md` §7 |
| Acceptance criteria | `13_MASTER_PROJECT_CHECKLIST.md` | `QA_TEST_PLAN.md` |

---

## 3. Status vocabulary

Used consistently across `FEATURES.md` and the audit:

| Label | Meaning |
|---|---|
| **Implemented** | Works end to end in the UI and API, with persistence |
| **Partial** | Some of the requirement works; named gaps remain |
| **API-only** | Backend exists but there is no usable UI, or the UI path is unreachable |
| **Not built** | No code or data model for the requirement |
| **Defect** | Implemented in intent but demonstrably incorrect or unreachable |

Do not describe a feature as complete because an endpoint exists. State whether a user can reach and complete the task.

---

## 4. Historical and supporting material

These remain in the repository for context. They may be stale relative to the code; the audit and the seven baseline documents take precedence.

| Path | Nature |
|---|---|
| `docs/00-overview.md` … `docs/08-extras.md` | Original numbered specifications |
| `docs/Essential/01_EXISTING_SYSTEM_AUDIT.md` … `12_CHANGELOG.md` | Earlier requirement analysis and design notes |
| `docs/13_MASTER_PROJECT_CHECKLIST.md` | Master acceptance checklist organised by module |
| `docs/QA_TEST_PLAN.md` | Manual QA scenarios and regression checklist |

---

## 5. Proposed structure for future module documents

As modules are delivered, add one document per module under `docs/modules/` and link it here. Suggested set:

```
docs/
  README.md                     ← this index
  AUDIT_REPORT.md
  PROJECT_OVERVIEW.md
  FEATURES.md
  DATABASE.md
  WORKFLOW.md
  DESIGN_GUIDELINES.md
  FUTURE_ROADMAP.md
  CHANGELOG.md
  modules/
    01-treatwell-and-imports.md
    02-customer-identity-and-consent.md
    03-loyalty-and-rewards.md
    04-birthday-vouchers.md
    05-email-sms-campaigns.md
    06-website-content-workflow.md
    07-staff-targets-and-analytics.md
    08-ai-data-analyst.md
    09-security-and-permissions.md
    10-testing-and-release.md
```

Rules for module documents:

- State the problem, the agreed scope and the explicit non-goals.
- List the tables, endpoints, services, roles and audit events touched.
- Record the consent, privacy and Treatwell implications.
- Include acceptance tests and a rollback plan.
- Update `FEATURES.md`, `DATABASE.md` and `CHANGELOG.md` in the same change.

---

## 6. Maintenance rules

1. **Document the implementation, not the intention.** Verify in code and in the running app.
2. **One change, one changelog entry** in `docs/CHANGELOG.md` and the root `CHANGELOG.md` where appropriate.
3. **Update three documents together** for any schema change: `DATABASE.md`, `FEATURES.md`, `WORKFLOW.md`.
4. **Never record credentials, secrets or real customer data** in documentation, screenshots or examples.
5. **Label estimates and assumptions.** Use “assumption”, “open question” or “unverified” rather than implying certainty.
6. **Keep the audit baseline immutable.** Add a new dated addendum rather than rewriting conclusions after approval.
7. **No invented integrations.** If access is unconfirmed, say so and document the manual fallback.

---

## 7. Current state at a glance

- Stack: Node.js 22.5+, Express 5, SQLite via `node:sqlite`, vanilla ES modules, no build step.
- Public site: `http://localhost:4321`
- Admin console: `http://localhost:4321/admin`
- Health check: `http://localhost:4321/health`
- Core strengths: 5-step booking wizard, diary with desk walk-ins, CRM with paginated FTS5 search, rota matrix with recurring schedules, packages with QR redemption, WhatsApp messaging, audit table, role gates.
- Main gaps: Treatwell API/sync (CSV only, and booking import currently fails the `source` CHECK), loyalty redemption, birthday vouchers, email/SMS campaigns, consent evidence, content workflow, staff targets, AI analyst, customer accounts, automated tests.
- Operational baseline: single-process SQLite deployment; `GET /api/admin/customers` paginates and searches server-side; the live book is validated at 11,759 clients.
- Open integration decision: Treatwell remains CSV-only until authorised API/webhook/export access is confirmed in writing.
- Documented but unresolved defects: staff breaks do not reduce availability, `services.online_bookable` is not enforced, WhatsApp quiet hours are unused, and Treatwell booking import violates the `appointments.source` CHECK.
