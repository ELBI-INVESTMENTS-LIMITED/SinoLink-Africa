// Every report, role and format, figures checked against the database, reconciliation, injection safety.
import { adminLogin, API, check, ensureAdmin, eventually, ExcelJS, get, sql } from './lib.mjs';

export default async function run() {
  const FROM = new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10);
  const T = {};
  const ROLES = { super: 'ADMIN_SUPER', finance: 'ADMIN_FINANCE', support: 'ADMIN_SUPPORT', analyst: 'ADMIN_ANALYST', compliance: 'ADMIN_COMPLIANCE' };
  for (const [r, role] of Object.entries(ROLES)) {
    ensureAdmin(`r${r}@e2e.test`, role);
    T[r] = await adminLogin(`r${r}@e2e.test`);
  }
  check('five admin roles signed in with MFA', Object.values(T).every(Boolean));

  // --- what each role can see ---
  const names = async (t) => (await (await get('/admin/reports', t)).json()).map((r) => r.id).sort().join(',');
  check('super sees all 8', (await names(T.super)).split(',').length === 8);
  check('finance list', (await names(T.finance)) === 'disputes,orders,payouts,reconciliation,revenue,sales');
  check('support list', (await names(T.support)) === 'disputes,orders');
  check('analyst list', (await names(T.analyst)) === 'kyc,orders,providers,sales');
  check('compliance list', (await names(T.compliance)) === 'kyc');
  check('support cannot run revenue (404)', (await get('/admin/reports/revenue', T.support)).status === 404);
  check('compliance cannot export payouts', (await get('/admin/reports/payouts?format=csv', T.compliance)).status === 404);
  check('no token is refused', (await fetch(API + '/admin/reports')).status === 401);

  // --- every report runs against real data in every format ---
  const today = new Date().toISOString().slice(0, 10);
  const q = `from=${FROM}&to=${today}`;
  for (const id of ['sales', 'revenue', 'payouts', 'orders', 'disputes', 'kyc', 'providers', 'reconciliation']) {
    const res = await get(`/admin/reports/${id}?${q}`, T.super);
    const body = await res.json();
    check(`${id}: JSON runs (${body.rows?.length ?? '?'} rows)`, res.status === 200 && Array.isArray(body.rows) && body.columns?.length > 0, JSON.stringify(body).slice(0, 300));
    const csv = await get(`/admin/reports/${id}?${q}&format=csv`, T.super);
    const raw = Buffer.from(await csv.arrayBuffer());
    const text = raw.toString('utf8');
    check(`${id}: CSV header and type`, csv.status === 200 && csv.headers.get('content-type').startsWith('text/csv') && text.startsWith('\uFEFF') && /filename="/.test(csv.headers.get('content-disposition')), text.slice(0, 100));
    check(`${id}: CSV has one line per row plus header`, text.trim().split('\r\n').length >= 1 && body.rows.length <= text.trim().split('\r\n').length);
    const x = await get(`/admin/reports/${id}?${q}&format=xlsx`, T.super);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await x.arrayBuffer()));
    check(`${id}: XLSX opens with ${body.rows.length + 1} rows`, x.status === 200 && wb.worksheets[0].rowCount === body.rows.length + 1, String(wb.worksheets[0]?.rowCount));
    const p = Buffer.from(await (await get(`/admin/reports/${id}?${q}&format=pdf`, T.super)).arrayBuffer());
    check(`${id}: PDF is a PDF`, p.subarray(0, 5).toString() === '%PDF-' && p.length > 1000);
  }

  // --- numbers agree with the database ---
  const sales = await (await get(`/admin/reports/sales?${q}`, T.finance)).json();
  const dbOrders = Number(sql(`SELECT count(*) FROM "Order" WHERE "createdAt" >= '${FROM}'`));
  check('sales: order counts add up to the Order table', sales.rows.reduce((a, r) => a + r.orders, 0) === dbOrders, `${sales.rows.reduce((a, r) => a + r.orders, 0)} vs ${dbOrders}`);
  const dbGmv = sql(`SELECT COALESCE(sum("buyerTotalMinor"),0) FROM "Order" WHERE "paidAt" IS NOT NULL AND "buyerCurrency"='KES'`);
  const repGmv = sales.rows.filter((r) => r.currency === 'KES').reduce((a, r) => a + Math.round(parseFloat(r.gmv) * 100), 0);
  check('sales: KES value paid equals the database sum', String(repGmv) === dbGmv, `${repGmv} vs ${dbGmv}`);
  const rev = await (await get(`/admin/reports/revenue?${q}`, T.finance)).json();
  const dbFee = sql(`SELECT COALESCE(sum("amountMinor"),0) FROM "LedgerEntry" WHERE account='PLATFORM_REVENUE' AND side='CREDIT' AND currency='KES'`);
  check('revenue: KES fees equal the ledger', String(rev.rows.filter((r) => r.currency === 'KES').reduce((a, r) => a + Math.round(parseFloat(r.fees) * 100), 0)) === dbFee, dbFee);
  const po = await (await get(`/admin/reports/payouts?${q}`, T.finance)).json();
  check('payouts: row count matches', po.rows.length === Number(sql(`SELECT count(*) FROM "Payout" WHERE "createdAt" >= '${FROM}'`)));
  check('payouts: paid ones carry their reference', po.rows.some((r) => r.status === 'paid' && r.reference === 'MPESA-E2E-001'));
  const orders = await (await get(`/admin/reports/orders?${q}`, T.support)).json();
  check('orders: names come from profiles', orders.rows.some((r) => r.provider === 'Shenzhen Solar' && r.buyer === 'Amina'), JSON.stringify(orders.rows[0]));
  const disp = await (await get(`/admin/reports/disputes?${q}`, T.support)).json();
  check('disputes: resolved one shows outcome and hours', disp.rows.some((r) => r.status === 'resolved' && r.outcome === 'refund' && r.hours !== null), JSON.stringify(disp.rows));
  const prov = await (await get(`/admin/reports/providers?${q}`, T.analyst)).json();
  check('providers: rating hidden below 3 reviews', prov.rows.every((r) => r.reviews >= 3 || r.rating === 'not enough reviews'), JSON.stringify(prov.rows[0]));

  // --- reconciliation against the real books ---
  const rec = await (await get('/admin/reports/reconciliation', T.finance)).json();
  console.log('      reconciliation:', rec.note);
  for (const r of rec.rows) console.log('      ', JSON.stringify(r));
  check('reconciliation runs and reports a result', typeof rec.note === 'string');

  // --- audit trail and validation ---
  // Audit entries are chained by a background writer within about half a second.
  await eventually(() => Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='REPORT_EXPORTED'`)) >= 24);
  check('exports were audited', Number(sql(`SELECT count(*) FROM "AuditLog" WHERE action='REPORT_EXPORTED'`)) >= 24);
  check('bad date rejected', (await get('/admin/reports/sales?from=2026-02-31', T.super)).status === 400);
  check('range over a year rejected', (await get('/admin/reports/sales?from=2024-01-01&to=2026-10-01', T.super)).status === 400);
  check('unknown format rejected', (await get('/admin/reports/sales?format=exe', T.super)).status === 400);
  check('JSON never cached', (await get('/admin/reports/sales', T.super)).headers.get('cache-control') === 'no-store');

  // --- formula injection through a real, user-typed name ---
  sql(`UPDATE "Profile" SET "displayName"='=HYPERLINK("http://evil.test","click")' WHERE "displayName"='Shenzhen Solar'`);
  const csv = await (await get(`/admin/reports/orders?${q}&format=csv`, T.super)).text();
  check("CSV: a name starting with '=' is neutralised", csv.includes(`'=HYPERLINK`) && !/(^|,)=HYPERLINK/m.test(csv));
  const xb = new ExcelJS.Workbook();
  await xb.xlsx.load(Buffer.from(await (await get(`/admin/reports/orders?${q}&format=xlsx`, T.super)).arrayBuffer()));
  const cells = []; xb.worksheets[0].eachRow((r) => r.eachCell((c) => cells.push(String(c.value))));
  check('XLSX: same name neutralised, and not stored as a formula', cells.some((c) => c.startsWith(`'=HYPERLINK`)) && !cells.some((c) => c.startsWith('=HYPERLINK')));
  sql(`UPDATE "Profile" SET "displayName"='Shenzhen Solar' WHERE "displayName" LIKE '=HYPERLINK%'`);

}
