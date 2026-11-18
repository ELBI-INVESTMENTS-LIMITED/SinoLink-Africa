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
| FR-KYC-08 | Approval lapses on document expiry | `kyc/kyc-state.ts`, `kyc/kyc-expiry.service.ts` (checked every 6 hours: notice 30 days before, approval lapses on the date), migration `20261116000000_kyc_expiry_warning` | unit `kyc-state.spec.ts`, `kyc/kyc-expiry.service.spec.ts` |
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
| Sourcing agent profile with the categories they source, shown on their public page (FR-PRF-03) | `profiles/profiles.service.ts`, mobile `profile_screen.dart`, `provider_profile_screen.dart` | unit `profiles/profiles.service.spec.ts`; mobile `agent_and_chat_test.dart` |
| Requests are routed by category and rating, not at random (FR-REQ routing) | `requests/routing.service.ts` | unit `requests/requests.service.spec.ts` (RoutingService) |
| Agent verification checklist from the FRD list: identity document, selfie with it, business licence if a firm, payout proof (FR-KYC-01, Table 10); Chinese document names | migration `20261118000000_agent_and_messaging`, mobile `kyc_screen.dart` | mobile `agent_and_chat_test.dart` |
| Contact-detail leak flag: phone, email, links and messenger handles are flagged, never blocked; the sender is told, administrators see the flag (FR-MSG-07) | `messaging/contact-leak.ts`, `messaging/messaging.service.ts`, mobile `chat_screen.dart` | unit `messaging/contact-leak.spec.ts`, `messaging/messaging.service.spec.ts`; mobile `agent_and_chat_test.dart` |
| Administrator reads a dispute conversation only with a stated reason, written to the audit log (FR-MSG-05) | `disputes/disputes.service.ts` (`threadMessages`), `disputes/disputes-admin.controller.ts`, `admin/src/pages/Disputes.tsx` | unit `disputes/disputes.service.spec.ts`, `auth/rbac-matrix.spec.ts` |
| No blocking while an order with that person is in progress; attachments up to 10 MB (FR-MSG-06, FR-MSG-02) | `messaging/messaging.service.ts` | unit `messaging/messaging.service.spec.ts` |
| Up to five attachments per message, images or PDF, 10 MB each; messages up to 2,000 characters (FR-MSG-02) | `messaging/messaging.service.ts`, `storage/image.ts` (`intakePdf`), mobile `chat_screen.dart` | unit `messaging/messaging.service.spec.ts`; mobile `agent_and_chat_test.dart` |
| Typing indicator, told only to the other person in the thread and never stored (FR-MSG events) | `messaging/chat.gateway.ts`, mobile `chat_socket.dart`, `chat_screen.dart` | unit `messaging/chat.gateway.spec.ts`; mobile `agent_and_chat_test.dart` |
| Agents and suppliers name the destination countries they ship to; requests for other destinations skip them (FR-REQ routing) | `profiles/profiles.service.ts`, `requests/routing.service.ts`, mobile `profile_screen.dart` | unit `requests/requests.service.spec.ts`; mobile `agent_and_chat_test.dart` |
| Supplier verification list from the FRD: business licence, legal representative ID, premises photos, company bank proof (FR-KYC-01, Table 10) | migration `20261118010000_messaging_complete`, mobile `kyc_screen.dart` | — (data only) |
| Hourly payment status check: payments pending over 30 minutes are asked about at the gateway and settled through the webhook path (FR-PAY-05, SDD 3.x) | `payments/payment-jobs.service.ts`, `payments/gateway.ts` (`status`) | unit `payments/payment-jobs.service.spec.ts` |
| Daily reconciliation of the gateway's settlement records against captured payments; differences become exceptions finance signs off with a note (FR-PAY-05, FR-ADM-04) | `payments/payment-jobs.service.ts`, `ops/ops.service.ts`, `ops/ops.controller.ts`, `admin/src/pages/Exceptions.tsx` | unit `payments/payment-jobs.service.spec.ts`, `ops/ops.spec.ts`, `auth/rbac-matrix.spec.ts` |
| Daily exchange-rate refresh from a configured feed; administrators' own rates are never overwritten (SRS 8.5, OI-10) | `ops/ops-jobs.service.ts` (`refreshRates`), `render.yaml` (`FX_RATES_URL`) | unit `ops/ops.spec.ts` |
| Daily audit-chain verification; a break is raised as an exception (SDD 5.1.3) | `ops/ops-jobs.service.ts` (`verifyAuditChain`) | unit `ops/ops.spec.ts` |
| Personal-data export and account erasure; transaction records are kept, identity is removed, refused while an order, dispute or payout is open (NFR-CMPL-03, SRS 7.2) | `privacy/privacy.service.ts`, `privacy/privacy.controller.ts`, mobile `settings_screen.dart` | unit `privacy/privacy.service.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `privacy_test.dart` |
| Block and report in conversations, with an administrator review queue (FR-MSG-06) | `messaging/messaging.service.ts`, `messaging/message-reports.*`, `admin/src/pages/MessageReports.tsx`, mobile `chat_screen.dart` | unit `messaging/messaging.service.spec.ts`, `messaging/message-reports.service.spec.ts`; mobile `social_screens_test.dart` |
| Buyer verification, optional and lighter (FR-KYC-09): same case and review queue as providers, buyer checklist, Verified buyer mark shown to providers | `kyc/kyc.controller.ts`, `kyc/kyc.service.ts`, migration `20261104010000_buyer_verification`, `requests/requests.service.ts` (`verifiedBuyers`), mobile `kyc_screen.dart`, `inbox_screen.dart` | unit `requests/buyer-verified.spec.ts`, `notifications/event-notifications.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `partner_screens_test.dart` |
| Supplier catalogue (FR-CAT-01..05): listings with up to 8 photos, price tiers and specifications; Draft/Pending/Published/Hidden/Rejected lifecycle; admin approve, reject, hide with a reason; full-text and trigram search; request started from a listing, linked and routed to its supplier. Optional: off until setting `flag.catalogue` is `{"enabled": true}` | `backend/src/catalogue`, migration `20261104020000_catalogue`, `requests/routing.service.ts`, `admin/src/pages/Listings.tsx`, mobile `features/catalogue` | unit `catalogue/listing-state.spec.ts`, `catalogue/catalogue.service.spec.ts`, `requests/listing-link.spec.ts`, `auth/rbac-matrix.spec.ts`; mobile `catalogue_test.dart`. **Search speed on 50,000 listings (FR-CAT-03) is not measured** |
| Notifications without a push provider (FR-NOT-02, decision: no Firebase, everything stays in Postgres): the in-app notification centre reads from the database and the bell's unread count refreshes every minute while the app is open; email carries the rest. The server keeps a push seam (`PushAdapter`, device-token table and `/devices` endpoint) with a console stub, so a provider could be added later | `backend/src/notifications` (`notifications.module.ts`), mobile `features/notifications/unread_refresh.dart` | unit `notifications/event-notifications.spec.ts`; **no alert reaches a phone that is not running the app** |
| Checkout with a payment method and Mobile Money number (FR-PAY-01, BA-11): MTN, Airtel or M-Pesa, number with country code validated; the number goes to the gateway only and is never stored. **Demonstration mode** (`DEMO_PAYMENTS=true`, off by default): while only the stub gateway exists, the payment is confirmed at once through the same signed-webhook path so a demo shows the whole order journey; it never runs with a real gateway | `payments/payments.service.ts` (`initiate`), `orders/orders.controller.ts`, mobile `orders/order_detail_screen.dart` | unit `payments/payments.service.spec.ts` (demo on, off, real gateway); mobile `order_screens_test.dart`. **No real payment gateway yet (OI-03)** |
| Save a request as a draft and carry on later (FR-REQ-10, BA-06): Save as draft on the review step, Edit draft on a draft's page, amounts shown back in the currency's own decimals | mobile `requests/request_wizard_screen.dart`, `request_detail_screen.dart` | mobile `request_flow_test.dart` |
| Orders list filters by status and date (FR-ORD-06, BA-12) | mobile `orders/orders_screen.dart` (`filterOrders`) | mobile `order_filters_test.dart` |
| Buyer home shows the latest requests (BA-05) | mobile `home/buyer_home_screen.dart` | mobile `design_foundation_test.dart` |
| Lock message after too many sign-in attempts (FR-AUTH-06, BA-04): the server already refused with 429; the app now says sign-in is paused | mobile `auth/login_screen.dart` | mobile `login_test.dart` |
| Preferred currency (FR-PRF-09): saved on the profile, chosen in Settings, new requests start in it | `profiles` (`preferredCurrency`), migration `20261112000000_preferred_currency`, mobile `profile/settings_screen.dart`, `request_wizard_screen.dart` | unit `profiles/profiles.service.spec.ts`; mobile `request_flow_test.dart`. **Display conversion between currencies is not built** |
| One app for every role (BA-02, PA-02, PA-01): registration offers both buyer types, agent, supplier and logistics partner; the signed-in role chooses the screens; English or Simplified Chinese on the welcome screen, remembered on the device (Chinese stays a provider option after sign-in, NFR-USA-01) | mobile `features/auth`, `features/shell/role_shell.dart`, `core/ui_locale.dart` | mobile `one_app_test.dart`, `shell_test.dart` |
| Access control on other users' data (BRL-04, FR-AUTH-05) | every controller; ownership checks in the services (for example `owned()` in `requests.service.ts`, `load()` in `orders.service.ts`) | e2e `06-access-control`: 36 routes tried by a stranger buyer and an unrelated supplier, all answer 404, nothing changes |
| Audit trail, tamper-evident (FR-AUD) | `backend/src/audit` | unit `hash-chain.spec.ts`, `audit.service.spec.ts`; e2e `02` (chain verifies after the run) |
| Idempotency, error envelope, pagination, outbox | `backend/src/common`, `backend/src/events` | unit `idempotency.interceptor.spec.ts`, `error.filter.spec.ts`, `event-bus.spec.ts` |
| Consent records | `backend/src/legal`, `auth.service.ts` | unit `legal.spec.ts`; e2e `01` |
| Admin console: KYC queue, users, audit, config, master data, disputes, payouts, reports | `admin/src/pages` | built and type-checked in CI; **no automated UI tests** |
| Mobile app (buyer and provider screens) | `mobile/lib/features` | `flutter analyze` and `mobile/test` (money, upload, secure URL, roles); **no widget or device tests** |

## Part 3. Known gaps

Not built or not verified, so that nobody assumes otherwise:

- A real payment gateway (stub only, OI-03) and background push notifications (decided against Firebase).
- A real malware scanner (a stub marks every file clean).
- KYC document-expiry job (FR-KYC-08).
- Background push: not built by decision (no Firebase). A phone that is not running the app gets email only; the in-app list shows everything when it is opened.
- Logistics partners: rating a partner (FR-LOG-07) and partner earnings and payouts.
- Self-service recovery for an administrator's lost authenticator.
- A signed release bundle and on-device checks (screenshot blocking, file picking). The Android project and the hardened manifest exist and were built and inspected (see `docs/security/masvs-l1-checklist.md`, `docs/runbooks/mobile-release.md`).
- Admin UI tests and mobile widget/device tests; automated test of WebSocket delivery.
- Penetration test, and ZAP scans against staging with provider and administrator tokens. A first authenticated ZAP scan of a local API found nothing above Low (`docs/security/dast.md`).
- The AI assistant. The catalogue is built but off by default; see its row in Part 2 for how to switch it on.

| Quotation expiry reminders (SRS 8.5): buyer and provider told 24 hours before a quotation expires and when it has | `quotations/quotation-reminders.service.ts`, migration `20261116010000_quotation_reminders`, `notifications/event-notifications.ts` | unit `quotations/quotation-reminders.service.spec.ts` |
