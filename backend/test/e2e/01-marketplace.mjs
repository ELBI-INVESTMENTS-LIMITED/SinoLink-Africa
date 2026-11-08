// Registration, KYC, request, routing, quotation, chat, accept, payment webhook, shipping, delivery, completion, dispute freeze.
import { createHmac } from 'node:crypto';
import { call, check, eventually, sql } from './lib.mjs';

export default async function run() {
  const suffix = Date.now().toString().slice(-6);
  const users = { buyer: { phone: `+2547${suffix}1`, role: 'BUYER_INDIVIDUAL' }, supplier: { phone: `+8613${suffix}22`, role: 'SUPPLIER' } };
  const pw = 'correct-horse-battery';

  // --- reference data ---
  sql(`INSERT INTO "Country"(code,name,active) VALUES ('KE','Kenya',true),('CN','China',true) ON CONFLICT DO NOTHING;
  INSERT INTO "Currency"(code,name,"minorUnit",active) VALUES ('USD','US Dollar',2,true),('KES','Kenyan Shilling',2,true) ON CONFLICT DO NOTHING;
  INSERT INTO "FxRate"(id,base,quote,rate,"asOf",source) VALUES (gen_random_uuid(),'USD','KES',130,now() - interval '1 hour','e2e') ON CONFLICT DO NOTHING;`);

  // Consent (privacy law): registration needs an explicit acceptance, and the acceptance is recorded with the account.
  const noConsent = await call('POST', '/auth/register', { body: { phone: '+254799000001', password: pw, role: 'BUYER_INDIVIDUAL' } });
  check('registering without accepting the terms is refused', noConsent.status === 400, JSON.stringify(noConsent.body));
  const declined = await call('POST', '/auth/register', { body: { phone: '+254799000002', password: pw, role: 'BUYER_INDIVIDUAL', acceptTerms: false } });
  check('declining the terms is refused and creates no account', declined.status === 400 && sql(`SELECT count(*) FROM "User" WHERE phone IN ('+254799000001','+254799000002')`) === '0');
  const versions = await call('GET', '/legal/versions');
  check('current legal versions are public', versions.status === 200 && !!versions.body.TERMS && !!versions.body.PRIVACY, JSON.stringify(versions.body));

  for (const [k, u] of Object.entries(users)) {
    const r = await call('POST', '/auth/register', { body: { phone: u.phone, password: pw, role: u.role, acceptTerms: true } });
    check(`register ${k}`, r.status < 300, JSON.stringify(r.body));
    sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${u.phone}'`);
    const l = await call('POST', '/auth/login', { body: { identifier: u.phone, password: pw, device: 'e2e' } });
    check(`login ${k}`, l.status === 200 && l.body.accessToken, JSON.stringify(l.body));
    u.token = l.body.accessToken;
    u.id = sql(`SELECT id FROM "User" WHERE phone='${u.phone}'`);
  }
  const B = users.buyer, S = users.supplier;
  check('registration recorded both acceptances with the current versions', sql(`SELECT string_agg(document||':'||version, ',' ORDER BY document) FROM "ConsentRecord" WHERE "userId"='${B.id}'`) === `PRIVACY:${versions.body.PRIVACY},TERMS:${versions.body.TERMS}`);
  const mine = await call('GET', '/consents', { token: B.token });
  check('my consents list shows nothing pending', mine.status === 200 && mine.body.pending.length === 0 && mine.body.accepted.length === 2, JSON.stringify(mine.body));
  check('only the current version can be accepted', (await call('POST', '/consents', { token: B.token, body: { document: 'TERMS', version: 'old' } })).status === 409);
  check('re-accepting the current version is harmless', (await call('POST', '/consents', { token: B.token, body: { document: 'TERMS', version: versions.body.TERMS } })).status === 204);
  check('consent history cannot be edited', (() => { try { sql(`UPDATE "ConsentRecord" SET version='x'`); return false; } catch { return true; } })());


  // --- profiles, KYC, address ---
  check('buyer profile', (await call('PUT', '/profile', { token: B.token, body: { displayName: 'Amina', countryCode: 'KE', city: 'Nairobi' } })).status === 200);
  check('supplier profile', (await call('PUT', '/profile', { token: S.token, body: { displayName: 'Shenzhen Solar', countryCode: 'CN', businessName: 'SZ Solar Ltd', deliveryCountries: ['KE'] } })).status === 200);
  check('availability', (await call('PUT', '/profile/availability', { token: S.token, body: { availability: 'AVAILABLE' } })).status === 200);
  // Routing sends each request to at most 10 providers chosen among those not away. Park every other provider so
  // this run is deterministic even in a database that already holds providers from earlier runs.
  sql(`UPDATE "Profile" SET availability='AWAY' WHERE "userId" <> '${S.id}' AND "userId" IN (SELECT id FROM "User" WHERE role IN ('AGENT','SUPPLIER'))`);
  check('supplier hidden before KYC', (await call('GET', `/providers/${S.id}`, { token: B.token })).status === 404);
  sql(`INSERT INTO "KycCase"(id,"userId",version,status,"updatedAt") VALUES (gen_random_uuid(),'${S.id}',1,'APPROVED',now())`);
  const pub = await call('GET', `/providers/${S.id}`, { token: B.token });
  check('supplier visible after KYC, no private fields', pub.status === 200 && pub.body.displayName === 'Shenzhen Solar' && !('userId' in pub.body), JSON.stringify(pub.body));
  const addr = await call('POST', '/addresses', { token: B.token, body: { label: 'Home', recipient: 'Amina', line1: '1 Moi Ave', city: 'Nairobi', countryCode: 'KE' } });
  check('address', addr.status === 201, JSON.stringify(addr.body));

  // --- request, routing, quotation ---
  const rq = await call('POST', '/requests', { token: B.token, body: { title: 'Solar panels 400W', description: 'Ten 400W monocrystalline panels', quantity: 10, currency: 'KES', destinationCountry: 'KE', links: ['https://item.taobao.com/x'] } });
  check('create request', rq.status === 201, JSON.stringify(rq.body));
  const reqId = rq.body.id;
  const bad = await call('POST', '/requests', { token: B.token, body: { title: 'x'.repeat(5), description: 'long enough text', quantity: 1, currency: 'KES', destinationCountry: 'KE', links: ['javascript:alert(1)'] } });
  check('unsafe link rejected', bad.status === 400);
  check('publish needs idempotency key', (await call('POST', `/requests/${reqId}/publish`, { token: B.token })).status === 400);
  const pubr = await call('POST', `/requests/${reqId}/publish`, { token: B.token, idem: true });
  check('publish', pubr.status === 200 && pubr.body.status === 'OPEN', JSON.stringify(pubr.body));
  // The outbox relay hands the event to the routing worker within about a second.
  await eventually(async () => (await call('GET', '/inbox', { token: S.token })).body.items?.length >= 1);
  const inbox = await call('GET', '/inbox', { token: S.token });
  check('request routed to supplier inbox', inbox.status === 200 && inbox.body.items?.length === 1, JSON.stringify(inbox.body));
  check('buyer cannot read the inbox', (await call('GET', '/inbox', { token: B.token })).status === 403);
  const item = await call('GET', `/inbox/${reqId}`, { token: S.token });
  check('inbox item hides buyer identity', item.status === 200 && !('buyerId' in item.body), JSON.stringify(item.body).slice(0, 200));

  const quote = await call('POST', `/inbox/${reqId}/quotation`, { token: S.token, idem: true, body: { currency: 'USD', itemMinor: '10000', shippingMinor: '2000', otherMinor: '0', leadTimeDays: 7, validUntil: new Date(Date.now() + 5 * 864e5).toISOString() } });
  check('quotation totals (3% fee, USD->KES)', quote.status === 201 && quote.body.totalMinor === '12360' && quote.body.buyerTotalMinor === '1606800', JSON.stringify(quote.body));
  const cmp = await call('GET', `/requests/${reqId}/quotations`, { token: B.token });
  check('buyer compares quotation', cmp.status === 200 && cmp.body.length === 1 && cmp.body[0].providerName === 'Shenzhen Solar', JSON.stringify(cmp.body));
  const qid = cmp.body[0].id;

  // --- the buyer's other options on a quotation: ask for changes, or turn it down (FR-QUO-05) ---
  const rq3 = await call('POST', '/requests', { token: B.token, body: { title: 'Changes and rejection', description: 'A request used to try asking for changes', quantity: 2, currency: 'USD', destinationCountry: 'KE' } });
  await call('POST', `/requests/${rq3.body.id}/publish`, { token: B.token, idem: true });
  await eventually(async () => (await call('GET', '/inbox', { token: S.token })).body.items?.some((i) => i.requestId === rq3.body.id || i.request?.id === rq3.body.id));
  const quoteBody = { currency: 'USD', itemMinor: '5000', shippingMinor: '1000', otherMinor: '0', leadTimeDays: 10, validUntil: new Date(Date.now() + 5 * 864e5).toISOString() };
  const q3 = await call('POST', `/inbox/${rq3.body.id}/quotation`, { token: S.token, idem: true, body: quoteBody });
  check('provider quotes the extra request', q3.status === 201 && q3.body.version === 1, JSON.stringify(q3.body));
  const q3id = (await call('GET', `/requests/${rq3.body.id}/quotations`, { token: B.token })).body[0].id;
  check('a comment is required to ask for changes', (await call('POST', `/quotations/${q3id}/request-changes`, { token: B.token, idem: true, body: { version: 1, comment: 'x' } })).status === 400);
  check('an individual provider cannot ask for changes on a quotation', (await call('POST', `/quotations/${q3id}/request-changes`, { token: S.token, idem: true, body: { version: 1, comment: 'I should not be able to' } })).status === 403);
  const ask = await call('POST', `/quotations/${q3id}/request-changes`, { token: B.token, idem: true, body: { version: 1, comment: 'Please include a pre-shipment inspection.' } });
  check('the buyer asks for changes', ask.status === 200 && ask.body.status === 'SUBMITTED', JSON.stringify(ask.body));
  const again3 = await call('POST', `/quotations/${q3id}/request-changes`, { token: B.token, idem: true, body: { version: 1, comment: 'Asking a second time' } });
  check('asking twice for the same version is refused', again3.status === 409 && again3.body.error.code === 'CHANGES_ALREADY_REQUESTED', JSON.stringify(again3.body));
  const withAsk = await call('GET', `/requests/${rq3.body.id}/quotations`, { token: B.token });
  check('the comparison shows the open change request', withAsk.body[0].changeRequest?.comment === 'Please include a pre-shipment inspection.', JSON.stringify(withAsk.body[0]));
  const mine3 = await call('GET', '/quotations/mine', { token: S.token });
  const mineQ3 = mine3.body.find((q) => q.id === q3id);
  check('the provider reads the comment on their quotation', mineQ3?.feedback?.[0]?.kind === 'CHANGES_REQUESTED' && mineQ3.feedback[0].comment === 'Please include a pre-shipment inspection.', JSON.stringify(mineQ3?.feedback));
  await eventually(() => Number(sql(`SELECT count(*) FROM "Notification" WHERE type='quotation.changes_requested'`)) >= 1);
  check('the provider was notified of the request', Number(sql(`SELECT count(*) FROM "Notification" WHERE type='quotation.changes_requested'`)) >= 1);
  const revised = await call('POST', `/inbox/${rq3.body.id}/quotation`, { token: S.token, idem: true, body: { ...quoteBody, itemMinor: '5500', note: 'Inspection included' } });
  check('the provider answers with a new version', revised.status === 201 && revised.body.version === 2, JSON.stringify(revised.body));
  const answered = await call('GET', `/requests/${rq3.body.id}/quotations`, { token: B.token });
  check('the change request is closed by the new version', answered.body[0].version === 2 && answered.body[0].changeRequest === null, JSON.stringify(answered.body[0]));
  check('rejecting terms the buyer has not seen is refused', (await call('POST', `/quotations/${q3id}/reject`, { token: B.token, idem: true, body: { version: 1, comment: 'Not what I read' } })).status === 409);
  const rej = await call('POST', `/quotations/${q3id}/reject`, { token: B.token, idem: true, body: { version: 2, comment: 'Lead time is too long for us.' } });
  check('the buyer rejects the quotation with a reason', rej.status === 200 && rej.body.status === 'REJECTED', JSON.stringify(rej.body));
  const afterRej = await call('GET', '/quotations/mine', { token: S.token });
  const rejQ3 = afterRej.body.find((q) => q.id === q3id);
  check('the provider sees it was rejected, and why', rejQ3?.status === 'REJECTED' && rejQ3.feedback?.[0]?.kind === 'REJECTION' && rejQ3.feedback[0].comment === 'Lead time is too long for us.', JSON.stringify(rejQ3));
  check('a rejected quotation cannot be revised', (await call('POST', `/inbox/${rq3.body.id}/quotation`, { token: S.token, idem: true, body: quoteBody })).status === 409);
  check('a rejected quotation cannot be accepted', (await call('POST', `/quotations/${q3id}/accept`, { token: B.token, idem: true, body: { version: 2 } })).status === 409);
  check('a rejected quotation leaves the comparison', (await call('GET', `/requests/${rq3.body.id}/quotations`, { token: B.token })).body.length === 0);

  // --- messaging ---
  const th = await call('POST', '/threads', { token: B.token, body: { requestId: reqId, providerId: S.id } });
  check('open thread', th.status === 200, JSON.stringify(th.body));
  const msg = await call('POST', `/threads/${th.body.id}/messages`, { token: B.token, idem: true, body: { body: 'Can you ship in 7 days?' } });
  check('send message', msg.status === 201 && msg.body.mine === true, JSON.stringify(msg.body));
  const sth = await call('GET', '/threads', { token: S.token });
  check('provider sees unread message', sth.body[0]?.unread === 1, JSON.stringify(sth.body));

  // --- accept -> order ---
  const stale = await call('POST', `/quotations/${qid}/accept`, { token: B.token, idem: true, body: { version: 9 } });
  check('accept with stale version refused', stale.status === 409 && stale.body.error.code === 'QUOTATION_CHANGED', JSON.stringify(stale.body));
  const acc = await call('POST', `/quotations/${qid}/accept`, { token: B.token, idem: true, body: { version: 1 } });
  check('accept creates order', acc.status === 200 && acc.body.status === 'AWAITING_PAYMENT', JSON.stringify(acc.body));
  const orderId = acc.body.id;
  const again = await call('POST', `/quotations/${qid}/accept`, { token: B.token, idem: true, body: { version: 1 } });
  check('second accept refused', again.status === 409, JSON.stringify(again.body));
  const o0 = await call('GET', `/orders/${orderId}`, { token: S.token });
  check('provider sees no address before payment', o0.status === 200 && o0.body.shippingAddress === null, JSON.stringify(o0.body.shippingAddress));

  // --- pay via signed webhook ---
  const pay = await call('POST', `/orders/${orderId}/pay`, { token: B.token, idem: true, body: { addressId: addr.body.id } });
  check('initiate payment', pay.status === 200 && pay.body.amountMinor === '1606800', JSON.stringify(pay.body));
  const gatewayRef = sql(`SELECT "gatewayRef" FROM "Payment" WHERE "orderId"='${orderId}'`);
  const sign = (raw) => createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET ?? 'dev-only-webhook-secret').update(raw).digest('hex');
  const hook = (over = {}) => { const raw = JSON.stringify({ id: 'evt-' + orderId, type: 'payment.succeeded', gatewayRef, amountMinor: '1606800', currency: 'KES', ...over }); return call('POST', '/payments/webhook', { raw, headers: { 'x-signature': sign(raw) } }); };
  const badSig = await call('POST', '/payments/webhook', { raw: '{"id":"x"}', headers: { 'x-signature': 'nope' } });
  check('webhook with bad signature rejected', badSig.status === 401);
  const w1 = await hook();
  check('webhook captures payment', w1.status === 200 && w1.body.result === 'captured', JSON.stringify(w1.body));
  const w2 = await hook();
  check('replayed webhook is a no-op', w2.body.result === 'duplicate', JSON.stringify(w2.body));
  const w3 = await hook({ id: 'evt2-' + orderId });
  check('second success event does not double-capture', w3.body.result === 'ignored', JSON.stringify(w3.body));
  check('ledger: one capture in escrow', sql(`SELECT SUM(CASE WHEN side='CREDIT' THEN "amountMinor" ELSE -"amountMinor" END) FROM "LedgerEntry" WHERE "orderId"='${orderId}' AND account='ESCROW'`) === '1606800');
  const o1 = await call('GET', `/orders/${orderId}`, { token: S.token });
  check('order PAID and provider now sees address', o1.body.status === 'PAID' && o1.body.shippingAddress?.line1 === '1 Moi Ave', JSON.stringify(o1.body).slice(0, 200));

  // --- ship / deliver / complete ---
  check('ship without evidence refused', (await call('POST', `/orders/${orderId}/ship`, { token: S.token, idem: true, body: {} })).status === 422);
  check('buyer cannot ship', (await call('POST', `/orders/${orderId}/ship`, { token: B.token, idem: true, body: { trackingNumber: 'SF123456' } })).status === 403);
  const ship = await call('POST', `/orders/${orderId}/ship`, { token: S.token, idem: true, body: { carrier: 'SF', trackingNumber: 'SF123456' } });
  check('ship with tracking', ship.status === 200 && ship.body.status === 'SHIPPED', JSON.stringify(ship.body));
  check('tracking update', (await call('POST', `/orders/${orderId}/tracking`, { token: S.token, body: { note: 'Left Shenzhen hub', location: 'Shenzhen' } })).status === 204);
  const code = await call('GET', `/orders/${orderId}/delivery-code`, { token: B.token });
  check('buyer reads delivery code', code.status === 200 && /^\d{6}$/.test(code.body.code), JSON.stringify(code.body));
  check('provider cannot read the code', (await call('GET', `/orders/${orderId}/delivery-code`, { token: S.token })).status === 403);
  check('wrong code refused', (await call('POST', `/orders/${orderId}/deliver`, { token: S.token, idem: true, body: { code: code.body.code === '000000' ? '111111' : '000000' } })).status === 422);
  const del = await call('POST', `/orders/${orderId}/deliver`, { token: S.token, idem: true, body: { code: code.body.code } });
  check('deliver with code', del.status === 200 && del.body.status === 'DELIVERED', JSON.stringify(del.body));
  check('provider cannot complete', (await call('POST', `/orders/${orderId}/complete`, { token: S.token, idem: true })).status === 403);
  const done = await call('POST', `/orders/${orderId}/complete`, { token: B.token, idem: true });
  check('buyer completes, escrow released', done.status === 200 && done.body.status === 'COMPLETED', JSON.stringify(done.body));

  // --- money checks straight from the database ---
  const bal = (acct) => sql(`SELECT COALESCE(SUM(CASE WHEN side='CREDIT' THEN "amountMinor" ELSE -"amountMinor" END),0) FROM "LedgerEntry" WHERE "orderId"='${orderId}' AND account='${acct}'`);
  check('escrow nets to zero', bal('ESCROW') === '0', bal('ESCROW'));
  check('platform fee = 3% proportional (46800 KES minor)', bal('PLATFORM_REVENUE') === '46800', bal('PLATFORM_REVENUE'));
  check('provider share = rest', bal('PROVIDER_PAYABLE') === String(1606800 - 46800), bal('PROVIDER_PAYABLE'));
  check('whole ledger balances', sql(`SELECT COALESCE(SUM(CASE WHEN side='DEBIT' THEN "amountMinor" ELSE -"amountMinor" END),0) FROM "LedgerEntry" WHERE "orderId"='${orderId}'`) === '0');
  check('payout row created', sql(`SELECT "amountMinor"||' '||status FROM "Payout" WHERE "orderId"='${orderId}'`) === `${1606800 - 46800} PENDING`);
  check('status history recorded', sql(`SELECT string_agg("toState", '>' ORDER BY "createdAt") FROM "OrderStatusEvent" WHERE "orderId"='${orderId}'`) === 'AWAITING_PAYMENT>PAID>SHIPPED>DELIVERED>COMPLETED');
  check('request closed, quotation accepted', sql(`SELECT r.status||' '||q.status FROM "SourcingRequest" r JOIN "Quotation" q ON q."requestId"=r.id WHERE r.id='${reqId}'`) === 'ACCEPTED ACCEPTED');
  let tamper = ''; try { sql(`UPDATE "Message" SET body='edited'`); } catch (e) { tamper = 'blocked'; }
  check('messages are append-only', tamper === 'blocked');

  // --- dispute path on a second order ---
  const rq2 = await call('POST', '/requests', { token: B.token, body: { title: 'Dispute test item', description: 'second order for dispute path', quantity: 1, currency: 'USD', destinationCountry: 'KE' } });
  await call('POST', `/requests/${rq2.body.id}/publish`, { token: B.token, idem: true });
  await eventually(async () => (await call('GET', '/inbox', { token: S.token })).body.items?.some((i) => i.requestId === rq2.body.id));
  const q2 = await call('POST', `/inbox/${rq2.body.id}/quotation`, { token: S.token, idem: true, body: { currency: 'USD', itemMinor: '5000', shippingMinor: '0', otherMinor: '0', leadTimeDays: 3, validUntil: new Date(Date.now() + 864e5).toISOString() } });
  const acc2 = await call('POST', `/quotations/${q2.body.id}/accept`, { token: B.token, idem: true, body: { version: 1 } });
  const o2 = acc2.body.id;
  await call('POST', `/orders/${o2}/pay`, { token: B.token, idem: true, body: { addressId: addr.body.id } });
  const ref2 = sql(`SELECT "gatewayRef" FROM "Payment" WHERE "orderId"='${o2}'`);
  const raw2 = JSON.stringify({ id: 'evt-' + o2, type: 'payment.succeeded', gatewayRef: ref2, amountMinor: '5150', currency: 'USD' });
  check('second order paid', (await call('POST', '/payments/webhook', { raw: raw2, headers: { 'x-signature': sign(raw2) } })).body.result === 'captured');
  await call('POST', `/orders/${o2}/ship`, { token: S.token, idem: true, body: { trackingNumber: 'SF999999' } });
  const dsp = await call('POST', `/orders/${o2}/dispute`, { token: B.token, idem: true, body: { reason: 'Parcel never arrived at the address' } });
  check('open dispute', dsp.status === 201, JSON.stringify(dsp.body));
  check('escrow frozen on dispute', sql(`SELECT "escrowFrozen"||' '||status FROM "Order" WHERE id='${o2}'`) === 'true DISPUTED');
  check('frozen order cannot be completed', (await call('POST', `/orders/${o2}/complete`, { token: B.token, idem: true })).status === 409);
  // The dispute is decided and approved by admins in the next scenario.
}
