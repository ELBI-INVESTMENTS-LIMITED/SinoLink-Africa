# Operating the platform

## Signals to alert on

| Signal | Where | Alert when | First response |
|---|---|---|---|
| API health | load balancer, `GET /api/v1/health` | any instance failing for 2 min | check logs, restart; if all fail, check the database |
| Error rate | API logs (`ERROR`, error envelope `INTERNAL_ERROR`) | 5xx above 1% for 5 min | find the correlation id in a failing response and follow it in the logs |
| Latency | load balancer | p95 above 1 s for 10 min | see "Slow" below |
| Outbox backlog | `SELECT count(*) FROM "OutboxEvent" WHERE "publishedAt" IS NULL` | above 500 or oldest older than 2 min | the relay is stuck or a handler is failing; see "Events not flowing" |
| Audit inbox | `SELECT count(*) FROM "AuditInbox"` | above 1000 or oldest older than 1 min | the chain writer is failing; check logs for `[Audit]` |
| Notification queue | `"NotificationDelivery"` with `status='FAILED'` | any rise | SMTP / SMS / push provider problem; the in-app notification still exists |
| Payment mismatches | outbox events `payment.mismatch`, `payment.unexpected`, `refund.gateway_failed` | any | finance reviews at once, see "Payments" |
| Ledger | **Ledger reconciliation** report | any row | stop payouts, see "Payments" |
| Database | CPU, connections, free storage, replication | provider defaults plus connections above 80% | scale up; check for long transactions |
| Disk / certificates | provider | 14 days to expiry | renew |

## Common situations

### Events not flowing (no notifications, requests not routed)
The outbox relay delivers events at least once. A failing handler is retried up to 10 times per event, then the event
is left with `attempts = 10` for a person to look at.
`SELECT type, attempts, "createdAt" FROM "OutboxEvent" WHERE "publishedAt" IS NULL ORDER BY "createdAt" LIMIT 20;`
Fix the cause (usually a bad payload or a dependency down), then reset the attempts:
`UPDATE "OutboxEvent" SET attempts = 0 WHERE "publishedAt" IS NULL AND attempts >= 10;`
Handlers are idempotent, so replaying is safe.

### Payments
- A webhook the gateway could not deliver is redelivered by the gateway; do nothing.
- `payment.mismatch` (amount or currency differs from what we asked for): money was **not** captured; contact the
  gateway, do not mark the order paid by hand.
- `payment.unexpected` (a payment arrived for an order that could no longer take it): the money is booked and sent
  back automatically; confirm the gateway refund completed.
- `refund.gateway_failed`: the ledger already shows the refund; retry the refund in the gateway dashboard.
- Run **Reports > Ledger reconciliation** daily. Any row means the books and the payment records disagree.
  Do not "fix" the ledger: it is append-only by design. Raise it, find the cause, correct with a new, reviewed entry.
- Releasing disputed money needs two different administrators (support proposes, finance approves). That is intended.

### Slow
1. `SELECT pid, now() - xact_start AS age, state, left(query, 80) FROM pg_stat_activity WHERE state <> 'idle' ORDER BY age DESC LIMIT 10;`
   Long transactions or `idle in transaction` sessions are the usual cause.
2. Check `AuditInbox` depth and outbox backlog.
3. Check connection count against the pool size (Prisma default is `cpus * 2 + 1` per instance; set
   `connection_limit` in `DATABASE_URL` and keep instances x limit under the database maximum).
4. Compare with the load-test baseline in `load-testing.md`.

### A user says they cannot sign in
Locked after repeated failures (15 minutes), suspended, or not yet verified. Admin console > Users shows the status.

An administrator who has lost their authenticator has no self-service recovery yet. Today the fix is a reviewed,
database-level reset by two people: `UPDATE "User" SET "totpSecret" = NULL, "totpEnabledAt" = NULL WHERE id = '...'`,
after which their next sign-in walks them through enrolling a new authenticator. Build an audited reset action
before launch if administrators will be many.

### Suspected tampering
`GET /api/v1/admin/audit/verify` (Super Administrator or Compliance) walks the hash chain and names the first broken
entry. Treat a failure as a security incident: preserve the database, do not repair in place.

## Access

- Production database access is by break-glass role only, with the reason recorded; no shared passwords.
- Administrator accounts are created by a Super Administrator and always use an authenticator app.
- Every administrator action, report download and configuration change is in the audit trail.
