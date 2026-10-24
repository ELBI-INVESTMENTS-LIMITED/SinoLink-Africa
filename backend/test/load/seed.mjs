// Creates accounts for the k6 load test and writes them to users.json (git-ignored).
//   node test/load/seed.mjs [buyers=20]
// Needs a running API and the same psql settings as the e2e suite (DATABASE_URL, or E2E_DOCKER_PG / E2E_DB).
import { writeFileSync } from 'node:fs';
import { call, sql, waitForApi } from '../e2e/lib.mjs';

const N = Number(process.argv[2] ?? 20);
const password = 'load-test-password-1';
const tag = Date.now().toString().slice(-7);

await waitForApi();
sql(`INSERT INTO "Country"(code,name,active) VALUES ('KE','Kenya',true),('CN','China',true) ON CONFLICT DO NOTHING;
INSERT INTO "Currency"(code,name,"minorUnit",active) VALUES ('USD','US Dollar',2,true),('KES','Kenyan Shilling',2,true) ON CONFLICT DO NOTHING;`);

async function account(phone, role, profile) {
  const r = await call('POST', '/auth/register', { body: { phone, password, role, acceptTerms: true } });
  if (r.status >= 300) throw new Error(`register ${phone}: ${JSON.stringify(r.body)}`);
  sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${phone}'`);
  const l = await call('POST', '/auth/login', { body: { identifier: phone, password, device: 'load-seed' } });
  const token = l.body.accessToken;
  await call('PUT', '/profile', { token, body: profile });
  return { phone, token, id: sql(`SELECT id FROM "User" WHERE phone='${phone}'`) };
}

const supplier = await account(`+8613${tag}00`, 'SUPPLIER', { displayName: 'Load Supplier', countryCode: 'CN' });
sql(`INSERT INTO "KycCase"(id,"userId",version,status,"updatedAt") VALUES (gen_random_uuid(),'${supplier.id}',1,'APPROVED',now())`);

const buyers = [];
for (let i = 0; i < N; i++) {
  const b = await account(`+2547${tag}${String(i).padStart(2, '0')}`, 'BUYER_INDIVIDUAL', { displayName: `Load Buyer ${i}`, countryCode: 'KE' });
  await call('POST', '/addresses', { token: b.token, body: { label: 'Home', recipient: 'Load', line1: '1 Test Rd', city: 'Nairobi', countryCode: 'KE' } });
  buyers.push({ identifier: b.phone, password });
}
writeFileSync(new URL('./users.json', import.meta.url), JSON.stringify({ supplierId: supplier.id, buyers }, null, 2));
console.log(`Seeded ${N} buyers and 1 verified supplier -> test/load/users.json`);
