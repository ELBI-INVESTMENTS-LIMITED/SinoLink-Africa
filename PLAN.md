# SinoLinkAfrica Build Plan

Derived from SLA-SRS-001 and SLA-SDD-001 (v1.0, 7 Oct 2026). Scope is Phase 1 (MVP): Android Buyer and Partner apps, NestJS API, React admin. 92 Must, 35 Should and 8 Could requirements.

## Where we are

| Area | Done | Gap against the docs |
|---|---|---|
| AUTH | Register, OTP verify, login with lockout, rotating refresh with reuse detection, sessions | Password reset (FR-AUTH-04), admin TOTP MFA (-07), super-admin seed and create-admin (-08), account status enforcement on every call (-09), RBAC policy module and role-by-endpoint test matrix (-05) |
| Data model | `User`, `OtpCode`, `Session` only | Everything else in SDD section 5 (about 40 tables) |
| Platform core | Prisma, Redis, config, Swagger, health | Outbox and domain events, BullMQ workers, adapter registry and stubs, audit module, idempotency keys, error envelope, cursor pagination, config store |
| Admin | Login and shell | All pages |
| Mobile | Login and role shell | One flavour only (SDD wants Buyer and Partner flavours); no drift, FCM or router yet |
| Repo and DevOps | Local docker-compose | CI, branch rules, OpenAPI export into `contracts/`, Terraform |

## Decisions to make before coding

Working assumptions are in SRS Appendix D. I will proceed on these unless you say otherwise.

1. OI-01: Android only. OI-02: Partner is a second flavour, with email and WebSocket fallback instead of FCM.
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
- Mobile: onboarding, profile, KYC upload (both flavours).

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
