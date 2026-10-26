// Admin MFA, dispute dual control, refund execution, payouts.
import { adminLogin, call, check, ensureAdmin, eventually, sql } from './lib.mjs';

export default async function run() {
  ensureAdmin('support@e2e.test', 'ADMIN_SUPPORT');
  ensureAdmin('finance@e2e.test', 'ADMIN_FINANCE');
  const support = await adminLogin('support@e2e.test');
  const finance = await adminLogin('finance@e2e.test');
  check('admins signed in with MFA', !!support && !!finance);

  const list = await call('GET', '/admin/disputes?status=OPEN', { token: support });
  check('support lists open disputes', list.status === 200 && list.body.items.length >= 1, JSON.stringify(list.body));
  const d = list.body.items[0];
  const detail = await call('GET', `/admin/disputes/${d.id}`, { token: support });
  check('dispute detail shows frozen escrow and evidence', detail.status === 200 && detail.body.order.escrowFrozen === true && detail.body.evidence.length >= 1, JSON.stringify(detail.body).slice(0, 300));
  const orderId = d.orderId;

  check('finance cannot propose', (await call('POST', `/admin/disputes/${d.id}/decision`, { token: finance, body: { outcome: 'REFUND', note: 'finance trying to decide' } })).status === 403);
  const prop = await call('POST', `/admin/disputes/${d.id}/decision`, { token: support, body: { outcome: 'REFUND', note: 'Tracking shows the parcel was never collected' } });
  check('support proposes refund', prop.status === 201, JSON.stringify(prop.body));
  check('proposal moves no money', sql(`SELECT count(*) FROM "LedgerEntry" WHERE "orderId"='${orderId}' AND memo LIKE 'refund%'`) === '0');
  check('second proposal refused', (await call('POST', `/admin/disputes/${d.id}/decision`, { token: support, body: { outcome: 'RELEASE', note: 'changing my mind now' } })).status === 409);
  check('support cannot approve', (await call('POST', `/admin/release-requests/${prop.body.id}/approve`, { token: support })).status === 403);
  const ok = await call('POST', `/admin/release-requests/${prop.body.id}/approve`, { token: finance });
  check('finance approves and refund executes', ok.status === 200 && ok.body.status === 'REFUNDED', JSON.stringify(ok.body));
  check('approval cannot run twice', (await call('POST', `/admin/release-requests/${prop.body.id}/approve`, { token: finance })).status === 409);
  check('order refunded and unfrozen, dispute resolved', sql(`SELECT o.status||' '||o."escrowFrozen"||' '||d.status FROM "Order" o JOIN "Dispute" d ON d."orderId"=o.id WHERE o.id='${orderId}'`) === 'REFUNDED false RESOLVED');
  const bal = (a) => sql(`SELECT COALESCE(SUM(CASE WHEN side='CREDIT' THEN "amountMinor" ELSE -"amountMinor" END),0) FROM "LedgerEntry" WHERE "orderId"='${orderId}' AND account='${a}'`);
  check('escrow back to zero after refund', bal('ESCROW') === '0', bal('ESCROW'));
  check('gateway net is zero (paid in, paid back)', bal('GATEWAY') === '0', bal('GATEWAY'));
  check('payment marked refunded', sql(`SELECT status FROM "Payment" WHERE "orderId"='${orderId}'`) === 'REFUNDED');

  // payouts from the completed order in e2e.mjs
  const pend = await call('GET', '/admin/payouts?status=PENDING', { token: finance });
  check('finance sees pending payout', pend.status === 200 && pend.body.items.length >= 1 && pend.body.items[0].providerName === 'Shenzhen Solar', JSON.stringify(pend.body).slice(0, 300));
  check('support cannot see payouts', (await call('GET', '/admin/payouts', { token: support })).status === 403);
  const po = pend.body.items[0];
  check('payout needs a reference', (await call('POST', `/admin/payouts/${po.id}/paid`, { token: finance, idem: true, body: { reference: '' } })).status === 400);
  const paid = await call('POST', `/admin/payouts/${po.id}/paid`, { token: finance, idem: true, body: { reference: 'MPESA-E2E-001' } });
  check('mark payout paid', paid.status === 200 && paid.body.status === 'PAID', JSON.stringify(paid.body));
  check('paying twice refused', (await call('POST', `/admin/payouts/${po.id}/paid`, { token: finance, idem: true, body: { reference: 'MPESA-E2E-001' } })).status === 409);
  const pb = sql(`SELECT COALESCE(SUM(CASE WHEN side='CREDIT' THEN "amountMinor" ELSE -"amountMinor" END),0) FROM "LedgerEntry" WHERE "orderId"='${po.orderId}' AND account='PROVIDER_PAYABLE'`);
  check('provider payable cleared by the payout', pb === '0', pb);
  // Audit entries are written by the background chain writer, so wait for them.
  const wanted = ['DISPUTE_DECISION_PROPOSED', 'DISPUTE_RESOLVED', 'PAYOUT_PAID'];
  const logged = () => sql(`SELECT action FROM "AuditLog" WHERE action IN ('${wanted.join("','")}')`).split('\n').filter(Boolean);
  await eventually(() => wanted.every((a) => logged().includes(a)));
  check('audit trail has the actions', wanted.every((a) => logged().includes(a)), `logged=[${logged()}] waiting in inbox=${sql('SELECT count(*) FROM "AuditInbox"')}`);
  ensureAdmin('auditor@e2e.test', 'ADMIN_SUPER');
  const chain = await call('GET', '/admin/audit/verify', { token: await adminLogin('auditor@e2e.test') });
  check('audit hash chain still verifies after all of this', chain.status === 200 && chain.body.ok === true, JSON.stringify(chain.body));

}
