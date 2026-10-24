# Backup and restore

The database holds the ledger, the audit trail and every order. Losing or corrupting it is the worst outcome we can
have, so the restore path is rehearsed, not assumed.

## Objectives (set by the business; confirm before launch)

| | Target | Basis |
|---|---|---|
| Recovery point (data we can lose) | 5 minutes | continuous WAL archiving / point-in-time recovery on the managed database |
| Recovery time (how long we are down) | 1 hour | restore + migrations check + smoke test, measured below |

## What is backed up

The retention figures below are proposals to be confirmed with the client; `infra/terraform` implements them.

| Data | How | Retention |
|---|---|---|
| PostgreSQL | managed daily snapshot + point-in-time recovery (see `infra/terraform`) | 14 days PITR, 35 days snapshots |
| Object storage (KYC documents, photos) | bucket versioning + cross-region replication | versions kept 90 days |
| Redis | not backed up: cache and rate limits only, safe to lose | none |
| Secrets | in the secrets manager, versioned | n/a |

## The drill (run it monthly and before every major release)

`ops/backup-restore-drill.sh` takes a real dump, restores it into a scratch database and verifies the copy.
It checks that every key table has the same row count, the ledger still balances to zero, the audit chain head is
identical, the append-only guards (triggers) survived, and that the restored copy still **rejects** an `UPDATE` on the
ledger and a `DELETE` on the audit log.

```bash
ops/backup-restore-drill.sh                                      # local docker compose database
PG_CONTAINER= PGURL=postgresql://user:pw@host ops/backup-restore-drill.sh   # any Postgres
```

Last result (2026-10-24, development database): dump 1.3 MB in 2.4 s, restore in 5.4 s, 24 of 24 checks passed.
That is a small database; the restore time grows with size, so repeat the drill on staging with production-sized data
and record the figure here.

## Restoring for real

1. Stop writes: scale the API to zero (or put the load balancer in maintenance). Do not let two copies run.
2. Restore to a **new** database instance (point-in-time to just before the incident, or the latest snapshot).
   Never restore over the damaged instance; you may need it for forensics.
3. Run `npx prisma migrate status` against the restored copy. If it is behind, `npx prisma migrate deploy`.
4. Check integrity with the same queries as the drill: ledger sums to zero, `GET /admin/audit/verify` returns `ok`,
   and the **Ledger reconciliation** report is clean.
5. Point the API at the restored instance (change the database secret), start one API instance, run the smoke
   checks in `deploy-and-rollback.md`, then scale up.
6. Payments that arrived during the gap: the gateway will redeliver webhooks it did not get a 200 for; the handler
   is idempotent, so let it. Then run the reconciliation report and compare with the gateway's settlement file.
7. Write the incident up (timeline, data lost, follow-ups) and record the measured recovery time above.

## Things that look like a restore problem but are not

- `AuditInbox` has rows after a restore: normal, the background writer chains them within a second of start-up.
- Presigned download links in old notifications stop working: they expire after minutes by design.
