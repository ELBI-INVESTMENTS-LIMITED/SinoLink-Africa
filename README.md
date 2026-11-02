# SinoLinkAfrica

Digital trade, sourcing and marketplace platform connecting buyers in East and Central Africa with verified China-based sourcing agents, suppliers and logistics partners. Requirements: SLA-SRS-001.

| Folder | What | Stack |
|---|---|---|
| `mobile/` | One Android app, role-based views (Buyer / Agent / Supplier / Logistics) | Flutter, Riverpod, Dio |
| `admin/` | Administrator web dashboard | React, TypeScript, Vite |
| `backend/` | REST API `/api/v1` (modular monolith) | NestJS, Prisma, PostgreSQL, Redis |
| `contracts/` | OpenAPI spec exported from the backend; source of truth for both clients | |

## Run locally

```bash
docker compose up -d                      # postgres, redis, minio
cd backend && cp .env.example .env
npx prisma migrate dev --name init        # first run creates the schema
npm run start:dev                         # http://localhost:3000/api/docs

cd admin && npm run dev                   # proxies /api to :3000

cd mobile
flutter create . --platforms=android      # one-time: generates the android/ folder, keeps lib/
flutter pub get && flutter gen-l10n
flutter run                               # emulator reaches the API at 10.0.2.2:3000
```

OTP codes are printed in the backend log until an SMS/email provider is chosen (OI-06).
Admin accounts are not creatable through the public API (FR-AUTH-08); a seed script for the first Super Administrator is still to be written.

## Shared team database (Render)

The team shares one Postgres, `sinolink-db` on Render, so everyone sees the same data. Ask the project owner for the **External Database URL**; it contains the password, so never commit it or post it in a group chat.

```bash
git pull
cd backend && cp .env.example .env
# edit .env: set DATABASE_URL to the shared URL (add ?sslmode=require if the connection fails)
npm install
npx prisma generate
npm run start:dev
```

Rules for the shared database:

- Use only `npx prisma migrate deploy`. Never run `prisma migrate dev` or `migrate reset` against it; they can wipe everyone's data.
- To change the schema, create the migration on a local database, commit it, and have the owner redeploy `sinolink-api` (it applies migrations on start).
- Everyone edits the same data, so use clearly named test records and do not delete other people's.
- Redis and file storage are not part of the database. Share `REDIS_URL` and the `S3_*` values too if you need queues, sessions and uploads to match; otherwise they stay local.
- The free Render Postgres is deleted 30 days after creation. The owner exports a dump before then: `pg_dump "<url>" > sinolink.sql`.

## Status

Built: auth (register, OTP verify, login with lockout, rotating refresh with reuse detection, sessions), health, admin login and shell, mobile login and role shell.
Next: profiles and KYC, then product requests and quotations.
