# Deploying on Railway

Replaces `render.yaml`. Four services in one Railway project: **api**, **admin**, **Postgres**, **Redis**.
Railway runs the same Docker images as before, always on (no sleeping), so chat sockets and background jobs work unchanged.
Cost: a trial credit, then a paid plan (about $5 a month and up, by usage).

## 1. Create the project
1. railway.com > New Project > Deploy from GitHub repo > `ELBI-INVESTMENTS-LIMITED/SinoLink-Africa` (branch `main`).
2. Railway creates one service. Open it > Settings:
   - Name: `api`
   - Root Directory: `/backend` (it picks up `backend/railway.json`: Dockerfile build, migrations at start, health check)
3. In the project: New > Database > **PostgreSQL**, then New > Database > **Redis**.
4. New > GitHub Repo (same repo) > Settings: Name `admin`, Root Directory `/admin`.

## 2. API variables (api > Variables)
Reference the databases with Railway's variable syntax (pick them from the dropdown if the names differ):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `JWT_ACCESS_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `DELIVERY_CODE_SECRET`, `TOTP_ENC_KEY` | **the same values as on Render** (so signed-in sessions and 2FA keep working), or `openssl rand -hex 32` for a fresh start |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | your Cloudflare R2 values |
| `S3_FORCE_PATH_STYLE` | `false` |
| `BREVO_API_KEY` | a **new** key (the old one was exposed) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | as on Render |
| `DEMO_PAYMENTS` | `true` while only the stub gateway exists |
| `FX_RATES_URL`, `TRANSLATE_URL`, `TRANSLATE_API_KEY` | optional, as before |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | only for a fresh database; remove after the first sign-in |

Then api > Settings > Networking > **Generate Domain**. Note it, for example `sinolink-api-production.up.railway.app`.

## 3. Admin variables (admin > Variables)
| Variable | Value |
|---|---|
| `PORT` | `8080` |
| `API_UPSTREAM` | `<api domain>:443` |
| `API_SCHEME` | `https` |
| `API_HOST` | `<api domain>` |
| `DNS_RESOLVER` | `auto` |

Use the API's public domain (the private `.railway.internal` network is IPv6-only and the nginx resolver has IPv6 off).
Then admin > Settings > Networking > **Generate Domain** (port 8080).

## 4. Move the data from Render (do this soon: Render's free database is deleted 30 days after creation)
Take both connection strings: Render > sinolink-db > External Database URL, and Railway > Postgres > Connect > Public URL.
```
pg_dump --no-owner --no-acl -Fc "<RENDER_EXTERNAL_URL>" -f sinolink.dump
pg_restore --no-owner --no-acl --clean --if-exists -d "<RAILWAY_PUBLIC_URL>" sinolink.dump
```
Do the restore **before** the api's first start, or let the api start first (it applies the migrations) and restore with `--data-only` instead.
Check: `psql "<RAILWAY_PUBLIC_URL>" -c 'select count(*) from "User"'`.
Files are in R2, so they need no move.

## 5. Check
- `https://<api domain>/api/v1/health` returns 200.
- The admin domain signs in and lists data.
- Redeploys happen on every push to `main`.

## 6. Mobile app
Build with the new address and share the APK:
```
flutter build apk --release --obfuscate --split-debug-info=build/symbols --dart-define=API_BASE_URL=https://<api domain>/api/v1
```
The sockets connect to the same host under `/ws`; no other change.

## 7. After the switch
- Set the payment gateway webhook (when one exists) to the new API domain.
- Stop the Render services once everything checks out.
- Rotate the exposed Brevo key and the old database password.
