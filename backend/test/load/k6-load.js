// k6 load test for the API.   See docs/runbooks/load-testing.md
//   Smoke (default, 1 min):  k6 run -e BASE_URL=http://localhost:3100/api/v1 test/load/k6-load.js
//   Full:                    k6 run -e PROFILE=load  ...        (ramps to RATE requests per second)
// The users come from `node test/load/seed.mjs`. The API should run with a high THROTTLE_LIMIT so the test
// measures the application rather than the per-client rate limiter.
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';

// A random id for Idempotency-Key and titles; no external library so the test runs without internet access.
const uuidv4 = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); });

const BASE = __ENV.BASE_URL || 'http://localhost:3100/api/v1';
const RATE = Number(__ENV.RATE || 40);
const data = new SharedArray('users', () => [JSON.parse(open('./users.json'))]);
const { supplierId, buyers } = data[0];

const readLatency = new Trend('read_latency', true);
const writeLatency = new Trend('write_latency', true);
const businessErrors = new Rate('business_errors');

const smoke = { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: '1m', preAllocatedVUs: 30, maxVUs: 120 };
const load = {
  executor: 'ramping-arrival-rate', startRate: 5, timeUnit: '1s', preAllocatedVUs: 50, maxVUs: 400,
  stages: [
    { target: RATE, duration: '2m' },
    { target: RATE, duration: '5m' },
    { target: RATE * 2, duration: '2m' }, // headroom check
    { target: 0, duration: '1m' },
  ],
};

export const options = {
  scenarios: { api: __ENV.PROFILE === 'load' ? load : smoke },
  thresholds: {
    http_req_failed: ['rate<0.01'], // under 1% of requests may fail
    business_errors: ['rate<0.01'],
    read_latency: ['p(95)<500', 'p(99)<1500'],
    write_latency: ['p(95)<1000', 'p(99)<2500'],
    // One line per endpoint in the summary, so the slow one is obvious.
    'http_req_duration{name:GET /notifications}': ['p(95)<500'],
    'http_req_duration{name:GET /orders}': ['p(95)<500'],
    'http_req_duration{name:GET /requests}': ['p(95)<500'],
    'http_req_duration{name:GET /providers/:id}': ['p(95)<500'],
    'http_req_duration{name:GET /orders/summary}': ['p(95)<500'],
    'http_req_duration{name:GET /currencies}': ['p(95)<500'],
    'http_req_duration{name:GET /health}': ['p(95)<200'],
    'http_req_duration{name:POST /requests}': ['p(95)<1000'],
    'http_req_duration{name:POST /requests/:id/publish}': ['p(95)<1000'],
  },
};

// Logs everyone in once, up front. Login hashes passwords on purpose and is not the thing being measured.
export function setup() {
  const tokens = [];
  for (const b of buyers) {
    const r = http.post(`${BASE}/auth/login`, JSON.stringify({ identifier: b.identifier, password: b.password, device: 'k6' }), { headers: { 'Content-Type': 'application/json' } });
    if (r.status === 200) tokens.push(r.json('accessToken'));
  }
  if (tokens.length === 0) throw new Error('no user could log in; run seed.mjs first');
  return { tokens };
}

const headers = (token, extra = {}) => ({ headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extra } });

function read(path, token, name) {
  const r = http.get(`${BASE}${path}`, { ...headers(token), tags: { name } });
  readLatency.add(r.timings.duration);
  const ok = check(r, { [`${name} 200`]: (x) => x.status === 200 });
  businessErrors.add(!ok);
  return r;
}

export default function (d) {
  const token = d.tokens[(__VU + __ITER) % d.tokens.length];
  const roll = Math.random();

  if (roll < 0.65) {
    group('reads', () => {
      read('/notifications?limit=20', token, 'GET /notifications');
      read('/orders?limit=20', token, 'GET /orders');
      read('/requests?limit=20', token, 'GET /requests');
      read(`/providers/${supplierId}`, token, 'GET /providers/:id');
    });
  } else if (roll < 0.8) {
    group('light', () => {
      read('/orders/summary', token, 'GET /orders/summary');
      read('/currencies', token, 'GET /currencies');
      const h = http.get(`${BASE}/health`, { tags: { name: 'GET /health' } });
      readLatency.add(h.timings.duration);
      businessErrors.add(!check(h, { 'health 200': (x) => x.status === 200 }));
    });
  } else {
    group('writes', () => {
      const created = http.post(`${BASE}/requests`, JSON.stringify({
        title: `Load item ${uuidv4().slice(0, 8)}`, description: 'Load test request, ten units of a generic item.', quantity: 10,
        currency: 'KES', destinationCountry: 'KE',
      }), { ...headers(token), tags: { name: 'POST /requests' } });
      writeLatency.add(created.timings.duration);
      const ok = check(created, { 'draft created': (x) => x.status === 201 });
      businessErrors.add(!ok);
      if (!ok) return;
      const published = http.post(`${BASE}/requests/${created.json('id')}/publish`, null, { ...headers(token, { 'Idempotency-Key': uuidv4() }), tags: { name: 'POST /requests/:id/publish' } });
      writeLatency.add(published.timings.duration);
      businessErrors.add(!check(published, { 'published': (x) => x.status === 200 }));
    });
  }
  sleep(Math.random() * 0.5);
}
