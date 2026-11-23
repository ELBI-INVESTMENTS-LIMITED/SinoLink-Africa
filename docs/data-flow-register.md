# Cross-border data-flow register (NFR-CMPL-04)

Where personal data goes, why, and who handles it. Written 23 November 2026 from the code and `render.yaml`. **Draft for legal review**: the legal basis column and the transfer mechanism column are our proposal, not legal advice, and the "to confirm" cells need a person to fill them in.

Users are in Africa and China (the supported countries are in the master data); the platform runs in Frankfurt (Germany). Every flow below therefore crosses a border.

| # | Data | From | To (processor) | Where it is stored | Why | Retention | Transfer basis |
|---|---|---|---|---|---|---|---|
| 1 | Name, email, phone, password hash, role, profile, addresses | The app | Render web service and PostgreSQL | Frankfurt | Run the account and orders | Until erasure; order records kept as required (see 6) | To confirm (contract plus standard clauses) |
| 2 | Verification documents (ID, selfie, licence, bank proof) | The app, by signed upload | Cloudflare R2 | Region set on the bucket (to confirm) | Verify providers | Until the provider asks to be erased; export excludes them | To confirm |
| 3 | Photos: shipping evidence, dispute photos, chat attachments, avatars | The app | Cloudflare R2 | As above | Evidence and communication | Life of the order or dispute | To confirm |
| 4 | Email address, one-time codes, notification text | Server | Brevo (email) | Provider's region (to confirm) | Sign-in codes and order notices | Provider's log retention (to confirm) | To confirm |
| 5 | Session and rate-limit keys | Server | Render Redis | Frankfurt | Socket fan-out, throttling | Short-lived | Same as 1 |
| 6 | Orders, payments, ledger, audit trail | Server | PostgreSQL | Frankfurt | Legal and financial record | Not purged; a retention period must be decided (FR-ADM-09, FR-AUD-05) | Same as 1 |
| 7 | Payment details | Buyer to the payment gateway | Gateway (not chosen yet) | Gateway's | Take payment | Gateway's | To decide when a gateway is chosen. We store only the method, reference and amount, never card numbers or the Mobile Money number |
| 8 | Phone number for SMS | Server | SMS provider (not chosen yet) | Provider's | One-time codes | Provider's | To decide |
| 9 | Chat text for translation | Server | Translation service (off) | None while off | Optional Chinese-English translation | None | If switched on, add a row here first |
| 10 | Request logs (with correlation ids; contents to be reviewed) | Server | Render logs | Frankfurt | Operate and debug | Render's log retention | Same as 1 |

## Rules the code already follows

- The Mobile Money number is passed to the gateway and not stored or logged.
- An administrator can read a conversation only from inside a dispute, with a reason that is audited.
- Erasure removes identifying fields; order, payment and audit records stay but no longer point to a named person.
- Documents are served by short-lived signed links, and every admin view of a document is audited.

## Open items for a person

1. Confirm the storage and email regions in the Cloudflare and Brevo accounts.
2. Choose and record the transfer mechanism for each row with "to confirm".
3. Decide the retention periods for rows 2, 4 and 6.
4. Add the payment gateway and SMS provider rows when they are chosen.
5. Check what the request logs contain (row 10) and confirm no message text is logged.
6. Have counsel review this register against the data-protection laws of each country our users are in, and of China for provider data.
