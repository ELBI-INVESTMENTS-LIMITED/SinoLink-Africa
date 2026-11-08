// Provider verification as compliance staff do it: queue, claim, document viewing, decisions, and what each decision
// unlocks. Documents are rows with a known scan result; no object storage is needed to review them.
import { adminLogin, call, check, ensureAdmin, eventually, sql } from './lib.mjs';

const tag = Date.now().toString().slice(-6);

async function supplier(n) {
  const phone = `+8613${tag}${n}0`;
  await call('POST', '/auth/register', { body: { phone, password: 'correct-horse-battery', role: 'SUPPLIER', acceptTerms: true } });
  sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${phone}'`);
  const login = await call('POST', '/auth/login', { body: { identifier: phone, password: 'correct-horse-battery', device: 'e2e' } });
  const token = login.body.accessToken;
  if (!token) throw new Error(`supplier ${n} could not log in: ${login.status} ${JSON.stringify(login.body)}`);
  const saved = await call('PUT', '/profile', { token, body: { displayName: `KYC Supplier ${n}`, countryCode: 'CN' } });
  if (saved.status !== 200) throw new Error(`supplier ${n} profile was not saved: ${saved.status} ${JSON.stringify(saved.body)}`);
  const id = sql(`SELECT id FROM "User" WHERE phone='${phone}'`);
  return { id, token };
}

function submittedCase(userId, scan) {
  const caseId = sql(`INSERT INTO "KycCase"(id,"userId",version,status,"submittedAt","updatedAt") VALUES (gen_random_uuid(),'${userId}',1,'SUBMITTED',now(),now()) RETURNING id`).split('\n')[0];
  const documentTypes = [
    'BUSINESS_LICENSE',
    'LEGAL_REPRESENTATIVE_ID',
    'PREMISES_PHOTOS',
    'PREMISES_PHOTOS',
    'PREMISES_PHOTOS',
    'COMPANY_BANK_ACCOUNT',
  ];
  const rows = documentTypes
    .map((docType, index) => `(gen_random_uuid(),'${caseId}','${docType}','kyc/${userId}/${caseId}/doc-${index}.pdf','size:10','${scan}')`)
    .join(',');
  const docId = sql(`INSERT INTO "KycDocument"(id,"caseId","docType","storageKey",checksum,"scanStatus") VALUES ${rows} RETURNING id`).split('\n')[0];
  return { caseId, docId };
}

export default async function run() {
  // This scenario runs before the marketplace one, which would otherwise be the first to create the country.
  sql(`INSERT INTO "Country"(code,name,active) VALUES ('CN','China',true) ON CONFLICT DO NOTHING`);
  ensureAdmin('kyca@e2e.test', 'ADMIN_COMPLIANCE');
  ensureAdmin('kycb@e2e.test', 'ADMIN_COMPLIANCE');
  ensureAdmin('kycs@e2e.test', 'ADMIN_SUPPORT');
  const [A, B, S] = [await adminLogin('kyca@e2e.test'), await adminLogin('kycb@e2e.test'), await adminLogin('kycs@e2e.test')];

  const good = await supplier(1);
  const bad = await supplier(2);
  const c1 = submittedCase(good.id, 'CLEAN');
  const c2 = submittedCase(bad.id, 'INFECTED');

  // ---------- who can see the queue ----------
  const queue = await call('GET', '/admin/kyc/cases?limit=100', { token: A });
  check('compliance sees submitted cases in the queue', queue.status === 200 && queue.body.items.some((c) => c.id === c1.caseId) && queue.body.items.some((c) => c.id === c2.caseId), JSON.stringify(queue.body).slice(0, 200));
  check('support staff cannot open the verification queue', (await call('GET', '/admin/kyc/cases', { token: S })).status === 403);
  check('a provider cannot reach the review API', (await call('GET', '/admin/kyc/cases', { token: good.token })).status === 403);

  // ---------- document viewing is audited ----------
  const view = await call('GET', `/admin/kyc/cases/${c1.caseId}/documents/${c1.docId}`, { token: A });
  check('a reviewer can open a document through a short-lived link', view.status === 200 && typeof view.body.url === 'string' && view.body.url.includes('X-Amz-Expires=300'), JSON.stringify(view.body).slice(0, 200));
  check('the case detail never exposes storage keys', !JSON.stringify((await call('GET', `/admin/kyc/cases/${c1.caseId}`, { token: A })).body).includes('storageKey'));
  check('a document from another case cannot be opened through this one', (await call('GET', `/admin/kyc/cases/${c2.caseId}/documents/${c1.docId}`, { token: A })).status === 404);

  // ---------- claiming and deciding ----------
  const claim = await call('POST', `/admin/kyc/cases/${c1.caseId}/claim`, { token: A });
  check('claiming moves the case to under review', claim.status === 200 && claim.body.status === 'UNDER_REVIEW', JSON.stringify(claim.body));
  check('claiming twice is refused', (await call('POST', `/admin/kyc/cases/${c1.caseId}/claim`, { token: B })).status === 409);
  check('another reviewer cannot take over a claimed case', (await call('POST', `/admin/kyc/cases/${c1.caseId}/decision`, { token: B, body: { decision: 'APPROVE', reason: 'I will take this one' } })).status === 409);
  check('a decision needs a real reason', (await call('POST', `/admin/kyc/cases/${c1.caseId}/decision`, { token: A, body: { decision: 'APPROVE', reason: 'ok' } })).status === 400);

  const before = await call('GET', `/providers/${good.id}`, { token: good.token });
  check('before approval the provider has no public page', before.status === 404);
  const approve = await call('POST', `/admin/kyc/cases/${c1.caseId}/decision`, { token: A, body: { decision: 'APPROVE', reason: 'Licence and ID verified against registry' } });
  check('approval is recorded', approve.status === 200 && approve.body.status === 'APPROVED', JSON.stringify(approve.body));
  check('an approved case cannot be decided again', (await call('POST', `/admin/kyc/cases/${c1.caseId}/decision`, { token: A, body: { decision: 'REJECT', reason: 'changed my mind later' } })).status === 409);
  const after = await call('GET', `/providers/${good.id}`, { token: good.token });
  check('after approval the provider appears publicly', after.status === 200 && after.body.displayName === 'KYC Supplier 1', JSON.stringify(after.body));

  // ---------- a file that failed the malware scan blocks approval ----------
  await call('POST', `/admin/kyc/cases/${c2.caseId}/claim`, { token: A });
  const blocked = await call('POST', `/admin/kyc/cases/${c2.caseId}/decision`, { token: A, body: { decision: 'APPROVE', reason: 'Trying to approve it anyway' } });
  check('a case with an infected document cannot be approved', blocked.status === 409 && blocked.body.error.code === 'KYC_DOCUMENTS_NOT_CLEAN', JSON.stringify(blocked.body));
  const info = await call('POST', `/admin/kyc/cases/${c2.caseId}/decision`, { token: A, body: { decision: 'REQUEST_INFO', reason: 'Please upload a clean copy of the licence' } });
  check('asking for more information is allowed', info.status === 200 && info.body.status === 'MORE_INFO_REQUESTED', JSON.stringify(info.body));

  // ---------- consequences: notifications and the audit trail ----------
  // Notifications come from the outbox relay and audit entries from the background chain writer.
  await eventually(() => Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='KYC_REQUEST_INFO' AND "entityId"='${c2.caseId}'`)) === 1 && Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${bad.id}' AND type='kyc.info_requested'`)) === 1);
  check('the approved provider was notified', Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${good.id}' AND type='kyc.approved'`)) === 1);
  check('the provider asked for more information was notified', Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${bad.id}' AND type='kyc.info_requested'`)) === 1);
  const audited = (action) => Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='${action}' AND "entityId" IN ('${c1.caseId}','${c1.docId}','${c2.caseId}')`));
  check('claim, document view and decisions are all in the audit trail', audited('KYC_CASE_CLAIMED') >= 2 && audited('KYC_DOCUMENT_VIEWED') === 1 && audited('KYC_APPROVE') === 1 && audited('KYC_REQUEST_INFO') === 1,
    `claimed=${audited('KYC_CASE_CLAIMED')} viewed=${audited('KYC_DOCUMENT_VIEWED')} approve=${audited('KYC_APPROVE')} info=${audited('KYC_REQUEST_INFO')}`);
  check('the reason given is kept with the decision', sql(`SELECT "decisionReason" FROM "KycCase" WHERE id='${c1.caseId}'`) === 'Licence and ID verified against registry');
}
