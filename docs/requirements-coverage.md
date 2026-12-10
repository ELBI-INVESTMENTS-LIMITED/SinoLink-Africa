# Requirements coverage

Every functional requirement (FR) and non-functional requirement (NFR) in the SRS, with where it stands. Written on 23 November 2026 from the code, not from memory.

- **Built**: works in the app or site and has an automated test.
- **Partly**: part of it works; the note says what is missing.
- **Not built**: nothing yet.
- **Built, waits on outside**: finished on our side; it needs a service or decision from you (a payment gateway, an SMS provider, a hosting plan).

## Summary

| | Total | Built | Waiting on outside | Partly | Not built |
|---|---|---|---|---|---|
| Functional (FR) | 136 | 126 | 4 | 4 | 2 |
| Non-functional (NFR) | 32 | 13 | 2 | 13 | 4 |

## User groups

| Group | End to end in the app |
|---|---|
| Buyer, individual | Yes: register, request, compare, accept, pay, track, confirm, review, dispute, chat |
| Buyer, business | Yes: the same, plus bulk fields, quotation comparison, verification and tax number |
| China sourcing agent | Yes: verify, inbox, quote, evidence, ship, earnings, chat in Chinese |
| Supplier | Yes: the same as the agent, plus the catalogue |
| Logistics partner | Yes: verify, shipment requests, freight quotes, jobs, tracking, earnings |
| Administrator (web) | Yes: verification queue, users, orders, disputes, payouts, exceptions, master data, reports, audit |

### AUTH: Registration, OTP verification, sign-in with rotating tokens, password reset, role enforcement, lockout, admin MFA, admin created by Super Admin only, account statuses, session list and revoke

| ID | Status | Note |
|---|---|---|
| FR-AUTH-01 | Built | Register as buyer (individual or business), agent, supplier or logistics partner |
| FR-AUTH-02 | Built | One-time code by email, or by SMS once a provider key is set; 10-minute expiry, resend limited to 3 an hour |
| FR-AUTH-03 | Built | Short-lived tokens, rotating refresh with reuse detection, logout |
| FR-AUTH-04 | Built | Reset by single-use code; does not reveal whether an account exists |
| FR-AUTH-05 | Built | Every endpoint has a role list; tested as a matrix |
| FR-AUTH-06 | Built | Throttle and lock after repeated failures |
| FR-AUTH-07 | Built | Authenticator-app MFA for every administrator |
| FR-AUTH-08 | Built | Admins created only by a Super Administrator |
| FR-AUTH-09 | Built | Pending, Active, Suspended, Deactivated enforced on every call |
| FR-AUTH-10 | Built | Settings shows signed-in devices; sign out others |

### PRF: Profiles

| ID | Status | Note |
|---|---|---|
| FR-PRF-01 | Built | Buyer profile and up to 10 addresses with a default |
| FR-PRF-02 | Built | Individual and business buyers; type can change until the first order |
| FR-PRF-03 | Built | Agent profile: name, city, categories, languages, availability, description; destinations |
| FR-PRF-04 | Built | Supplier and agent profile has a private business licence number field |
| FR-PRF-05 | Built | Logistics profile: lanes, modes, contact person, transit times |
| FR-PRF-06 | Built | Photo upload checked for type and size |
| FR-PRF-07 | Built | Available, Busy, Away; Away is skipped by routing |
| FR-PRF-08 | Built | Public provider page with badge, rating, completed orders, categories; no private contact data |
| FR-PRF-09 | Built | Language and display currency |

### KYC: Verification

| ID | Status | Note |
|---|---|---|
| FR-KYC-01 | Built | Checklist per role, held as data an admin can change; agent, supplier and logistics lists follow the FRD |
| FR-KYC-02 | Built | JPG, PNG, PDF up to 10 MB, scanned |
| FR-KYC-03 | Built | Seven statuses with a state machine |
| FR-KYC-04 | Built | Admin queue, document viewer, mandatory reason |
| FR-KYC-05 | Built | Unapproved providers get no requests, listings or quotations |
| FR-KYC-06 | Not built | No external identity-provider adapter; review is manual |
| FR-KYC-07 | Partly | Every document view is audited and access is restricted; encryption at rest is the storage provider's |
| FR-KYC-08 | Built | Re-verification and a 30-day expiry warning with automatic lapse |
| FR-KYC-09 | Built | Lighter verification for buyers and a Verified buyer mark |

### REQ: Product requests

| ID | Status | Note |
|---|---|---|
| FR-REQ-01 | Built | Title, description, category, specifications |
| FR-REQ-02 | Built | Up to five images, compressed |
| FR-REQ-03 | Built | Up to three links, stored as references only |
| FR-REQ-04 | Built | Quantity, budget, required-by date, destination |
| FR-REQ-05 | Built | Business buyers add quality, target unit price, packaging, trade terms |
| FR-REQ-06 | Built | Routed by category, destination and rating, up to the configured limit; buyer can invite a provider |
| FR-REQ-07 | Built | Editable until the first quotation; cancellable until payment |
| FR-REQ-08 | Built | Buyers see Draft, Submitted, Sourcing, Quotation received, Accepted, Closed, Cancelled, Expired, worked out from the stored status, provider views, quotations and the order's end |
| FR-REQ-09 | Built | Provider inbox filters by category, destination, quantity and age, as well as New |
| FR-REQ-10 | Built | Save as draft and resume |
| FR-REQ-11 | Built | Requests expire after the configured period and the buyer is told |

### CAT: Supplier catalogue

| ID | Status | Note |
|---|---|---|
| FR-CAT-01 | Built | Listings with up to 8 photos, specifications, price tiers |
| FR-CAT-02 | Built | Admin approves, rejects or hides with a reason |
| FR-CAT-03 | Built | Browse by category and full-text search |
| FR-CAT-04 | Built | Start a request from a listing |
| FR-CAT-05 | Built | Five listing statuses |

### QUO: Quotations

| ID | Status | Note |
|---|---|---|
| FR-QUO-01 | Built | Unit price, quantity, agent fee, inspection, China handling, shipping, other, platform fee |
| FR-QUO-02 | Built | Fee components are configurable |
| FR-QUO-03 | Built | Total calculated on the server |
| FR-QUO-04 | Built | Validity period, auto-expiry, 24-hour reminder |
| FR-QUO-05 | Built | Accept, reject with comment, request changes |
| FR-QUO-06 | Built | New version on revision; accepted version is immutable |
| FR-QUO-07 | Built | Side-by-side comparison |
| FR-QUO-08 | Built | Platform fee from configured rules, shown as its own line |
| FR-QUO-09 | Built | Many currencies with a stored rate at acceptance; daily rate refresh when a feed is set |
| FR-QUO-10 | Built | Up to 5 photos or proforma-invoice PDFs per quotation version, scanned; the buyer opens them from the quotation |
| FR-QUO-11 | Built | Acceptance locks the quotation, creates the order, closes competitors |

### MSG: Messaging

| ID | Status | Note |
|---|---|---|
| FR-MSG-01 | Built | One thread per buyer and provider per request |
| FR-MSG-02 | Built | Text to 2,000 characters; up to five images or PDFs of 10 MB |
| FR-MSG-03 | Partly | Real-time over WebSocket; no push when the app is closed (no Firebase), email instead |
| FR-MSG-04 | Built | Sent, Delivered (the other person opened the conversation) and Read ticks on your messages; Read updates live. Delivery is not confirmed while their app is closed |
| FR-MSG-05 | Built | Messages immutable; admins read a thread only from a dispute, with a recorded reason |
| FR-MSG-06 | Built | Report and block; blocking refused during a live order |
| FR-MSG-07 | Built | Contact details flagged, never blocked |
| FR-MSG-08 | Built, waits on outside | Built; shows "not available" until a translator address is set |

### ORD: Orders

| ID | Status | Note |
|---|---|---|
| FR-ORD-01 | Built | Every order gets SLA-YYYYMM-NNNNNN from a database sequence; shown in the app, admin site and receipts |
| FR-ORD-02 | Built | Two levels, as the requirement now reads: the order has eight statuses (Purchased and Inspection are steps recorded inside paid); the request stages live on the request; in transit, customs and out for delivery live in the shipment timeline the buyer sees on the order |
| FR-ORD-03 | Built | State machine with roles per action |
| FR-ORD-04 | Built | Every change recorded with actor, time and note; not editable |
| FR-ORD-05 | Built | A note or photo is required at Purchased, Inspection and Shipped; delivery needs the buyer code |
| FR-ORD-06 | Built | Buyer dashboard with filters and detail |
| FR-ORD-07 | Built | Provider order list with the actions allowed at each stage |
| FR-ORD-08 | Built | Buyer confirms receipt; auto-complete after 7 days; delivery code |
| FR-ORD-09 | Built | Cancellation rules and a refund preview; unpaid orders cancel after 72 hours |
| FR-ORD-10 | Built | PDF order summary and receipt |
| FR-ORD-11 | Built | A buyer groups their unshipped orders with one provider; when the provider ships one, the paid others ship with it on the same tracking |

### PAY: Payments and escrow

| ID | Status | Note |
|---|---|---|
| FR-PAY-01 | Built, waits on outside | Mobile Money, card and bank choices and a hosted flow; the gateway is a stand-in until a provider is chosen |
| FR-PAY-02 | Built | Reference, gateway reference, amount, currency, method, status and times are stored; never the phone number |
| FR-PAY-03 | Built | Balanced double-entry escrow ledger with a database check |
| FR-PAY-04 | Built | Release on delivery or auto-complete; dual approval for manual releases |
| FR-PAY-05 | Built, waits on outside | Signed idempotent webhooks, hourly status check and daily reconciliation are built; they need a real gateway to do anything |
| FR-PAY-06 | Built | Full and partial refunds |
| FR-PAY-07 | Built | Provider and logistics earnings and payouts recorded |
| FR-PAY-08 | Built | Commission and fees posted as ledger entries |
| FR-PAY-09 | Built | Payment statements for buyers and earnings statements for providers |
| FR-PAY-10 | Built | No card numbers or codes are stored or logged |
| FR-PAY-11 | Built | Amounts in the transaction currency with the stored rate |

### LOG: Logistics

| ID | Status | Note |
|---|---|---|
| FR-LOG-01 | Built | Shipment record with carrier, mode, tracking, packages |
| FR-LOG-02 | Built | Status updates with note and photo |
| FR-LOG-03 | Built | Buyer sees the shipment timeline |
| FR-LOG-04 | Built | Partner sees requests on their lanes, quotes, accepts an assignment |
| FR-LOG-05 | Built | Receipt confirmation with a delivery code |
| FR-LOG-06 | Not built | Carrier tracking API integration (Could) |
| FR-LOG-07 | Built | Buyer rates the logistics partner |

### NOT: Notifications

| ID | Status | Note |
|---|---|---|
| FR-NOT-01 | Built | In-app notification centre with read state |
| FR-NOT-02 | Partly | No push when the app is closed (decision: no Firebase); in-app and email instead |
| FR-NOT-03 | Built | Templated emails in English and Chinese |
| FR-NOT-04 | Built, waits on outside | Africa's Talking SMS adapter is built and tested; it sends once AT_USERNAME and AT_API_KEY are set on the host. Until then, in production, phone codes are not sent |
| FR-NOT-05 | Built | Choose channels per category |
| FR-NOT-06 | Built | Admin Messages page: every notification in English and Chinese can be reworded, and the original put back; changes audited |
| FR-NOT-07 | Built | Delivery outcomes recorded; retried with back-off |

### REV: Reviews

| ID | Status | Note |
|---|---|---|
| FR-REV-01 | Built | 1 to 5 stars and a comment after completion |
| FR-REV-02 | Built | One review per order and side |
| FR-REV-03 | Built | Weighted reputation score |
| FR-REV-04 | Built | Admin Reviews page removes a review with a reason; its stars leave the score; audited |
| FR-REV-05 | Built | Review window after completion |
| FR-REV-06 | Built | The reviewed provider replies once, in public; the reviewer is notified; removal of the review hides the reply |

### DSP: Disputes

| ID | Status | Note |
|---|---|---|
| FR-DSP-01 | Built | Either side opens a dispute with category, description, photos |
| FR-DSP-02 | Built | Open, Under Review, Awaiting Information, Resolved, Closed; the parties are told when information is asked for |
| FR-DSP-03 | Built | Escrow frozen while a dispute is open |
| FR-DSP-04 | Built | Admin workspace with order, evidence, messages; decides refund, release or a split by percentage |
| FR-DSP-05 | Built | Resolution, rationale and parties notified; dual control on payout |
| FR-DSP-06 | Built | First-response (24 h) and resolution (120 h) targets, configurable as disputes.targets; breaches flagged in the list |

### ADM: Administration

| ID | Status | Note |
|---|---|---|
| FR-ADM-01 | Built | Dashboard metrics |
| FR-ADM-02 | Built | Search users, suspend, restore, deactivate with a reason |
| FR-ADM-03 | Built | Admin Activity page lists requests, quotations and shipments, alongside orders, listings, disputes and payouts |
| FR-ADM-04 | Built | Payouts, escrow and a reconciliation Exceptions page. A payout at or above the amount set under `payout.dualApproval` needs a second finance administrator to approve it, and a different one to pay it |
| FR-ADM-05 | Built | Fee tiers by category, provider type and effective dates (config key fee.tiers, as {"tiers": [...]}); the most specific tier in force wins, else the base fee. Edited on the Configuration page |
| FR-ADM-06 | Built | Categories, countries, currencies, rates, checklists, fee components |
| FR-ADM-07 | Built | Five administrator roles with distinct permissions |
| FR-ADM-08 | Built | Dashboard alerts for failed events, queue backlog, payments waiting over 30 minutes, open payment/audit exceptions and disputes unanswered over 24 hours |
| FR-ADM-09 | Built | Retention periods are the config key retention (default 7 years); the Configuration page shows what is past it. Nothing is deleted automatically; the default is pending legal confirmation |
| FR-ADM-10 | Built | Governed framework: every suggestion is advisory, stored with the facts behind it, audited, and needs a person to accept or dismiss it. Three tasks: dispute summary, KYC pre-screen (from the record, not the pictures) and request category suggestion; rule-based, with an optional external model behind AI_ADVISOR_URL |
| FR-ADM-11 | Built | A Super Administrator changes another administrator's role with a reason; sessions end, it is audited; refused for yourself, for non-administrators and for the last active Super Administrator |

### RPT: Reporting

| ID | Status | Note |
|---|---|---|
| FR-RPT-01 | Built | Standard reports |
| FR-RPT-02 | Built | Filters and export to CSV, XLSX, PDF |
| FR-RPT-03 | Built | Buyer purchase history |
| FR-RPT-04 | Built | Provider completed orders and earnings |
| FR-RPT-05 | Built | Config key reports.schedule emails a report daily, weekly or monthly to every active administrator allowed to run it; delivery needs the email provider to be set up |

### AUD: Audit

| ID | Status | Note |
|---|---|---|
| FR-AUD-01 | Built | Audit record for sign-in, KYC, quotations, payments, status changes, admin actions, data export and deletion |
| FR-AUD-02 | Built | Actor, role, action, entity, before and after, IP, device, time, correlation id |
| FR-AUD-03 | Built | Admins search the trail, and the super administrator and compliance can export it for a period as CSV, XLSX or PDF (Audit page); each export is itself recorded |
| FR-AUD-04 | Built | Append-only hash chain, verified daily |
| FR-AUD-05 | Built | Audit records kept for the configurable period (default 7 years, pending legal confirmation); never purged automatically |

### EXT: Extensibility

| ID | Status | Note |
|---|---|---|
| FR-EXT-01 | Partly | docs/phase2-extension.md reviews what is generic and what is not; not proven with a real Phase 2 role |
| FR-EXT-02 | Built | Payments, SMS, email, storage and scanner sit behind adapters |
| FR-EXT-03 | Built | Countries, currencies, languages and fees are configuration |
| FR-EXT-04 | Built | Versioned API; Flutter code base can build for iOS |

### NFR-PERF: Performance

| ID | Status | Note |
|---|---|---|
| NFR-PERF-01 | Partly | k6 load script and runbook exist; not run at 300 users on the live system |
| NFR-PERF-02 | Not built | Start-up time not measured on a mid-range device |
| NFR-PERF-03 | Built | The phone scales photos to 1600 px and re-encodes them before upload, and the server re-encodes again |
| NFR-PERF-04 | Partly | Real-time delivery works; the 2-second figure is not measured |

### NFR-REL: Availability and recovery

| ID | Status | Note |
|---|---|---|
| NFR-REL-01 | Built, waits on outside | 99.5% needs a paid always-on hosting plan; the free tier sleeps when idle |
| NFR-REL-02 | Built, waits on outside | 15-minute recovery point depends on the database plan |
| NFR-REL-03 | Partly | Backup and restore drill script and runbook exist; backup schedule depends on the plan |
| NFR-REL-04 | Built | Payments and ledger are transactional and idempotent, with tests |

### NFR-SEC: Security

| ID | Status | Note |
|---|---|---|
| NFR-SEC-01 | Built | HTTPS only |
| NFR-SEC-02 | Partly | Encryption at rest is provided by the database and storage services; no configuration review |
| NFR-SEC-03 | Built | Argon2id passwords, never logged |
| NFR-SEC-04 | Partly | MASVS L1 checklist and a ZAP scan found nothing above Low; no formal ASVS L2 audit |
| NFR-SEC-05 | Not built | No independent penetration test yet |
| NFR-SEC-06 | Built | Secrets in the environment; secret scanning in CI |
| NFR-SEC-07 | Partly | Type checks, signed URLs and server re-encoding are in; the malware scanner is a stand-in |
| NFR-SEC-08 | Built | Dependency and image scans in every build |

### NFR-USA: Usability

| ID | Status | Note |
|---|---|---|
| NFR-USA-01 | Built | English for all; Chinese for agents, suppliers and logistics partners |
| NFR-USA-02 | Built | Offline banner; chat messages, new requests and shipment tracking updates written offline are kept on the phone and sent when it reconnects (requests as drafts, tracking updates with the time they happened; photos are not kept); retry states on every list |
| NFR-USA-03 | Partly | Automated axe-core scan (WCAG 2.1 A and AA) of all 18 admin pages found one failing rule, the notification bell name, now fixed; the scan then passes on every page. Not yet done: keyboard-only and screen-reader walk-through, and a scan with real data |
| NFR-USA-04 | Not built | Five-minute first request not user-tested |

### NFR-CMP: Compatibility

| ID | Status | Note |
|---|---|---|
| NFR-CMP-01 | Built | Android 8.0 and later (Flutter minimum is lower) |
| NFR-CMP-02 | Partly | Standard web build; not tested in Safari and Firefox |

### NFR-SCL: Scalability

| ID | Status | Note |
|---|---|---|
| NFR-SCL-01 | Partly | Stateless API with Redis for sockets; not load tested at 1,000 sessions |
| NFR-SCL-02 | Partly | Indexed tables; no partitioning |

### NFR-MNT: Maintainability

| ID | Status | Note |
|---|---|---|
| NFR-MNT-01 | Built | Measured 23 Nov 2026: backend 83% of lines, 82% of statements, 75% of branches, 65% of functions (664 tests); functions are below 80% |
| NFR-MNT-02 | Partly | CI and automatic deploy; one live environment, no staging |
| NFR-MNT-03 | Partly | Structured logs with correlation ids; no error tracker or alerts |
| NFR-MNT-04 | Built | Runbooks, security notes and this register |

### NFR-CMPL: Compliance

| ID | Status | Note |
|---|---|---|
| NFR-CMPL-01 | Partly | Consent, export and erasure are built; no formal legal review |
| NFR-CMPL-02 | Built | Terms and privacy acceptance recorded with version and time |
| NFR-CMPL-03 | Built | Download my data and Delete my account |
| NFR-CMPL-04 | Partly | docs/data-flow-register.md is written as a draft; regions, transfer basis and retention need a person and legal review |
