# Load testing

Tool: [k6](https://k6.io). Scripts: `backend/test/load/`.

## Run it

```bash
# 1. API with a high rate limit (so the test measures the app, not the per-client limiter) and a clean database
THROTTLE_LIMIT=100000 PORT=3100 node dist/main.js

# 2. Test accounts: 20 buyers and one verified supplier -> test/load/users.json (git-ignored)
node test/load/seed.mjs 20          # add E2E_DOCKER_PG=<postgres container> for the docker compose database

# 3. Smoke (1 minute at RATE iterations per second); add -e PROFILE=load for the 10-minute ramp
k6 run -e BASE_URL=http://localhost:3100/api/v1 -e RATE=40 test/load/k6-load.js
# or without installing k6:
docker run --rm -v "$PWD:/work" -w /work grafana/k6 run -e BASE_URL=http://host.docker.internal:3100/api/v1 -e RATE=40 test/load/k6-load.js
```

One iteration is, by weight: 65% four reads (notifications, orders, requests, provider profile), 15% light reads,
20% a write pair (create a request, then publish it, which also exercises routing and the audit trail).
A run passes only if all thresholds hold: under 1% failed requests, reads p95 < 500 ms and p99 < 1.5 s,
writes p95 < 1 s and p99 < 2.5 s, plus a p95 line for every endpoint.

## What we measured (2026-10-24, one developer laptop)

One Node process, Postgres and Redis in Docker, k6 in Docker on the same machine. This is a floor, not a forecast:
production hardware and several API instances will do better. Use it to compare before and after a change.

| Run | Load | Reads p95 | Writes p95 | Errors |
|---|---|---|---|---|
| Before the audit change | 40 it/s (~130 req/s) | 429 ms | 1.57 s (threshold failed) | 0 |
| After the audit change | 40 it/s (~130 req/s) | 27 ms | 58 ms | 0 |
| After, pushed to 150 it/s | ~400 req/s | ~0.8 to 1.4 s (thresholds failed) | 2.5 s | 0 |

So one instance on this machine is comfortable to roughly 100 req/s and saturates near 400 req/s without failing
requests. The audit inbox was empty after the 150 it/s run, so the background chain writer kept up.

### The bottleneck this found (fixed)

Every audited write used to take one global Postgres advisory lock **inside the request transaction** and held it until
commit, so the whole platform could do only about 40 audited writes per second, and requests waiting on the lock held
database connections, which also slowed unrelated reads. Audit entries now go to an `AuditInbox` table in the same
transaction (still atomic with the change) and a single background writer links them into the hash chain within about
half a second. Publishing 20 requests at once went from a 408 ms to a 266 ms median, and the load test above shows the rest.

Trade-off to know about: an audit entry is durable immediately but joins the tamper-evident chain up to ~0.5 s later,
and the admin audit search and verify calls flush the inbox first so they never miss a fresh entry.

## Before a release

1. Run the smoke at the expected peak rate on the staging stack (not a laptop) and attach the summary to the release.
2. Run `PROFILE=load` once per release candidate and watch database CPU, connections and `AuditInbox` depth
   (`SELECT count(*) FROM "AuditInbox"` should stay near zero).
3. Never run it against production. The seed script creates accounts and the writes create real requests.
