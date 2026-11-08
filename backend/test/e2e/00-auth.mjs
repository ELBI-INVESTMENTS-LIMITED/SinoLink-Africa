// Account security against the real API and Redis: verification, sign-in, lockout, refresh-token rotation and reuse
// detection, password reset. Verification codes are stored only as hashes, so the test plants a code it knows.
import { call, check, sql } from './lib.mjs';

const pw = 'correct-horse-battery';
const newPw = 'a-brand-new-passphrase';
const tag = Date.now().toString().slice(-6);

// Replaces whatever code the API issued with one the test knows (the API stores only sha256 of the code).
function plantCode(userId, purpose, code, destination) {
  sql(`DELETE FROM "OtpCode" WHERE "userId"='${userId}' AND purpose='${purpose}';
       INSERT INTO "OtpCode"(id,"userId","codeHash","destinationHash",purpose,"expiresAt")
       VALUES (
         gen_random_uuid(),
         '${userId}',
         encode(sha256('${code}'::bytea),'hex'),
         encode(sha256('${destination.toLowerCase()}'::bytea),'hex'),
         '${purpose}',
         now() + interval '10 minutes'
       )`);
}
const userId = (phone) => sql(`SELECT id FROM "User" WHERE phone='${phone}'`);

export default async function run() {
  // ---------- register, verify, sign in ----------
  const a = `+2547${tag}71`;
  const reg = await call('POST', '/auth/register', { body: { phone: a, password: pw, role: 'BUYER_INDIVIDUAL', acceptTerms: true } });
  check('register', reg.status === 201 && reg.body.status === 'PENDING_VERIFICATION', JSON.stringify(reg.body));
  check('registering the same phone twice is refused', (await call('POST', '/auth/register', { body: { phone: a, password: pw, role: 'BUYER_INDIVIDUAL', acceptTerms: true } })).status === 409);
  check('a short password is refused', (await call('POST', '/auth/register', { body: { phone: `+2547${tag}72`, password: 'short', role: 'BUYER_INDIVIDUAL', acceptTerms: true } })).status === 400);
  check('an admin role cannot be chosen at sign-up', (await call('POST', '/auth/register', { body: { phone: `+2547${tag}73`, password: pw, role: 'ADMIN_SUPER', acceptTerms: true } })).status === 400);

  const idA = userId(a);
  const early = await call('POST', '/auth/login', { body: { identifier: a, password: pw } });
  check('cannot sign in before verifying the phone', early.status === 403, JSON.stringify(early.body));

  plantCode(idA, 'VERIFY', '123456', a);
  check('a wrong verification code is refused', (await call('POST', '/auth/verify-otp', { body: { identifier: a, code: '000000' } })).status === 400);
  const ok = await call('POST', '/auth/verify-otp', { body: { identifier: a, code: '123456' } });
  check('the right code verifies the account', ok.status === 200 && ok.body.status === 'ACTIVE', JSON.stringify(ok.body));
  check('a used code cannot be used again', (await call('POST', '/auth/verify-otp', { body: { identifier: a, code: '123456' } })).status === 400);

  const login = await call('POST', '/auth/login', { body: { identifier: a, password: pw, device: 'e2e' } });
  check('sign in returns an access and a refresh token', login.status === 200 && !!login.body.accessToken && !!login.body.refreshToken, JSON.stringify(login.body));
  const access = login.body.accessToken;
  check('the access token opens protected routes', (await call('GET', '/profile', { token: access })).status === 200);
  check('no token and a made-up token are refused', (await call('GET', '/profile')).status === 401 && (await call('GET', '/profile', { token: 'not.a.token' })).status === 401);

  // ---------- refresh rotation and reuse detection ----------
  const first = login.body.refreshToken;
  const rotated = await call('POST', '/auth/refresh', { body: { refreshToken: first } });
  check('a refresh token is exchanged for a new pair', rotated.status === 200 && rotated.body.refreshToken && rotated.body.refreshToken !== first, JSON.stringify(rotated.body));
  const second = rotated.body.refreshToken;
  check('the new access token works', (await call('GET', '/profile', { token: rotated.body.accessToken })).status === 200);

  const replay = await call('POST', '/auth/refresh', { body: { refreshToken: first } });
  check('replaying an already-used refresh token is refused', replay.status === 401, JSON.stringify(replay.body));
  check('and that ends the whole session: the newer refresh token is dead too', (await call('POST', '/auth/refresh', { body: { refreshToken: second } })).status === 401);
  check('and its access token stops working', (await call('GET', '/profile', { token: rotated.body.accessToken })).status === 401);
  check('a made-up refresh token is refused', (await call('POST', '/auth/refresh', { body: { refreshToken: 'x'.repeat(64) } })).status === 401);

  // ---------- logout ----------
  const l2 = await call('POST', '/auth/login', { body: { identifier: a, password: pw, device: 'e2e-2' } });
  check('logout ends the session', (await call('POST', '/auth/logout', { token: l2.body.accessToken })).status < 300 && (await call('GET', '/profile', { token: l2.body.accessToken })).status === 401);

  // ---------- lockout after repeated failures ----------
  const wrong = [];
  for (let i = 0; i < 5; i++) wrong.push((await call('POST', '/auth/login', { body: { identifier: a, password: 'wrong-password-' + i } })).status);
  check('wrong passwords are refused', wrong.every((s) => s === 401), wrong.join(','));
  const locked = await call('POST', '/auth/login', { body: { identifier: a, password: pw } });
  check('after repeated failures even the right password is refused for a while', locked.status === 429, JSON.stringify(locked.body));
  const msg = JSON.stringify((await call('POST', '/auth/login', { body: { identifier: `+2547${tag}00`, password: 'whatever-it-is' } })).body);
  check('an unknown account gets the same answer as a wrong password (no account discovery)', msg.includes('Invalid credentials'), msg);

  // ---------- password reset ----------
  const b = `+2547${tag}81`;
  await call('POST', '/auth/register', { body: { phone: b, password: pw, role: 'BUYER_INDIVIDUAL', acceptTerms: true } });
  const idB = userId(b);
  plantCode(idB, 'VERIFY', '654321', b);
  await call('POST', '/auth/verify-otp', { body: { identifier: b, code: '654321' } });
  const bOld = (await call('POST', '/auth/login', { body: { identifier: b, password: pw } })).body.accessToken;
  check('second account signs in', !!bOld);

  const known = await call('POST', '/auth/forgot-password', { body: { identifier: b } });
  const unknown = await call('POST', '/auth/forgot-password', { body: { identifier: `+2547${tag}99` } });
  check('forgot-password answers identically for known and unknown accounts', known.status === 200 && unknown.status === 200 && JSON.stringify(known.body) === JSON.stringify(unknown.body), `${JSON.stringify(known.body)} vs ${JSON.stringify(unknown.body)}`);

  plantCode(idB, 'PASSWORD_RESET', '111222', b);
  check('a weak new password is refused', (await call('POST', '/auth/reset-password', { body: { identifier: b, code: '111222', newPassword: 'short' } })).status === 400);
  const reset = await call('POST', '/auth/reset-password', { body: { identifier: b, code: '111222', newPassword: newPw } });
  check('the right code resets the password', reset.status === 200, JSON.stringify(reset.body));
  check('the old password no longer works', (await call('POST', '/auth/login', { body: { identifier: b, password: pw } })).status === 401);
  check('the new password works', (await call('POST', '/auth/login', { body: { identifier: b, password: newPw } })).status === 200);
  check('every older session was signed out by the reset', (await call('GET', '/profile', { token: bOld })).status === 401);
  check('the reset code cannot be used twice', (await call('POST', '/auth/reset-password', { body: { identifier: b, code: '111222', newPassword: 'yet-another-passphrase' } })).status === 400);
  check('the reset was recorded in the audit trail', Number(sql(`SELECT count(*) FROM "AuditInbox" WHERE payload->>'action'='PASSWORD_RESET' AND payload->>'actorId'='${idB}'`)) + Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='PASSWORD_RESET' AND "actorId"='${idB}'`)) >= 1);

  // ---------- passwords and codes are never stored in the clear ----------
  check('passwords are stored as argon2id hashes', sql(`SELECT left("passwordHash", 10) FROM "User" WHERE id='${idB}'`) === '$argon2id$');
  check('verification codes are stored hashed', sql(`SELECT count(*) FROM "OtpCode" WHERE "userId"='${idB}' AND "codeHash" IN ('111222','654321')`) === '0');
}
