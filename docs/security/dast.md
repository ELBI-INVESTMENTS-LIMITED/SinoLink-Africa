# Dynamic security testing (OWASP ZAP)

How to run: `ops/zap-scan.sh` (see the header of that file). It scans the API from its OpenAPI description with an
ordinary user's token. Run it against a local or staging environment, never production.

## Result of the first run (2026-10-25, local API, signed in as a buyer)

Active API scan, 120 rules passed.

| Risk | Alert | What it was | Action |
|---|---|---|---|
| High / Medium | none | | |
| Low | Unexpected content type (13 requests) | Probes for paths outside `/api/v1` (for example cloud-metadata addresses) got Express's HTML "Cannot GET" page instead of the API's JSON error | **Fixed**: those requests now get the standard JSON 404 (`backend/src/main.ts`) |
| Informational | 401 responses (304 requests) | Expected: the scanner tries other users' resources and unsupported inputs | none |
| Informational | Responses not cacheable | Expected for personal data; the API does not set cacheable headers on user data | none |

## What this scan does not show

State it plainly so a clean report is not over-read.

- **Access to other people's data (IDOR / broken object-level authorization) is barely exercised.** The scanner
  fills path parameters such as `:id` with placeholder values, so it never presents one real user's identifier to
  another real user. That risk is covered by tests that use two real accounts: ownership checks in the unit tests and the
  end-to-end suite (`backend/test/e2e`, for example a stranger fetching an order, a receipt, a notification or a
  thread gets 404).
- It ran as one buyer. Provider and administrator surfaces need their own authenticated runs. Administrators sign in
  with an authenticator code, so use a token from a test administrator on staging.
- The admin web console was not scanned (static files behind nginx; its headers were checked by hand and are in
  `admin/security-headers.conf`).
- WebSocket traffic is not covered by ZAP's API scan.
- A scan is not a penetration test. The independent test on staging in `PLAN.md` Phase 6 is still to be done.

## Before launch

1. Run `ops/zap-scan.sh` against staging with a **buyer**, a **supplier** and an **administrator** token.
2. Fix or formally accept every medium and high alert; record the decision here.
3. Add the scan to the release checklist (`docs/runbooks/deploy-and-rollback.md`).
