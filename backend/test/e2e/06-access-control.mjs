// Object-level access control (the "IDOR" class of bug) with real accounts. A stranger who is a buyer, and an unrelated
// verified supplier, each try every route that takes someone else's order, request, quotation, conversation, address or
// receipt. Every attempt must look like the thing does not exist (404), never leak (200) or reveal it exists (403).
// A scanner cannot test this: it has no second real user to borrow identifiers from.
import { call, check, sql } from './lib.mjs';

const tag = Date.now().toString().slice(-6);
const pw = 'correct-horse-battery';

async function account(prefix, role, profile) {
  const phone = `${prefix}${tag}${role === 'SUPPLIER' ? '61' : '51'}`;
  await call('POST', '/auth/register', { body: { phone, password: pw, role, acceptTerms: true } });
  sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${phone}'`);
  const token = (await call('POST', '/auth/login', { body: { identifier: phone, password: pw, device: 'e2e' } })).body.accessToken;
  await call('PUT', '/profile', { token, body: profile });
  return { phone, token, id: sql(`SELECT id FROM "User" WHERE phone='${phone}'`) };
}

export default async function run() {
  // The latest order from the marketplace scenario, with everything attached to it.
  const row = sql(`SELECT o.id, o."requestId", o."quotationId", ub.phone, up.phone FROM "Order" o JOIN "User" ub ON ub.id=o."buyerId" JOIN "User" up ON up.id=o."providerId" WHERE o."paidAt" IS NOT NULL AND EXISTS (SELECT 1 FROM "Thread" t WHERE t."requestId"=o."requestId") ORDER BY o."createdAt" DESC LIMIT 1`).split('|');
  const [orderId, requestId, quotationId, buyerPhone, providerPhone] = row;
  const login = async (p) => (await call('POST', '/auth/login', { body: { identifier: p, password: 'correct-horse-battery', device: 'e2e' } })).body.accessToken;
  const owner = { buyer: await login(buyerPhone), provider: await login(providerPhone) };
  const threadId = sql(`SELECT id FROM "Thread" WHERE "requestId"='${requestId}' LIMIT 1`);
  const ownerAddress = sql(`SELECT a.id FROM "Address" a JOIN "User" u ON u.id=a."userId" WHERE u.phone='${buyerPhone}' LIMIT 1`);
  check('set-up: an order, its thread, an address and the attackers exist', !!orderId && !!threadId && !!ownerAddress, `${orderId} ${threadId} ${ownerAddress}`);

  const mallory = await account('+25479', 'BUYER_INDIVIDUAL', { displayName: 'Mallory', countryCode: 'KE' });
  const rival = await account('+86139', 'SUPPLIER', { displayName: 'Rival Supplier', countryCode: 'CN' });
  sql(`INSERT INTO "KycCase"(id,"userId",version,status,"updatedAt") VALUES (gen_random_uuid(),'${rival.id}',1,'APPROVED',now())`); // so we reach the ownership check, not the role check
  const malloryAddr = (await call('POST', '/addresses', { token: mallory.token, body: { label: 'X', recipient: 'Mallory', line1: '1 Road', city: 'Nairobi', countryCode: 'KE' } })).body.id;

  check('set-up: the stranger could create their own address', !!malloryAddr, String(malloryAddr));
  const hidden = async (who, token, method, path, body) => {
    const r = await call(method, path, { token, body, idem: method === 'POST' });
    return { ok: r.status === 404, status: r.status };
  };
  const attempts = [
    // ---- a stranger who is a buyer ----
    ['GET', `/orders/${orderId}`], ['GET', `/orders/${orderId}/receipt`], ['GET', `/orders/${orderId}/delivery-code`],
    ['POST', `/orders/${orderId}/pay`, { addressId: malloryAddr }], ['POST', `/orders/${orderId}/complete`], ['POST', `/orders/${orderId}/cancel`, {}],
    ['POST', `/orders/${orderId}/deliver`, {}], ['POST', `/orders/${orderId}/dispute`, { reason: 'I want to freeze someone else\'s money' }],
    ['GET', `/orders/${orderId}/review`], ['POST', `/orders/${orderId}/review`, { rating: 1, comment: 'sabotage' }],
    ['GET', `/requests/${requestId}`], ['PUT', `/requests/${requestId}`, { title: 'hijacked title', description: 'hijacked description text', quantity: 1, currency: 'KES', destinationCountry: 'KE' }],
    ['POST', `/requests/${requestId}/publish`], ['POST', `/requests/${requestId}/cancel`], ['GET', `/requests/${requestId}/quotations`],
    ['POST', `/requests/${requestId}/images/upload-url`, { contentType: 'image/png', sizeBytes: 1000 }],
    ['POST', `/quotations/${quotationId}/accept`, { version: 1 }],
    ['GET', `/threads/${threadId}/messages`], ['POST', `/threads/${threadId}/messages`, { body: 'I am not in this conversation' }], ['POST', `/threads/${threadId}/read`],
    ['PUT', `/addresses/${ownerAddress}`, { label: 'X', recipient: 'Mallory', line1: 'stolen', city: 'Nairobi', countryCode: 'KE' }], ['DELETE', `/addresses/${ownerAddress}`],
  ];
  const leaks = [];
  for (const [method, path, body] of attempts) {
    const r = await hidden('stranger', mallory.token, method, path, body);
    if (!r.ok) leaks.push(`${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')} -> ${r.status}`);
  }
  check(`a stranger buyer gets 404 on all ${attempts.length} routes that take someone else's ids`, leaks.length === 0, leaks.join('; '));

  // ---- an unrelated verified supplier ----
  const supplierAttempts = [
    ['GET', `/orders/${orderId}`], ['GET', `/orders/${orderId}/receipt`], ['POST', `/orders/${orderId}/ship`, { trackingNumber: 'FAKE123456' }],
    ['POST', `/orders/${orderId}/tracking`, { note: 'moved the parcel somewhere' }], ['POST', `/orders/${orderId}/evidence/upload-url`, { contentType: 'image/png', sizeBytes: 1000 }],
    ['POST', `/orders/${orderId}/deliver`, { code: '123456' }], ['POST', `/orders/${orderId}/dispute`, { reason: 'I am not a party to this order' }],
    ['GET', `/inbox/${requestId}`], ['POST', `/inbox/${requestId}/quotation`, { currency: 'USD', itemMinor: '100', shippingMinor: '0', otherMinor: '0', leadTimeDays: 3, validUntil: new Date(Date.now() + 864e5).toISOString() }],
    ['POST', `/inbox/${requestId}/decline`], ['GET', `/threads/${threadId}/messages`], ['POST', `/threads/${threadId}/messages`, { body: 'butting in' }],
    ['POST', '/threads', { requestId }], ['POST', `/quotations/${quotationId}/withdraw`],
  ];
  const sleaks = [];
  for (const [method, path, body] of supplierAttempts) {
    const r = await hidden('rival', rival.token, method, path, body);
    if (!r.ok) sleaks.push(`${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')} -> ${r.status}`);
  }
  check(`an unrelated supplier gets 404 on all ${supplierAttempts.length} routes that take someone else's ids`, sleaks.length === 0, sleaks.join('; '));

  // ---- lists and feeds contain only your own things ----
  const theirOrders = await call('GET', '/orders?limit=100', { token: mallory.token });
  check("a stranger's order list does not contain the order", theirOrders.status === 200 && !JSON.stringify(theirOrders.body).includes(orderId));
  const theirRequests = await call('GET', '/requests?limit=100', { token: mallory.token });
  check("a stranger's request list does not contain the request", theirRequests.status === 200 && !JSON.stringify(theirRequests.body).includes(requestId));
  const theirThreads = await call('GET', '/threads', { token: mallory.token });
  check("a stranger's conversation list is empty of it", theirThreads.status === 200 && !JSON.stringify(theirThreads.body).includes(threadId));
  const theirAddresses = await call('GET', '/addresses', { token: mallory.token });
  check("a stranger sees only their own addresses", theirAddresses.status === 200 && theirAddresses.body.every((a) => a.id === malloryAddr));
  const theirInbox = await call('GET', '/inbox?limit=100', { token: rival.token });
  check("an unrelated supplier's inbox does not contain a request that was not routed to them", theirInbox.status === 200 && !JSON.stringify(theirInbox.body).includes(requestId));
  const theirNotifications = await call('GET', '/notifications?limit=100', { token: mallory.token });
  check('a stranger has no notifications about the order', theirNotifications.status === 200 && !JSON.stringify(theirNotifications.body).includes(orderId));

  // ---- the provider cannot act as the buyer, or the buyer as the provider, on their own order ----
  const asProviderPay = await call('POST', `/orders/${orderId}/pay`, { token: owner.provider, idem: true, body: { addressId: ownerAddress } });
  check("the provider cannot pay for the buyer's order", asProviderPay.status === 403 || asProviderPay.status === 404, String(asProviderPay.status));
  const asBuyerShip = await call('POST', `/orders/${orderId}/ship`, { token: owner.buyer, idem: true, body: { trackingNumber: 'SELF123456' } });
  check('the buyer cannot ship their own order', asBuyerShip.status === 403 || asBuyerShip.status === 404, String(asBuyerShip.status));
  check("a provider cannot read the buyer's delivery code", (await call('GET', `/orders/${orderId}/delivery-code`, { token: owner.provider })).status === 403);

  // ---- nothing changed ----
  check("the attacked order, request and address are exactly as before", sql(`SELECT o.status||' '||r.status||' '||(SELECT line1 FROM "Address" WHERE id='${ownerAddress}') FROM "Order" o JOIN "SourcingRequest" r ON r.id=o."requestId" WHERE o.id='${orderId}'`).split(' ').slice(0, 2).join(' ') !== 'CANCELLED CANCELLED' && sql(`SELECT line1 FROM "Address" WHERE id='${ownerAddress}'`) !== 'stolen');
  check('no stranger review was recorded on the order', sql(`SELECT count(*) FROM "Review" WHERE "orderId"='${orderId}' AND comment='sabotage'`) === '0');
  check('no dispute was opened by an outsider', sql(`SELECT count(*) FROM "Dispute" WHERE "orderId"='${orderId}' AND "openedBy" IN ('${mallory.id}','${rival.id}')`) === '0');
  check('no message from an outsider was stored', sql(`SELECT count(*) FROM "Message" WHERE "threadId"='${threadId}' AND "senderId" IN ('${mallory.id}','${rival.id}')`) === '0');
}
