# SinoLinkAfrica Build Plan

Derived from SLA-SRS-001 and SLA-SDD-001 (v1.0, 7 Oct 2026). Scope is Phase 1 (MVP): one Android app for all roles, NestJS API, React admin. 92 Must, 35 Should and 8 Could requirements.

## Where we are

Updated 2026-10-25. Phases 0 to 5 are built. Phase 6 (hardening and release) is under way. See
`docs/traceability.md` for what is verified and `docs/runbooks/` for how it is run.

| Phase | State |
|---|---|
| 0 Repo and CI | Done. CI runs lint, typecheck, unit tests, an **end-to-end suite against a real database** (250+ checks), image builds with vulnerability scans, secret scan, SAST |
| 1 Platform core | Done: error envelope, idempotency, pagination, outbox, audit (tamper-evident chain), config store, adapters, account security |
| 2 Identity, profiles, KYC | Done, backend, admin and mobile |
| 3 Requests, quotations, messaging | Done, backend, admin fee rules and mobile |
| 4 Orders, payments, escrow, disputes | Done against a **stub** payment gateway. Missing: real gateway, logistics partner quotes, admin Orders page, KYC expiry job |
| 5 Notifications, reviews, reports | Done, with exports and ledger reconciliation. Missing: background push (decided against Firebase; in-app list and email only), the AI assistant |
| 6 Hardening and release | Done and verified: Docker images (run and tested), load tests and the audit bottleneck fix, backup and restore drill, runbooks, access-control and account-security tests, first ZAP scan, Terraform (validates; not applied), Android project with Buyer/Partner flavours (debug and release APKs built and inspected). **Open:** apply Terraform to staging, penetration test and ZAP scans on staging, first signed bundle (needs an upload key) and on-device checks, consent screens in the app, real malware scanner, replication/WAF in the infrastructure |

### Decisions that still need the client

- Payment gateway provider (OI-03) and the real release-scheme definitions (RS-1 / RS-2 were assumed).
- Cloud region and provider (written for AWS `af-south-1`), retention periods, recovery objectives.
- Push provider, SMS provider, malware scanner.
- Whether the mobile apps must meet MASVS Level 2 (certificate pinning, root detection).

## Decisions to make before coding

Working assumptions are in SRS Appendix D. I will proceed on these unless you say otherwise.

1. OI-01: Android only. OI-02: one app for all roles, with email and in-app notifications instead of push (no Firebase).
2. OI-03 and OI-04: payments are built against a stub gateway, with an internal double-entry ledger. Both release schemes (RS-1, RS-2) get built.
3. OI-05: KYC is manual admin review behind an adapter.
4. OI-09: the catalogue (CAT, 5 Should items) is built last, only if capacity allows.
5. OI-16: one primary role per account, with a `user_role` table so it can grow later.
6. The SDD says trunk-based development with repos `slf-backend`, `slf-mobile` and `slf-admin`. We currently have a monorepo. I recommend keeping the monorepo for now and splitting at handover (SDA 13.1 needs Client-owned repos).

## Phases

Each phase ends in something demonstrable and green in CI.

### Phase 0: Repo setup (this week)
- Initial commit on `main`, then `dev` and short-lived `feature/*` branches with PRs.
- GitHub Actions: lint, typecheck, jest, `flutter analyze` and `flutter test`, admin build, `npm audit`, secret scan, Semgrep.
- Module-boundary lint rule (ADR-001). Conventional commits.
- Seed script for the first Super Administrator.
- Export OpenAPI to `contracts/` and generate typed clients for admin (TS) and mobile (Dart).

### Phase 1: Platform core (M3 foundations)
- Shared kernel: error envelope, `Idempotency-Key` interceptor, cursor pagination, `X-App-Version`, config and feature-flag store with Redis cache.
- Outbox table and relay worker (BullMQ), domain-event bus, audit module (append-only, hash chain, search endpoint).
- Adapter interfaces with stubs: Storage (MinIO), Sms, Email, Push, PaymentGateway, Kyc, Fx, Scanner.
- Pure libraries with at least 80% coverage: quotation calculator, order, KYC and dispute state machines.
- Close the AUTH gaps: reset, TOTP, status enforcement, RBAC guards and the role-by-endpoint matrix, consent records.

### Phase 2: Identity, profiles and KYC (FR-PRF, FR-KYC)
- Profiles, addresses, availability, public provider projection, image upload via presigned URLs, scan, re-encode.
- KYC checklist, case and documents, compliance queue and decision API, approval gate guard (BRL-02), document-view audit.
- Admin: user list and suspend, KYC queue and viewer, master data CRUD (categories, countries, currencies, FX rates, checklists).
- Mobile: onboarding, profile, KYC upload (one app).

### Phase 3: Request, quotation and message (FR-REQ, FR-QUO, FR-MSG)
- Requests: drafts, up to 5 images and 3 links, routing worker, provider inbox, expiry job.
- Quotations: versioned and immutable on acceptance, server-side totals, fee rules, FX snapshot, comparison, accept creating an order in one transaction.
- Messaging: threads, REST plus WebSocket with Redis adapter, read state, attachments.
- Admin: fee-rule configuration. Mobile: request wizard, quotation builder and compare, chat.

### Phase 4: Orders, payments and escrow (FR-ORD, FR-PAY, FR-LOG, FR-DSP)
- Order state machine, status history, evidence rules, auto-complete, cancellation rules, PDF receipts.
- Payments: initiate, signed idempotent webhooks, ledger postings, release (with dual control), refund, payout records, reconciliation jobs. Tests for duplicate or out-of-order webhooks.
- Shipments and manual tracking events, delivery code, logistics partner quotes.
- Disputes: open, escrow freeze flag in every release path, admin workspace and decision.
- BRL-14: reveal the delivery address only after payment.

### Phase 5: Notifications, reviews, reporting and admin completion
- Notification module: templates in EN and ZH, preferences, push, email, SMS, retries, in-app centre.
- Reviews and reputation score. Reports with CSV, XLSX and PDF export. Admin dashboard KPIs, alerts, audit viewer, roles.
- Purchase history and earnings views. Optional: the catalogue and the AI assistant framework, behind feature flags.

### Phase 6: Hardening and release (M5 and M6)
- k6 load tests against NFR-PERF, ZAP DAST, MASVS L1 checklist, backup and restore drill, penetration test.
- Terraform, staging and production, signed AAB and APK, runbooks, handover docs, traceability matrix updated.

## Cross-cutting rules (from the SDD)
- The server is the authority for money, state and permissions. Money is stored as integer minor units plus a currency code.
- Append-only tables (ledger, status events, audit, messages, dispute and shipment events) have UPDATE and DELETE revoked from the app role.
- Every retryable POST takes an idempotency key. Every external service goes through an adapter.
- Definition of done: tests pass, code reviewed (two reviewers for money, security and migrations), OpenAPI updated, RTM updated.

## Immediate next steps
1. Initial commit and branch strategy (you asked for a branch earlier).
2. Phase 0 CI and the Super Admin seed.
3. Phase 1 platform core, starting with the outbox, audit and error envelope, since every later module depends on them.
