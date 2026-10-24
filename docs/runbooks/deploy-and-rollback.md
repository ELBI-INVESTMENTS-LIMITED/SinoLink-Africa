# Deploy and roll back

## Pipeline

Every pull request runs (see `.github/workflows/ci.yml`): backend typecheck, build, migrations against a real
Postgres and unit tests; the **end-to-end suite** (a real API against a fresh database: payments, escrow, disputes,
notifications, reviews, reports); admin lint and build; mobile analyze and tests; secret scan; static analysis;
dependency audit; and container builds with a vulnerability scan (critical, fixable findings fail the build).

Merging to `main` is what produces a release candidate. Nothing is deployed from a laptop.

## Releasing the API and admin

1. Tag the commit that passed CI (`vYYYY.MM.DD-n`). Build and push images `sinolink-api` and `sinolink-admin`.
2. **Migrations first, as their own step**, from the new image, before any new instance starts:
   `docker run --rm --env-file <env> sinolink-api:<tag> node_modules/.bin/prisma migrate deploy`
   Migrations must be backward compatible with the *previous* release (add columns and tables, never rename or drop
   in the same release), because old and new instances run side by side during the roll-out.
3. Roll the API one instance at a time behind the load balancer. The health check is `GET /api/v1/health`.
4. Roll the admin image (static files behind nginx).
5. Smoke test (below). If anything is red, roll back.

### Smoke test (5 minutes)

- `GET /api/v1/health` is 200 on every instance.
- Sign in to the admin console (password and authenticator code).
- Dashboard loads; **Reports > Ledger reconciliation** is clean; audit verify returns ok.
- On a test buyer and test provider account: request > quotation > accept works up to the payment screen.
- `SELECT count(*) FROM "AuditInbox"` is near zero and `OutboxEvent` rows with `publishedAt IS NULL` are not piling up.

## Rolling back

| Situation | Action |
|---|---|
| Bad API or admin build, no migration in the release | redeploy the previous image tag |
| Bad build **with** a migration | redeploy the previous image tag. The migration was backward compatible, so the old code still works with the new schema. Fix forward with a new release; do not run a down-migration |
| Data damaged | follow `backup-restore.md` |
| Bad mobile build | halt the staged roll-out in the Play Console; publish the previous bundle as a higher version code |

Prisma migrations have no automatic down step, which is why rule 2 above (backward compatible, additive) matters.

## Configuration that changes behaviour without a release

Stored in the admin console under Configuration (`ConfigSetting`, cached 60 s): `fee.quotation`, `request.expiry`,
`routing.maxProviders`, `escrow.release` (RS-1 or RS-2), `order.autoCompleteDays`, and feature flags `flag.*`.
Every change is audited. Prefer changing these over shipping code for tuning.

## Environment variables

See `backend/.env.example`. In staging and production all of these must be set to long random values, none may be
left at the development default: `JWT_ACCESS_SECRET`, `TOTP_ENC_KEY`, `PAYMENT_WEBHOOK_SECRET`,
`DELIVERY_CODE_SECRET`. The API refuses to start in production without `PAYMENT_WEBHOOK_SECRET`.
Set `TRUST_PROXY` to the number of proxies in front of the API (1 behind a single load balancer), otherwise every user
shares one rate-limit bucket. `THROTTLE_LIMIT` tunes the per-client request budget (default 120 per minute).
