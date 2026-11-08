// Dispute responses with photos, the shipment timeline, and the logistics partner flow: lanes, shipment request, quotes,
// assignment, tracking by the assigned partner, delivery. Builds its own orders so it does not depend on earlier scenarios.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { adminLogin, call, check, ensureAdmin, eventually, sql } from './lib.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const pw = 'correct-horse-battery';

// Asks for an upload link, then really uploads a tiny PNG to it. Returns the key the API will accept.
// Files can only be stored and read back when the API runs with STORAGE_DRIVER=local; against S3 (as in CI, which has no
// bucket) the link is still issued but nothing is uploaded, and the steps that need a stored photo are left out.
async function uploadPhoto(token, route) {
  const r = await call('POST', route, { token, body: { contentType: 'image/png', sizeBytes: PNG.length } });
  if (r.status !== 200 && r.status !== 201) return { status: r.status, body: r.body };
  if (!String(r.body.upload.url).includes('/dev-storage/')) return { status: r.status, key: r.body.key, uploaded: false, local: false };
  const form = new FormData();
  for (const [k, v] of Object.entries(r.body.upload.fields)) form.append(k, v);
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'a.png');
  const up = await fetch(r.body.upload.url, { method: 'POST', body: form });
  return { status: r.status, key: r.body.key, uploaded: up.ok, uploadStatus: up.status };
}

export default async function run() {
  const suffix = Date.now().toString().slice(-6);

  sql(`INSERT INTO "Country"(code,name,active) VALUES ('KE','Kenya',true),('CN','China',true),('UG','Uganda',true) ON CONFLICT DO NOTHING;
  INSERT INTO "Currency"(code,name,"minorUnit",active) VALUES ('USD','US Dollar',2,true),('KES','Kenyan Shilling',2,true) ON CONFLICT DO NOTHING;
  INSERT INTO "FxRate"(id,base,quote,rate,"asOf",source) VALUES (gen_random_uuid(),'USD','KES',130,now() - interval '1 hour','e2e') ON CONFLICT DO NOTHING;`);

  const person = async (key, phone, role, profile) => {
    const reg = await call('POST', '/auth/register', { body: { phone, password: pw, role, acceptTerms: true } });
    sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${phone}'`);
    const l = await call('POST', '/auth/login', { body: { identifier: phone, password: pw, device: 'e2e' } });
    const id = sql(`SELECT id FROM "User" WHERE phone='${phone}'`);
    const p = await call('PUT', '/profile', { token: l.body.accessToken, body: profile });
    check(`${key} registered, signed in and has a profile`, reg.status < 300 && !!l.body.accessToken && p.status === 200, JSON.stringify([reg.body, l.body, p.body]).slice(0, 300));
    return { key, id, phone, token: l.body.accessToken };
  };
  const approve = (u) => sql(`INSERT INTO "KycCase"(id,"userId",version,status,"updatedAt") VALUES (gen_random_uuid(),'${u.id}',1,'APPROVED',now())`);

  const B = await person('buyer', `+2547${suffix}81`, 'BUYER_INDIVIDUAL', { displayName: 'Amina', countryCode: 'KE', city: 'Nairobi' });
  const S = await person('supplier', `+8613${suffix}81`, 'SUPPLIER', { displayName: 'Shenzhen Lamps', countryCode: 'CN', businessName: 'SZ Lamps Ltd' });
  const L1 = await person('logistics one', `+8613${suffix}82`, 'LOGISTICS', { displayName: 'Mombasa Freight', countryCode: 'KE' });
  const L2 = await person('logistics two (other lane)', `+8613${suffix}83`, 'LOGISTICS', { displayName: 'Kampala Cargo', countryCode: 'UG' });
  const L3 = await person('logistics three (not verified)', `+8613${suffix}84`, 'LOGISTICS', { displayName: 'Unverified Haulage', countryCode: 'KE' });
  const L4 = await person('logistics four (same lane)', `+8613${suffix}85`, 'LOGISTICS', { displayName: 'Nairobi Express', countryCode: 'KE' });
  for (const u of [S, L1, L2, L4]) approve(u);
  // Routing offers a request to at most 10 available providers; park everyone else so this run is deterministic.
  sql(`UPDATE "Profile" SET availability='AWAY' WHERE "userId" <> '${S.id}' AND "userId" IN (SELECT id FROM "User" WHERE role IN ('AGENT','SUPPLIER'))`);

  // ---------- logistics profile (FR-PRF-05) ----------
  const profile = (u, extra) => call('PUT', '/profile', { token: u.token, body: { displayName: u.key, countryCode: 'KE', ...extra } });
  const lanesOk = await profile(L1, { displayName: 'Mombasa Freight', serviceLanes: [' cn-ke ', 'CN-KE', 'CN-UG'], transportModes: ['SEA', 'AIR'], contactPerson: 'Wanjiru', transitTimes: 'Sea 30 days, air 5 days' });
  check('a logistics partner saves lanes, modes, contact and transit times (cleaned and de-duplicated)', lanesOk.status === 200 && JSON.stringify(lanesOk.body.serviceLanes) === '["CN-KE","CN-UG"]' && lanesOk.body.contactPerson === 'Wanjiru', JSON.stringify(lanesOk.body));
  check('something that is not a lane is refused', (await profile(L1, { displayName: 'Mombasa Freight', serviceLanes: ['China-Kenya'] })).status === 400);
  check('a lane in an unsupported country is refused', (await profile(L1, { displayName: 'Mombasa Freight', serviceLanes: ['CN-ZZ'] })).status === 400);
  check('a supplier cannot set lanes', (await profile(S, { displayName: 'SZ', countryCode: 'CN', serviceLanes: ['CN-KE'] })).status === 400);
  check('saving a profile without lanes leaves them alone', JSON.stringify((await profile(L1, { displayName: 'Mombasa Freight' })).body.serviceLanes) === '["CN-KE","CN-UG"]');
  await profile(L2, { displayName: 'Kampala Cargo', countryCode: 'UG', serviceLanes: ['CN-UG'], transportModes: ['ROAD'] });
  await profile(L3, { displayName: 'Unverified Haulage', serviceLanes: ['CN-KE'] });
  await profile(L4, { displayName: 'Nairobi Express', serviceLanes: ['CN-KE'], transportModes: ['SEA'] });
  const pub = await call('GET', `/providers/${L1.id}`, { token: B.token });
  check('an approved partner\'s lanes are public, their contact person is not', pub.status === 200 && JSON.stringify(pub.body.serviceLanes) === '["CN-KE","CN-UG"]' && !('contactPerson' in pub.body), JSON.stringify(pub.body));

  // ---------- helper: an order taken to PAID ----------
  const addr = await call('POST', '/addresses', { token: B.token, body: { label: 'Home', recipient: 'Amina', line1: '1 Moi Ave', city: 'Nairobi', countryCode: 'KE' } });
  const sign = (raw) => createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET ?? 'dev-only-webhook-secret').update(raw).digest('hex');
  async function order(title, { pay = true } = {}) {
    const rq = await call('POST', '/requests', { token: B.token, body: { title, description: `${title} for the logistics scenario`, quantity: 5, currency: 'USD', destinationCountry: 'KE' } });
    await call('POST', `/requests/${rq.body.id}/publish`, { token: B.token, idem: true });
    await eventually(async () => (await call('GET', '/inbox', { token: S.token })).body.items?.some((i) => i.requestId === rq.body.id));
    const q = await call('POST', `/inbox/${rq.body.id}/quotation`, { token: S.token, idem: true, body: { currency: 'USD', itemMinor: '5000', shippingMinor: '0', otherMinor: '0', leadTimeDays: 3, validUntil: new Date(Date.now() + 864e5).toISOString() } });
    const acc = await call('POST', `/quotations/${q.body.id}/accept`, { token: B.token, idem: true, body: { version: 1 } });
    const id = acc.body.id;
    if (pay) {
      const payment = await call('POST', `/orders/${id}/pay`, {
  token: B.token,
  idem: true,
  body: { addressId: addr.body.id },
});

if (payment.status !== 200) {
  throw new Error('payment initiation failed: ' + JSON.stringify(payment.body));
}

const ref = sql(`SELECT "gatewayRef" FROM "Payment" WHERE "orderId"='${id}'`);

if (!ref || !ref.startsWith('stub_')) {
  throw new Error(`payment gateway reference missing or invalid for order ${id}: ${JSON.stringify(ref)}`);
}

const raw = JSON.stringify({
  id: 'evt-' + id,
  type: 'payment.succeeded',
  gatewayRef: ref,
  amountMinor: '5150',
  currency: 'USD',
});
      const w = await call('POST', '/payments/webhook', { raw, headers: { 'x-signature': sign(raw) } });
      if (w.body.result !== 'captured') throw new Error('payment not captured: ' + JSON.stringify(w.body));
    }
    return id;
  }

  const O1 = await order('Solar lanterns for shipping');
  check('the order for shipping is paid', sql(`SELECT status FROM "Order" WHERE id='${O1}'`) === 'PAID');

  // ---------- shipment request (FR-LOG-04) ----------
  const unpaid = await order('Unpaid lanterns', { pay: false });
  const body = { originCountry: 'cn', destinationCountry: 'ke', mode: 'SEA', packages: 3, weightKg: 12.5, volumeCbm: 0.08, readyDate: new Date(Date.now() + 5 * 864e5).toISOString(), notes: 'Fragile lanterns' };
  check('a request cannot be made on an unpaid order', (await call('POST', `/orders/${unpaid}/shipment-request`, { token: S.token, idem: true, body })).status === 409);
  check('the buyer cannot make one', (await call('POST', `/orders/${O1}/shipment-request`, { token: B.token, idem: true, body })).status === 403);
  check('a logistics partner cannot make one', (await call('POST', `/orders/${O1}/shipment-request`, { token: L1.token, idem: true, body })).status === 403);
  check('origin and destination must differ', (await call('POST', `/orders/${O1}/shipment-request`, { token: S.token, idem: true, body: { ...body, destinationCountry: 'CN' } })).status === 400);
  check('countries must be supported', (await call('POST', `/orders/${O1}/shipment-request`, { token: S.token, idem: true, body: { ...body, destinationCountry: 'ZZ' } })).status === 400);
  const made = await call('POST', `/orders/${O1}/shipment-request`, { token: S.token, idem: true, body });
  check('the provider posts a shipment request on the paid order', made.status === 201 && made.body.status === 'OPEN' && made.body.originCountry === 'CN', JSON.stringify(made.body));
  const R = made.body.id;
  check('a second request on the same order is refused', (await call('POST', `/orders/${O1}/shipment-request`, { token: S.token, idem: true, body })).status === 409);
  check('the provider sees no quotes yet', (await call('GET', `/orders/${O1}/shipment-request`, { token: S.token })).body.request?.quotes?.length === 0);
  check('the buyer cannot read the request or its quotes', (await call('GET', `/orders/${O1}/shipment-request`, { token: B.token })).status === 403);

  // ---------- who sees it ----------
  const seen = (u) => call('GET', '/logistics/requests', { token: u.token });
  const s1 = await seen(L1);
  check('a partner on the lane sees the request, with the cargo', s1.status === 200 && s1.body.items.some((r) => r.id === R && r.packages === 3 && r.weightKg === '12.5' && r.mode === 'SEA'), JSON.stringify(s1.body).slice(0, 300));
  check('the partner is not told the order, the buyer or the address', !s1.body.items.some((r) => 'orderId' in r || 'createdBy' in r || 'shippingAddress' in r));
  check('a partner on another lane does not see it', !(await seen(L2)).body.items.some((r) => r.id === R));
  check('a partner who does not offer sea freight does not see a sea request', !(await call('GET', '/logistics/requests', { token: L2.token })).body.items.some((r) => r.id === R));
  const s3 = await seen(L3);
  check('a partner who is not verified is refused', s3.status === 403 && s3.body.error?.code === 'KYC_REQUIRED', JSON.stringify(s3.body));
  check('a supplier cannot use the partner list', (await seen(S)).status === 403);
  check('the buyer cannot use the partner list', (await seen(B)).status === 403);
  check('a partner opens a request on their lane', (await call('GET', `/logistics/requests/${R}`, { token: L1.token })).status === 200);
  check('a partner cannot open a request off their lane', (await call('GET', `/logistics/requests/${R}`, { token: L2.token })).status === 404);

  // ---------- quotes ----------
  const quote = { amountMinor: '45000', currency: 'USD', transitDays: 30, note: 'Weekly sailing from Shenzhen' };
  check('a partner off the lane cannot quote', (await call('POST', `/logistics/requests/${R}/quote`, { token: L2.token, idem: true, body: quote })).status === 404);
  check('an unverified partner cannot quote', (await call('POST', `/logistics/requests/${R}/quote`, { token: L3.token, idem: true, body: quote })).status === 403);
  check('a zero price is refused', (await call('POST', `/logistics/requests/${R}/quote`, { token: L1.token, idem: true, body: { ...quote, amountMinor: '0' } })).status === 400);
  check('an unknown currency is refused', (await call('POST', `/logistics/requests/${R}/quote`, { token: L1.token, idem: true, body: { ...quote, currency: 'XYZ' } })).status === 400);
  check('amounts must be whole minor units, as digits', (await call('POST', `/logistics/requests/${R}/quote`, { token: L1.token, idem: true, body: { ...quote, amountMinor: '450.00' } })).status === 400);
  const q1 = await call('POST', `/logistics/requests/${R}/quote`, { token: L1.token, idem: true, body: quote });
  check('a partner on the lane quotes', q1.status === 200 && q1.body.status === 'SUBMITTED', JSON.stringify(q1.body));
  const q1b = await call('POST', `/logistics/requests/${R}/quote`, { token: L1.token, idem: true, body: { ...quote, amountMinor: '42000', transitDays: 28 } });
  check('the same partner revises their quote instead of adding another', q1b.status === 200 && sql(`SELECT count(*) FROM "ShipmentQuote" WHERE "requestId"='${R}' AND "partnerId"='${L1.id}'`) === '1' && sql(`SELECT "amountMinor" FROM "ShipmentQuote" WHERE "requestId"='${R}' AND "partnerId"='${L1.id}'`) === '42000');
  const q4 = await call('POST', `/logistics/requests/${R}/quote`, { token: L4.token, idem: true, body: { ...quote, amountMinor: '39000', transitDays: 35 } });
  check('a second partner on the lane quotes too', q4.status === 200, JSON.stringify(q4.body));
  const mine = await call('GET', `/logistics/requests/${R}`, { token: L1.token });
  check('the partner sees their own quote on the request', mine.body.myQuote?.amountMinor === '42000' && mine.body.myQuote?.transitDays === 28, JSON.stringify(mine.body));
  const compare = await call('GET', `/orders/${O1}/shipment-request`, { token: S.token });
  const names = compare.body.request?.quotes?.map((q) => q.partnerName).sort();
  check('the provider compares both quotes, with the partners\' names', JSON.stringify(names) === '["Mombasa Freight","Nairobi Express"]', JSON.stringify(compare.body.request?.quotes));
  await eventually(() => Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${S.id}' AND type='shipment.quote'`)) >= 1);
  check('the provider was notified of the quotes', Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${S.id}' AND type='shipment.quote'`)) >= 1);
  const wd = await call('POST', `/logistics/requests/${R}/quote/withdraw`, { token: L4.token });
  check('a partner withdraws their quote', wd.status === 200 && (await call('GET', `/orders/${O1}/shipment-request`, { token: S.token })).body.request.quotes.length === 1);
  const q4again = await call('POST', `/logistics/requests/${R}/quote`, { token: L4.token, idem: true, body: { ...quote, amountMinor: '39000', transitDays: 35 } });
  check('a withdrawn quote can be sent again', q4again.status === 200);

  // ---------- assignment ----------
  const quoteIds = Object.fromEntries((await call('GET', `/orders/${O1}/shipment-request`, { token: S.token })).body.request.quotes.map((q) => [q.partnerName, q.id]));
  check('another provider-side user cannot assign', (await call('POST', `/shipment-requests/${R}/accept`, { token: B.token, idem: true, body: { quoteId: quoteIds['Mombasa Freight'] } })).status === 403);
  check('a partner cannot assign themselves', (await call('POST', `/shipment-requests/${R}/accept`, { token: L1.token, idem: true, body: { quoteId: quoteIds['Mombasa Freight'] } })).status === 403);
  const acc = await call('POST', `/shipment-requests/${R}/accept`, { token: S.token, idem: true, body: { quoteId: quoteIds['Mombasa Freight'] } });
  check('the provider chooses a partner', acc.status === 200 && acc.body.partnerId === L1.id, JSON.stringify(acc.body));
  check('the chosen quote is accepted and the other is rejected', sql(`SELECT string_agg(status, ',' ORDER BY status) FROM "ShipmentQuote" WHERE "requestId"='${R}'`) === 'ACCEPTED,REJECTED');
  check('choosing again is refused', (await call('POST', `/shipment-requests/${R}/accept`, { token: S.token, idem: true, body: { quoteId: quoteIds['Nairobi Express'] } })).status === 409);
  check('the other partner can no longer quote', (await call('POST', `/logistics/requests/${R}/quote`, { token: L4.token, idem: true, body: quote })).status === 404);
  await eventually(() => Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${L1.id}' AND type='shipment.assigned'`)) >= 1);
  check('the chosen partner was notified', Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${L1.id}' AND type='shipment.assigned'`)) >= 1);
  check('the request is no longer offered to other partners', !(await seen(L4)).body.items.some((r) => r.id === R));

  // ---------- the assigned partner's job, before shipping ----------
  const jobs = await call('GET', '/logistics/jobs', { token: L1.token });
  const job = jobs.body.items?.find((j) => j.orderId === O1);
  check('the chosen partner has the job, with where the goods go', !!job && job.orderStatus === 'PAID' && job.deliverTo?.line1 === '1 Moi Ave' && job.shipment === null, JSON.stringify(jobs.body).slice(0, 400));
  check('another partner has no jobs on this order', !(await call('GET', '/logistics/jobs', { token: L4.token })).body.items.some((j) => j.orderId === O1));
  check('another partner cannot open the job', (await call('GET', `/logistics/jobs/${O1}`, { token: L4.token })).status === 404);
  check('tracking is refused until the goods are shipped', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Too early to track', status: 'IN_TRANSIT' } })).status === 409);

  // ---------- shipping creates the shipment record (FR-LOG-01) ----------
  check('a partner cannot ship the order', (await call('POST', `/orders/${O1}/ship`, { token: L1.token, idem: true, body: { trackingNumber: 'MF-0001' } })).status === 403);
  check('arrival before departure is refused', (await call('POST', `/orders/${O1}/ship`, { token: S.token, idem: true, body: { trackingNumber: 'MF-0001', etd: '2026-12-10', eta: '2026-12-01' } })).status === 400);
  const ship = await call('POST', `/orders/${O1}/ship`, { token: S.token, idem: true, body: { carrier: 'Mombasa Freight', trackingNumber: 'MF-0001', mode: 'SEA', packages: 3, weightKg: 12.5, volumeCbm: 0.08, etd: '2026-12-01', eta: '2026-12-31', note: 'Handed to the carrier' } });
  check('the provider marks the order shipped with the shipment details', ship.status === 200 && ship.body.status === 'SHIPPED', JSON.stringify(ship.body));
  check('the shipment record keeps the details and the assigned partner', sql(`SELECT carrier||' '||mode||' '||packages||' '||"weightKg"::text||' '||("logisticsPartnerId"='${L1.id}')::text||' '||status FROM "Shipment" WHERE "orderId"='${O1}'`) === 'Mombasa Freight SEA 3 12.50 true SHIPPED');
  check('a shipment request cannot be cancelled once shipped', (await call('POST', `/shipment-requests/${R}/cancel`, { token: S.token })).status === 409);

  // ---------- tracking by the assigned partner (FR-LOG-02) ----------
  check('a partner who was not chosen cannot post tracking', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L4.token, body: { note: 'Not my shipment', status: 'IN_TRANSIT' } })).status === 404);
  check('a tracking note is required', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'x', status: 'IN_TRANSIT' } })).status === 400);
  check('only the manual steps can be posted', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Trying to deliver', status: 'DELIVERED' } })).status === 400);
  const t1 = await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Loaded on the vessel', location: 'Shenzhen', status: 'IN_TRANSIT' } });
  check('the partner posts the first step', t1.status === 204, JSON.stringify(t1.body));
  const photo = await uploadPhoto(L1.token, `/logistics/jobs/${O1}/evidence/upload-url`);
  const hasPhoto = photo.uploaded === true;
  check('the partner gets an upload link for a waybill photo, and uploads it where files are stored locally', photo.key?.startsWith(`orders/${O1}/`) && (hasPhoto || photo.local === false), JSON.stringify(photo));
  const t2 = await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Held for inspection', location: 'Mombasa', status: 'CUSTOMS', ...(hasPhoto ? { evidenceKey: photo.key } : {}) } });
  check('the partner posts a customs step with the photo', t2.status === 204, JSON.stringify(t2.body));
  check('a shipment never goes back to an earlier step', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Back at sea again', status: 'IN_TRANSIT' } })).status === 409);
  check('a photo from another order is refused', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'Wrong photo here', status: 'CUSTOMS', evidenceKey: 'orders/other/a.png' } })).status === 400);
  check('the provider can post a step too', (await call('POST', `/orders/${O1}/tracking`, { token: S.token, body: { note: 'Out with the courier', location: 'Nairobi', status: 'OUT_FOR_DELIVERY' } })).status === 204);
  await eventually(() => Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${B.id}' AND type='order.tracking'`)) >= 3);
  check('the buyer was notified of each step', Number(sql(`SELECT count(*) FROM "Notification" WHERE "userId"='${B.id}' AND type='order.tracking'`)) >= 3);

  // ---------- what the buyer sees (FR-LOG-03) ----------
  const view = await call('GET', `/orders/${O1}`, { token: B.token });
  const sh = view.body.shipment;
  check('the buyer sees the shipment with carrier, reference and status', sh?.carrier === 'Mombasa Freight' && sh.trackingRef === 'MF-0001' && sh.mode === 'SEA' && sh.status === 'OUT_FOR_DELIVERY', JSON.stringify(sh).slice(0, 300));
  check('the timeline runs oldest first, step by step', sh?.events.map((e) => e.status).join('>') === 'SHIPPED>IN_TRANSIT>CUSTOMS>OUT_FOR_DELIVERY', sh?.events.map((e) => e.status).join('>'));
  const withPhoto = sh?.events.find((e) => e.status === 'CUSTOMS');
  check('a step carries its place and note, and a photo link when it has a photo', withPhoto?.locationText === 'Mombasa' && withPhoto.note === 'Held for inspection' && (hasPhoto ? typeof withPhoto.photoUrl === 'string' : withPhoto.photoUrl === null) && !('storageKey' in withPhoto), JSON.stringify(withPhoto));
  if (hasPhoto) check('the photo link serves the picture', (await fetch(withPhoto.photoUrl)).status === 200);
  check('the partner\'s steps are recorded as theirs', sql(`SELECT count(*) FROM "ShipmentEvent" WHERE "createdBy"='${L1.id}'`) === '2');
  const jobAfter = await call('GET', `/logistics/jobs/${O1}`, { token: L1.token });
  check('the partner sees the same timeline on their job', jobAfter.body.shipment?.events.length === 4 && jobAfter.body.orderStatus === 'SHIPPED', JSON.stringify(jobAfter.body).slice(0, 200));

  // ---------- delivery closes the timeline ----------
  const code = await call('GET', `/orders/${O1}/delivery-code`, { token: B.token });
  check('the partner cannot confirm delivery', (await call('POST', `/orders/${O1}/deliver`, { token: L1.token, idem: true, body: { code: code.body.code } })).status === 403);
  const del = await call('POST', `/orders/${O1}/deliver`, { token: S.token, idem: true, body: { code: code.body.code } });
  check('delivery is confirmed with the buyer\'s code', del.status === 200 && del.body.status === 'DELIVERED', JSON.stringify(del.body));
  check('the timeline ends with a delivered step and the shipment is delivered', sql(`SELECT string_agg(e.status, '>' ORDER BY e."createdAt") || ' ' || s.status FROM "ShipmentEvent" e JOIN "Shipment" s ON s.id=e."shipmentId" WHERE s."orderId"='${O1}' GROUP BY s.status`) === 'SHIPPED>IN_TRANSIT>CUSTOMS>OUT_FOR_DELIVERY>DELIVERED DELIVERED');
  check('tracking is closed after delivery', (await call('POST', `/logistics/jobs/${O1}/tracking`, { token: L1.token, body: { note: 'One more update', status: 'CUSTOMS' } })).status === 409);
  check('the buyer completes the order', (await call('POST', `/orders/${O1}/complete`, { token: B.token, idem: true })).body.status === 'COMPLETED');

  // ---------- a request can be cancelled and made again, until the goods ship ----------
  const O2 = await order('Lanterns, second shipment');
  const r2 = await call('POST', `/orders/${O2}/shipment-request`, { token: S.token, idem: true, body });
  check('a second order has its own request', r2.status === 201);
  await call('POST', `/logistics/requests/${r2.body.id}/quote`, { token: L1.token, idem: true, body: quote });
  check('a request is cancelled before shipping', (await call('POST', `/shipment-requests/${r2.body.id}/cancel`, { token: S.token })).body.status === 'CANCELLED');
  check('cancelling rejects the quotes and removes the request from partners', sql(`SELECT status FROM "ShipmentQuote" WHERE "requestId"='${r2.body.id}'`) === 'REJECTED' && !(await seen(L1)).body.items.some((r) => r.id === r2.body.id));
  check('after cancelling, a new request can be made', (await call('POST', `/orders/${O2}/shipment-request`, { token: S.token, idem: true, body: { ...body, destinationCountry: 'UG', mode: 'ROAD' } })).status === 201);

  // ---------- disputes: category, responses, photos (FR-DSP-01) ----------
  const O3 = await order('Lanterns, disputed');
  await call('POST', `/orders/${O3}/ship`, { token: S.token, idem: true, body: { trackingNumber: 'MF-0003' } });
  check('a dispute needs a reason of some length', (await call('POST', `/orders/${O3}/dispute`, { token: B.token, idem: true, body: { reason: 'short' } })).status === 400);
  check('an unknown category is refused', (await call('POST', `/orders/${O3}/dispute`, { token: B.token, idem: true, body: { reason: 'Parcel arrived crushed', category: 'MADE_UP' } })).status === 400);
  const dsp = await call('POST', `/orders/${O3}/dispute`, { token: B.token, idem: true, body: { reason: 'Parcel arrived crushed and two lanterns are cracked', category: 'DAMAGED_IN_TRANSIT' } });
  check('the buyer opens a dispute with a category', dsp.status === 201 && dsp.body.category === 'DAMAGED_IN_TRANSIT', JSON.stringify(dsp.body));
  const D = dsp.body.id;
  const vb = await call('GET', `/orders/${O3}/dispute`, { token: B.token });
  const vs = await call('GET', `/orders/${O3}/dispute`, { token: S.token });
  check('both sides see the dispute, each told which side they are', vb.body.you === 'BUYER' && vs.body.you === 'PROVIDER' && vb.body.openedBy === 'BUYER' && vb.body.status === 'OPEN' && vb.body.outcome === null, JSON.stringify([vb.body, vs.body]).slice(0, 300));
  check('a stranger cannot see it', (await call('GET', `/orders/${O3}/dispute`, { token: L1.token })).status === 403 || (await call('GET', `/orders/${O3}/dispute`, { token: L2.token })).status === 403);
  check('a stranger on the party roles gets nothing either', (await call('GET', `/orders/${O1}/dispute`, { token: S.token })).status === 404);
  check('a response needs some substance', (await call('POST', `/disputes/${D}/respond`, { token: S.token, idem: true, body: { body: 'no' } })).status === 400);
  const pp = await uploadPhoto(S.token, `/disputes/${D}/evidence/upload-url`);
  const hasDisputePhoto = pp.uploaded === true;
  check('the provider gets an upload link for a dispute photo, and uploads it where files are stored locally', pp.key?.startsWith(`disputes/${D}/`) && (hasDisputePhoto || pp.local === false), JSON.stringify(pp));
  check('a photo for another dispute is refused', (await call('POST', `/disputes/${D}/respond`, { token: S.token, idem: true, body: { body: 'Using someone else\'s photo', photoKeys: ['disputes/other/a.png'] } })).status === 400);
  check('only JPG and PNG photos are accepted', (await call('POST', `/disputes/${D}/evidence/upload-url`, { token: S.token, body: { contentType: 'application/pdf', sizeBytes: 100 } })).status === 400);
  const resp = await call('POST', `/disputes/${D}/respond`, { token: S.token, idem: true, body: { body: 'We packed them in a sealed double box, photo attached', photoKeys: hasDisputePhoto ? [pp.key] : [] } });
  check('the provider responds, with the photo where there is one', resp.status === 201 || resp.status === 200, JSON.stringify(resp.body));
  const resp2 = await call('POST', `/disputes/${D}/respond`, { token: B.token, idem: true, body: { body: 'The outer box was crushed when I opened it' } });
  check('the buyer replies', resp2.status === 201 || resp2.status === 200, JSON.stringify(resp2.body));
  check('a partner cannot respond to a dispute that is not theirs', (await call('POST', `/disputes/${D}/respond`, { token: L1.token, idem: true, body: { body: 'I am not part of this order' } })).status === 403);
  const seenD = await call('GET', `/orders/${O3}/dispute`, { token: B.token });
  check('the conversation reads in order, with who said what and a photo link', seenD.body.responses.map((r) => r.from).join('>') === 'PROVIDER>BUYER' && seenD.body.responses[0].photos.length === (hasDisputePhoto ? 1 : 0), JSON.stringify(seenD.body.responses));
  if (hasDisputePhoto) check('the photo link serves the picture', (await fetch(seenD.body.responses[0].photos[0])).status === 200);
  const told = (u) => Number(sql(`SELECT count(*) FROM "Notification" WHERE type='dispute.response' AND "userId"='${u.id}'`));
  await eventually(() => told(B) >= 1 && told(S) >= 1);
  check('each side was told about the other\'s response, and only the other\'s', told(B) === 1 && told(S) === 1, `buyer ${told(B)}, provider ${told(S)}`);
  check('responses are recorded in the audit trail', Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='DISPUTE_RESPONSE_ADDED' AND "entityId"='${D}'`)) === 2);

  // ---------- admins decide; the dispute is then closed to responses ----------
  ensureAdmin('support@e2e.test', 'ADMIN_SUPPORT');
  ensureAdmin('finance@e2e.test', 'ADMIN_FINANCE');
  const support = await adminLogin('support@e2e.test');
  const finance = await adminLogin('finance@e2e.test');
  const adminView = await call('GET', `/admin/disputes/${D}`, { token: support });
  check('the admin workspace shows the category and the responses with photos', adminView.status === 200 && adminView.body.category === 'DAMAGED_IN_TRANSIT' && adminView.body.responses.length === 2 && adminView.body.responses[0].photos.length === (hasDisputePhoto ? 1 : 0), JSON.stringify(adminView.body).slice(0, 300));
  const prop = await call('POST', `/admin/disputes/${D}/decision`, { token: support, body: { outcome: 'REFUND', note: 'Photos and the buyer\'s report agree on the damage' } });
  const ok = await call('POST', `/admin/release-requests/${prop.body.id}/approve`, { token: finance });
  check('the dispute is decided and the refund executed', ok.status === 200 && ok.body.status === 'REFUNDED', JSON.stringify(ok.body));
  const closed = await call('GET', `/orders/${O3}/dispute`, { token: B.token });
  check('both sides now see the outcome', closed.body.status === 'RESOLVED' && closed.body.outcome === 'REFUND', JSON.stringify(closed.body).slice(0, 200));
  const late = await call('POST', `/disputes/${D}/respond`, { token: S.token, idem: true, body: { body: 'Adding something after the decision' } });
  check('a resolved dispute takes no more responses', late.status === 409 && late.body.error?.code === 'DISPUTE_CLOSED', JSON.stringify(late.body));
  check('nor more photo uploads', (await call('POST', `/disputes/${D}/evidence/upload-url`, { token: S.token, body: { contentType: 'image/png', sizeBytes: 100 } })).status === 409);
  check('the resolved record is unchanged', sql(`SELECT count(*) FROM "DisputeResponse" WHERE "disputeId"='${D}'`) === '2');

  // The mobile app's live test signs in as these people and opens these records (mobile/test/live_api_test.dart).
  if (process.env.E2E_FIXTURE)
    writeFileSync(process.env.E2E_FIXTURE, JSON.stringify({ password: pw, buyer: B.phone, supplier: S.phone, partner: L1.phone, other: L4.phone, shippedOrder: O1, disputedOrder: O3, request: R, dispute: D }, null, 2));
}
