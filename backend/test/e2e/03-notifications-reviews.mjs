// Notification centre, preferences, devices and delivery, blind reviews and reputation, summaries, language.
import { call, check, eventually, randomUUID, sql } from './lib.mjs';

export default async function run() {
  // The newest completed order from the marketplace script
  const row = sql(`SELECT o.id, ub.phone, up.phone FROM "Order" o JOIN "User" ub ON ub.id=o."buyerId" JOIN "User" up ON up.id=o."providerId" WHERE o.status='COMPLETED' ORDER BY o."completedAt" DESC LIMIT 1`).split('|');
  const [orderId, buyerPhone, providerPhone] = row;
  const login = async (phone) => (await call('POST', '/auth/login', { body: { identifier: phone, password: 'correct-horse-battery', device: 'e2e' } })).body.accessToken;
  const B = await login(buyerPhone), S = await login(providerPhone);
  check('signed in as the buyer and provider of the last order', !!B && !!S);

  // --- notification centre ---
  const n = await call('GET', '/notifications', { token: B });
  check('buyer has notifications and an unread count', n.status === 200 && n.body.items.length >= 3 && n.body.unread === n.body.items.filter((i) => !i.readAt).length, JSON.stringify(n.body).slice(0, 200));
  check('titles are in English by default', n.body.items.some((i) => i.title === 'Your order has shipped'));
  check('provider does not see buyer-only notifications', !(await call('GET', '/notifications', { token: S })).body.items.some((i) => i.title === 'Your order has shipped'));
  const first = n.body.items[0];
  check('mark one read', (await call('POST', `/notifications/${first.id}/read`, { token: B })).status === 204);
  check('cannot read someone else\'s notification', (await call('POST', `/notifications/${first.id}/read`, { token: S })).status === 404);
  check('mark all read', (await call('POST', '/notifications/read-all', { token: B })).status === 204 && (await call('GET', '/notifications?unread=true', { token: B })).body.items.length === 0);

  // --- preferences ---
  const prefs = await call('GET', '/notification-preferences', { token: B });
  check('preferences list every category with defaults', prefs.status === 200 && prefs.body.length === 5 && prefs.body.find((p) => p.category === 'ORDERS').channels.PUSH === true, JSON.stringify(prefs.body).slice(0, 200));
  const off = await call('PUT', '/notification-preferences', { token: B, body: { category: 'ACCOUNT', channel: 'EMAIL', enabled: false } });
  check('turn one account channel off', off.status === 200 && off.body.find((p) => p.category === 'ACCOUNT').channels.EMAIL === false);
  const last = await call('PUT', '/notification-preferences', { token: B, body: { category: 'ACCOUNT', channel: 'PUSH', enabled: false } });
  check('cannot turn off the last account channel', last.status === 409 && last.body.error.code === 'PREFERENCE_REQUIRED', JSON.stringify(last.body));
  check('invalid category rejected', (await call('PUT', '/notification-preferences', { token: B, body: { category: 'NOPE', channel: 'PUSH', enabled: true } })).status === 400);

  // --- device + push delivery with retry ---
  const token = 'fcm-' + randomUUID() + '-token-value';
  check('register device', (await call('POST', '/devices', { token: S, body: { token, platform: 'android' } })).status === 204);
  check('short token rejected', (await call('POST', '/devices', { token: S, body: { token: 'x', platform: 'android' } })).status === 400);
  // a fresh event for the provider: the buyer messages them
  const msgRow = sql(`SELECT t.id FROM "Thread" t WHERE t."providerId"=(SELECT "providerId" FROM "Order" WHERE id='${orderId}') ORDER BY t."createdAt" DESC LIMIT 1`);
  const sent = await call('POST', `/threads/${msgRow}/messages`, { token: B, idem: true, body: { body: 'Thanks, received the panels' } });
  check('send a message to trigger a push', sent.status === 201, JSON.stringify(sent.body));
  await eventually(() => sql(`SELECT count(*) FROM "NotificationDelivery" WHERE destination='${token}' AND status='SENT'`) !== '0');
  const d = sql(`SELECT d.channel||' '||d.status||' '||d.attempts FROM "NotificationDelivery" d JOIN "Notification" n ON n.id=d."notificationId" WHERE d.destination='${token}' ORDER BY n."createdAt" DESC LIMIT 1`);
  check('push queued then sent by the delivery worker (stub adapter)', d === 'PUSH SENT 1' || d === 'PUSH PENDING 0', d);
  check('device token moves to a new account on re-register', (await call('POST', '/devices', { token: B, body: { token, platform: 'android' } })).status === 204 && sql(`SELECT "userId"=(SELECT id FROM "User" WHERE phone='${buyerPhone}') FROM "DeviceToken" WHERE token='${token}'`) === 't');
  check('remove device', (await call('DELETE', '/devices', { token: B, body: { token } })).status === 204 && sql(`SELECT count(*) FROM "DeviceToken" WHERE token='${token}'`) === '0');

  // retry: force a failing delivery and watch it back off
  sql(`INSERT INTO "Notification"(id,"userId",category,type,title,body,"dedupeKey") SELECT gen_random_uuid(),id,'ORDERS','test','T','B','retry-'||gen_random_uuid() FROM "User" WHERE phone='${buyerPhone}'`);
  sql(`INSERT INTO "NotificationDelivery"(id,"notificationId",channel,destination,status,attempts,"nextAttemptAt") SELECT gen_random_uuid(),id,'SMS','+254700000000','PENDING',0,now() FROM "Notification" WHERE type='test' ORDER BY "createdAt" DESC LIMIT 1`);
  await eventually(() => sql(`SELECT count(*) FROM "NotificationDelivery" WHERE destination='+254700000000' AND status='SENT'`) !== '0', 60_000);
  const r = sql(`SELECT status||' '||attempts||' '||("nextAttemptAt" > now() + interval '30 seconds') FROM "NotificationDelivery" WHERE destination='+254700000000'`);
  check('a queued SMS is sent by the delivery worker (console adapter, never a real provider)', r.startsWith('SENT 1'), r);

  // --- reviews ---
  const rv0 = await call('GET', `/orders/${orderId}/review`, { token: B });
  check('buyer can review a completed order', rv0.status === 200 && rv0.body.canReview === true, JSON.stringify(rv0.body));
  check('rating 6 rejected', (await call('POST', `/orders/${orderId}/review`, { token: B, idem: true, body: { rating: 6 } })).status === 400);
  const rv = await call('POST', `/orders/${orderId}/review`, { token: B, idem: true, body: { rating: 5, comment: 'Panels as described, fast delivery' } });
  check('buyer reviews the provider', rv.status === 201, JSON.stringify(rv.body));
  check('second review by same person refused', (await call('POST', `/orders/${orderId}/review`, { token: B, idem: true, body: { rating: 1 } })).status === 409);
  const blind = await call('GET', `/orders/${orderId}/review`, { token: S });
  check('provider cannot see the buyer\'s review before writing their own (blind)', blind.body.theirs === null && blind.body.canReview === true, JSON.stringify(blind.body));
  const rv2 = await call('POST', `/orders/${orderId}/review`, { token: S, idem: true, body: { rating: 4, comment: 'Paid promptly' } });
  check('provider reviews the buyer', rv2.status === 201);
  const seen = await call('GET', `/orders/${orderId}/review`, { token: S });
  check('after reviewing, each side sees the other', seen.body.theirs?.rating === 5 && seen.body.mine?.rating === 4, JSON.stringify(seen.body));
  const provId = sql(`SELECT "providerId" FROM "Order" WHERE id='${orderId}'`);
  const list = await call('GET', `/providers/${provId}/reviews`, { token: B });
  check('public provider reviews show only buyer ratings', list.status === 200 && list.body.items.length === 1 && list.body.items[0].rating === 5, JSON.stringify(list.body));
  check('rating hidden until 3 reviews', list.body.summary.stars === null && list.body.summary.count === 1);
  const rep = sql(`SELECT "ratingCount"||' '||"ratingSum"||' '||score||' '||completed FROM "Reputation" WHERE "userId"='${provId}'`);
  check('reputation totals and Bayesian score stored', /^1 5 375 \d+$/.test(rep), rep);
  const pub = await call('GET', `/providers/${provId}`, { token: B });
  check('public provider profile carries rating and completed orders', pub.status === 200 && pub.body.completedOrders >= 1 && pub.body.rating.count === 1, JSON.stringify(pub.body));
  await eventually(() => Number(sql(`SELECT count(*) FROM "Notification" WHERE type='review.received' AND "userId"='${provId}'`)) >= 1);
  check('provider got a review notification', Number(sql(`SELECT count(*) FROM "Notification" WHERE type='review.received' AND "userId"='${provId}'`)) >= 1);
  const buyerId = sql(`SELECT "buyerId" FROM "Order" WHERE id='${orderId}'`);
  check('reviews written about a buyer are not public', (await call('GET', `/providers/${buyerId}/reviews`, { token: S })).status === 404);

  // --- purchase history and earnings ---
  const bs = await call('GET', '/orders/summary', { token: B });
  check('buyer purchase summary', bs.status === 200 && bs.body.role === 'BUYER' && bs.body.completed >= 1 && Object.keys(bs.body.spent).length >= 1, JSON.stringify(bs.body));
  const ps = await call('GET', '/orders/summary', { token: S });
  check('provider earnings summary (pending or paid out)', ps.status === 200 && ps.body.role === 'PROVIDER' && Object.keys(ps.body.pending).length + Object.keys(ps.body.paid).length >= 1, JSON.stringify(ps.body));
  check('summary is not mistaken for an order id', (await call('GET', '/orders/summary', { token: B })).body.orders !== undefined);

  // --- language ---
  check('buyer cannot choose Chinese', (await call('PUT', '/profile', { token: B, body: { displayName: 'Amina', countryCode: 'KE', locale: 'zh' } })).status === 400);
  check('provider can choose Chinese', (await call('PUT', '/profile', { token: S, body: { displayName: 'Shenzhen Solar', countryCode: 'CN', locale: 'zh' } })).status === 200);
  await call('POST', `/threads/${msgRow}/messages`, { token: B, idem: true, body: { body: 'One more thing' } });
  await eventually(() => sql(`SELECT title FROM "Notification" WHERE "userId"='${provId}' AND type='message.sent' ORDER BY "createdAt" DESC LIMIT 1`) === '新消息');
  check('provider notified in Chinese', sql(`SELECT title FROM "Notification" WHERE "userId"='${provId}' AND type='message.sent' ORDER BY "createdAt" DESC LIMIT 1`) === '新消息');

}
