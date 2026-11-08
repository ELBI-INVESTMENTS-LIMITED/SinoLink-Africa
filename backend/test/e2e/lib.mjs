// Shared helpers for the end-to-end suite. It drives a running API over HTTP and checks results straight in Postgres,
// so it exercises real SQL, real triggers and the real outbox relay, which unit tests with mocks cannot.
//
//   API_URL        default http://localhost:${PORT}/api/v1 (PORT defaults to 3000)
//   DATABASE_URL   used with the local `psql` binary (CI). If E2E_DOCKER_PG is set, `docker exec <name> psql` is used instead.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const backendDir = path.resolve(here, '../..');
const require = createRequire(`${backendDir}/`);
const { hotp, base32Decode, stepOf } = require('./dist/auth/totp.js');

export const ExcelJS = require('exceljs');

export const API = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? '3000'}/api/v1`;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Background work (the outbox relay, the audit writer, the delivery worker) finishes on its own schedule, and slower on a
// busy machine. Wait for the thing to happen, up to a limit, instead of sleeping a fixed time and hoping.
export async function eventually(fn, timeoutMs = 30_000, everyMs = 400) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v || Date.now() >= until) return v;
    await wait(everyMs);
  }
}
export { randomUUID };

const psqlArgs = ['-tA', '-F', '|', '-v', 'ON_ERROR_STOP=1'];
export function sql(q) {
  const opts = { input: q, stdio: ['pipe', 'pipe', 'pipe'] };
  const out = process.env.E2E_DOCKER_PG
    ? execFileSync('docker', ['exec', '-i', process.env.E2E_DOCKER_PG, 'psql', '-U', 'sinolink', '-d', process.env.E2E_DB ?? 'sinolink', ...psqlArgs], opts)
    : execFileSync('psql', [process.env.DATABASE_URL ?? 'postgresql://sinolink:sinolink@localhost:5432/sinolink', ...psqlArgs], opts);
  return out.toString().trim();
}

let failures = 0;
const failed = [];
export const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`);
  if (!ok) {
    failures++;
    failed.push(name);
  }
};
export const summary = () => ({ failures, failed });

export async function call(method, route, { token, body, idem, raw, headers = {} } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (idem) h['idempotency-key'] = randomUUID();
  const res = await fetch(API + route, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

export const get = (route, token) => fetch(API + route, { headers: { authorization: `Bearer ${token}` } });

// Administrators always pass through MFA. A test admin starts without an authenticator, so enrol one and sign in.
export const ADMIN_PASSWORD = 'admin-password-123';
export function ensureAdmin(email, role) {
  try {
    execFileSync('node', ['dist/seed-admin.js'], { cwd: backendDir, env: { ...process.env, SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: ADMIN_PASSWORD }, stdio: 'pipe' });
  } catch (e) {
    throw new Error(`seed-admin failed for ${email} (exit ${e.status}, signal ${e.signal}): ${JSON.stringify(e.stderr?.toString())} ${JSON.stringify(e.stdout?.toString())}`);
  }
  sql(`UPDATE "User" SET role='${role}', "totpSecret"=NULL, "totpEnabledAt"=NULL WHERE email='${email}'`);
}
export async function adminLogin(email) {
  const l = await call('POST', '/auth/login', { body: { identifier: email, password: ADMIN_PASSWORD, device: 'e2e' } });
  if (!l.body.mfaSetupRequired) throw new Error('expected MFA enrolment for ' + email + ': ' + JSON.stringify(l.body));
  const s = await call('POST', '/auth/mfa/setup', { body: { mfaToken: l.body.mfaToken } });
  const r = await call('POST', '/auth/mfa/enable', { body: { mfaToken: l.body.mfaToken, code: hotp(base32Decode(s.body.secret), stepOf()) } });
  if (!r.body.accessToken) throw new Error('MFA enable failed: ' + JSON.stringify(r));
  return r.body.accessToken;
}

export async function waitForApi(timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if ((await fetch(API + '/health')).ok) return;
    } catch {
      /* not up yet */
    }
    await wait(1000);
  }
  throw new Error('API did not become healthy in time');
}
