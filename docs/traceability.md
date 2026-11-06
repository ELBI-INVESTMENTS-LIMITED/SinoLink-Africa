# Requirements traceability

Maps requirements to the code that implements them and the tests that check them. This is the Phase 6 draft of the
traceability matrix (RTM).

**Read this first.** The requirements document (SLA-SRS-001) and design document (SLA-SDD-001) are not in this
repository. Part 1 therefore lists only the requirement IDs that the code itself cites (each was verified by search,
not recalled). Part 2 covers the features that were built from `PLAN.md` without citing individual IDs. **Before
handover, someone with the SRS must map Part 2 onto real requirement IDs and add any requirement not mentioned
anywhere.** Part 3 lists what is known to be missing.

Test names: `unit` = Jest in `backend/src/**/*.spec.ts`, `e2e` = `backend/test/e2e/` (real API, Postgres and Redis),
`mobile` = `mobile/test/`.

## Part 1. Requirement IDs cited in the code

| ID | What it asks for | Implemented in | Verified by |
|---|---|---|---|
| FR-AUTH-03 | Rotating refresh tokens with reuse detection | `backend/src/auth/auth.service.ts` | e2e `00-auth` (rotation, replay refused, session ended) |
| FR-AUTH-04 | Password reset that does not reveal which accounts exist | `auth.service.ts` (`forgotPassword`, `resetPassword`) | e2e `00-auth` (identical answers for known and unknown, old sessions signed out, code single-use) |
| FR-AUTH-05 | Deny by default, role per endpoint | `auth/jwt.guard.ts`, `@Roles` on every controller | unit `auth/rbac-matrix.spec.ts` (every endpoint's roles); e2e 401/403 checks throughout |
| FR-AUTH-07 | Mandatory authenticator-app MFA for administrators | `auth/totp.ts`, `auth.service.ts`, `admin/src/lib/auth.tsx` | unit `auth/totp.spec.ts`; e2e admin sign-in with enrolment in `02`, `04` |
| FR-AUTH-08 | Administrators created only by a Super Administrator; none through public sign-up | `admin/admin.service.ts`, `seed-admin.ts`, `auth/dto/auth.dto.ts` | e2e `00-auth` (admin role refused at sign-up); unit `admin/admin.service.spec.ts` |
| FR-ADM-01 | Dashboard KPIs | `admin/admin.service.ts` (`metrics`), `admin/src/pages/Dashboard.tsx` | unit `admin.service.spec.ts` (partial) |
| FR-ADM-02 | Suspend / restore / deactivate with a reason; suspension ends sessions | `admin/admin.service.ts` | unit `admin.service.spec.ts` |
| FR-ADM-05 | Platform settings | `admin/src/pages/Config.tsx`, `admin.service.ts` | unit `config/config-store.spec.ts` |
| FR-ADM-06 | Master data (categories, countries, currencies, FX, checklists) | `admin/master-data.service.ts` | e2e uses it implicitly; no dedicated test |
| FR-ADM-07 | Role matrix for administrators | `admin/admin.controller.ts` | unit `auth/rbac-matrix.spec.ts` |
| FR-ADM-08 | Operational alerts | `admin/src/components/Topbar.tsx` | none (alerts come from dashboard metrics only) |
| FR-EXT-02 | External services behind adapters | `notifications/adapters.ts`, `payments/gateway.ts`, `storage/storage.module.ts` | unit `notifications/notifications.spec.ts`, `payments/*.spec.ts`, `storage/storage.credentials.spec.ts` |
| FR-EXT-03 | Feature flags and runtime configuration | `config/config-store.module.ts` | unit `config/config-store.spec.ts` |
| FR-KYC-01 | Checklist is data, per role and country | `kyc/kyc.service.ts` | unit `kyc/kyc.service.spec.ts` |
| FR-KYC-02 | Document upload: type, size, scan | `kyc/kyc.service.ts`, `storage/storage.module.ts` | unit `kyc.service.spec.ts` |
| FR-KYC-03 | Case state machine | `kyc/kyc-state.ts` | unit `kyc/kyc-state.spec.ts` |
| FR-KYC-04 | Reviewer decision with mandatory reason | `admin/kyc-admin.service.ts` | unit `admin.service.spec.ts` |
| FR-KYC-05 | Providers act only once approved | `kyc/kyc-approved.guard.ts` | e2e `01` (unverified supplier hidden, quotation needs approval) |
| FR-KYC-07 | Every document view is audited | `admin/kyc-admin.service.ts` | unit `admin.service.spec.ts` |
| FR-KYC-08 | Approval lapses on document expiry | `kyc/kyc-state.ts` (state rule only) | unit `kyc-state.spec.ts`; the expiry job itself is **not built** |
| FR-KYC-09 | Lighter verification for buyers | referenced only | **not built** |
| BRL-02 | No provider activity before approval | `kyc/kyc-approved.guard.ts`, `requests/routing.service.ts` | e2e `01`; unit `requests.service.spec.ts` (routing) |
| BRL-04 | The server decides permissions, the client only chooses screens | `mobile/lib/core/auth/role.dart`, server guards | unit `rbac-matrix.spec.ts`; mobile `role_test.dart` |
| BRL-10 | Money moves only as balanced double-entry postings | `payments/ledger.ts`, `payments/escrow.service.ts`, database trigger `ledger_balanced` | unit `ledger.spec.ts`, `escrow.service.spec.ts`; e2e ledger sums; backup drill checks the trigger survives |
| BRL-14 | Delivery address revealed to the provider only after payment | `orders/orders.service.ts`, `payments/payments.service.ts` | unit `orders.service.spec.ts`; e2e `01` |
| NFR-USA-01 | Chinese interface for providers only | `profiles/profiles.service.ts`, `mobile/lib/core/auth/role.dart` | unit `profiles.service.spec.ts`; e2e `03` (buyer refused, provider notified in Chinese) |

## Part 2. Features built without a cited ID (to be mapped onto the SRS)

| Area (as named in PLAN.md) | Implemented in | Verified by |
|---|---|---|
| Profiles, addresses, availability, public provider view (FR-PRF) | `backend/src/profiles`, mobile `features/profile` | unit `profiles.service.spec.ts`; e2e `01`, `03` |
| Requests: drafts, images, links, expiry (FR-REQ) | `backend/src/requests` | unit `request-state.spec.ts`, `requests.service.spec.ts`; e2e `01` |
| Routing to providers | `requests/routing.service.ts` | unit `requests.service.spec.ts`; e2e `01` |
| Quotations: versions, server-side totals, fees, FX snapshot, accept to order (FR-QUO) | `backend/src/quotations` | unit `quotation-calc.spec.ts`, `quotations.service.spec.ts`; e2e `01` (fee and FX arithmetic checked against the database) |
| Messaging, real-time (FR-MSG) | `backend/src/messaging` | unit `messaging.service.spec.ts`; e2e `01`. The WebSocket push itself has no automated test |
| Order lifecycle, evidence, delivery code, auto-complete, cancellation (FR-ORD) | `backend/src/orders` | unit `order-state.spec.ts`, `orders.service.spec.ts`; e2e `01` |
| Payments, signed idempotent webhooks, escrow, refunds (FR-PAY) | `backend/src/payments` | unit `payment-state.spec.ts`, `payments.service.spec.ts`, `escrow.service.spec.ts`; e2e `01` (bad signature, replay, duplicate) |
| Release schemes RS-1 and RS-2 | `payments/ledger.ts` (`releaseDue`), `escrow.service.ts` | unit `ledger.spec.ts`, `escrow.service.spec.ts`. **The scheme definitions were assumed (see PLAN.md); confirm with the SRS** |
| Disputes with dual control (FR-DSP) | `backend/src/disputes` | unit `disputes.service.spec.ts`; e2e `02` |
| Payouts | `payments/payouts.service.ts` | unit `payouts.service.spec.ts`; e2e `02` |
| Notifications: in-app, preferences, email/SMS/push with retry, EN/ZH (FR-NOT) | `backend/src/notifications` | unit `event-notifications.spec.ts`, `notification-centre.service.spec.ts`; e2e `03` |
| Reviews and reputation (FR-REV) | `backend/src/reviews` | unit `reputation.spec.ts`, `reviews.service.spec.ts`; e2e `03` |
| Purchase history and earnings | `orders/order-summary.ts` | unit `order-summary.spec.ts`; e2e `03` |
| Reports and exports (CSV, XLSX, PDF), reconciliation | `backend/src/reports` | unit `report-format.spec.ts`, `reports.service.spec.ts`; e2e `04` (figures vs database, injection safety) |
| Receipts | `orders/receipt.ts` | unit `receipt.spec.ts`, `orders.service.spec.ts` |
| Buyer type change (FR-PRF-02): switch individual/business until a first order, administrator afterwards | `profiles/profiles.service.ts` (`setBuyerType`), `admin/admin.controller.ts`, mobile `profile_screen.dart` | unit `profiles/buyer-type.spec.ts`; mobile `business_buyer_test.dart` |
| Invite a provider to an open request (FR-REQ-06) | `requests/requests.service.ts` (`invite`), mobile `provider_profile_screen.dart` | unit `requests/invite.spec.ts`; mobile `quote_decision_test.dart` |
| Refund preview before cancelling (FR-ORD-09) | `orders/orders.service.ts` (`cancelPreview`), mobile `order_detail_screen.dart` | unit `orders/cancel-preview.spec.ts`; mobile `order_screens_test.dart` |
| Verification-code resend limit, 3 an hour (FR-AUTH-02) | `auth/auth.service.ts` (`resendVerification`) | unit `auth/resend-otp.spec.ts` |
| Block and report in conversations, with an administrator review queue (FR-MSG-06) | `messaging/messaging.service.ts`, `messaging/message-reports.*`, `admin/src/pages/MessageReports.tsx`, mobile `chat_screen.dart` | unit `messaging/messaging.service.spec.ts`, `messaging/message-reports.service.spec.ts`; mobile `social_screens_test.dart` |
| Buyer verification, optional and lighter (FR-KYC-09): same case and review queue as providers, buyer checklist, Verified buyer mark shown to providers | `kyc/kyc.controller.ts`, `kyc/kyc.service.ts`, migration `20261104010000_buyer_verification`, `requests/requests.service.ts` (`verifiedBuyers`), mobile `kyc_screen.dart`, `inbox_screen.dart` | unit `requests/buyer-verified.spec.ts`, `notifications/event-notifications.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `partner_screens_test.dart` |
| Supplier catalogue (FR-CAT-01..05): listings with up to 8 photos, price tiers and specifications; Draft/Pending/Published/Hidden/Rejected lifecycle; admin approve, reject, hide with a reason; full-text and trigram search; request started from a listing, linked and routed to its supplier. Optional: off until setting `flag.catalogue` is `{"enabled": true}` | `backend/src/catalogue`, migration `20261104020000_catalogue`, `requests/routing.service.ts`, `admin/src/pages/Listings.tsx`, mobile `features/catalogue` | unit `catalogue/listing-state.spec.ts`, `catalogue/catalogue.service.spec.ts`, `requests/listing-link.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `catalogue_test.dart`. **Search speed on 50,000 listings (FR-CAT-03) is not measured** |
| Push notifications through Firebase Cloud Messaging (FR-NOT-02): phone registers its token after sign-in and on refresh, removes it on sign-out; server sends over FCM HTTP v1 and drops dead tokens. Needs `FIREBASE_SERVICE_ACCOUNT_JSON` on the API | `backend/src/notifications/fcm-push.adapter.ts`, `notifications.module.ts`, mobile `core/push`, `features/notifications/push_registration.dart`, `android/app/src/{buyer,partner}/google-services.json` | unit `notifications/fcm-push.adapter.spec.ts`; mobile `push_test.dart` |
| Logistics partner earnings and payouts (FR-LOG): when the provider accepts a carrier's quote, the freight is reserved on the order in the order's own currency, capped at the provider's share; on release it is carved out of the provider's share (buyer total unchanged) into a LOGISTICS_PAYABLE ledger account and a separate payout for the partner; finance marks it paid like any payout; the partner sees pending and paid totals and each payout. Cancelling the carrier returns the freight to the provider | `logistics/logistics.service.ts` (`accept`, `cancel`, `earnings`), `payments/ledger.ts`, `payments/escrow.service.ts`, `payments/payouts.service.ts`, `reports/report-definitions.ts` (reconciliation counts both payables), migration `20261106010000_logistics_payouts`, admin `Payments.tsx`, mobile `logistics/earnings_screen.dart` | unit `payments/ledger.spec.ts`, `payments/escrow.service.spec.ts`, `logistics/logistics.service.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `earnings_test.dart`. **Not covered: a quote in another currency than the order is refused (no conversion); a carrier is not paid if the order is refunded after a dispute** |
| Access control on other users' data (BRL-04, FR-AUTH-05) | every controller; ownership checks in the services (for example `owned()` in `requests.service.ts`, `load()` in `orders.service.ts`) | e2e `06-access-control`: 36 routes tried by a stranger buyer and an unrelated supplier, all answer 404, nothing changes |
| Audit trail, tamper-evident (FR-AUD) | `backend/src/audit` | unit `hash-chain.spec.ts`, `audit.service.spec.ts`; e2e `02` (chain verifies after the run) |
| Idempotency, error envelope, pagination, outbox | `backend/src/common`, `backend/src/events` | unit `idempotency.interceptor.spec.ts`, `error.filter.spec.ts`, `event-bus.spec.ts` |
| Consent records | `backend/src/legal`, `auth.service.ts` | unit `legal.spec.ts`; e2e `01` |
| Admin console: KYC queue, users, audit, config, master data, disputes, payouts, reports | `admin/src/pages` | built and type-checked in CI; **no automated UI tests** |
| Mobile app (buyer and provider screens) | `mobile/lib/features` | `flutter analyze` and `mobile/test` (money, upload, secure URL, roles); **no widget or device tests** |

## Part 3. Known gaps

Not built or not verified, so that nobody assumes otherwise:

- A real payment gateway (stub only, OI-03) and real push notifications (no Firebase set-up).
- A real malware scanner (a stub marks every file clean).
- KYC document-expiry job (FR-KYC-08).
- Push notifications (FR-NOT-02) are built but **not yet seen working on a real phone**: the APK build with the Firebase plugin has not been run locally (no Android SDK here; CI builds it), and the manifest permissions Firebase adds were not re-checked against `docs/security/masvs-l1-checklist.md`.
- Logistics partners: rating a partner (FR-LOG-07) and partner earnings and payouts.
- Self-service recovery for an administrator's lost authenticator.
- A signed release bundle and on-device checks (screenshot blocking, file picking). The Android project, the Buyer and Partner flavours and the hardened manifest exist and were built and inspected (see `docs/security/masvs-l1-checklist.md`, `docs/runbooks/mobile-release.md`).
- Admin UI tests and mobile widget/device tests; automated test of WebSocket delivery.
- Penetration test, and ZAP scans against staging with provider and administrator tokens. A first authenticated ZAP scan of a local API found nothing above Low (`docs/security/dast.md`).
- The AI assistant. The catalogue is built but off by default; see its row in Part 2 for how to switch it on.
