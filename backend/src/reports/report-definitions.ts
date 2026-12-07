import { PrismaClient } from '@prisma/client';
import { Cell, Column, MAX_ROWS, minorToDecimal } from './report-format';
import { Period } from './report-period';

type Db = Pick<PrismaClient, '$queryRaw'>;
type Row = Record<string, Cell>;

export interface ReportContext {
  db: Db;
  period: Period;
  // Minor units to a decimal string using the currency's own decimals.
  money: (minor: unknown, currency: string) => string;
}

export interface ReportDefinition {
  id: string;
  title: string;
  description: string;
  roles: string[];
  dated: boolean;
  columns: Column[];
  run: (ctx: ReportContext) => Promise<{ rows: Row[]; note?: string }>;
}

const SUPER = 'ADMIN_SUPER';
const FINANCE = 'ADMIN_FINANCE';
const SUPPORT = 'ADMIN_SUPPORT';
const COMPLIANCE = 'ADMIN_COMPLIANCE';
const ANALYST = 'ADMIN_ANALYST';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const day = (v: unknown) => (v ? new Date(v as Date).toISOString().slice(0, 10) : null);
const stamp = (v: unknown) => (v ? new Date(v as Date).toISOString().slice(0, 16).replace('T', ' ') : null);
const label = (v: unknown) => String(v ?? '').replace(/_/g, ' ').toLowerCase();
const cap = MAX_ROWS + 1; // one extra row tells us the report was cut

export const REPORTS: ReportDefinition[] = [
  {
    id: 'sales',
    title: 'Sales by day',
    description: 'Orders placed and paid, and the value paid, per day and currency.',
    roles: [SUPER, FINANCE, ANALYST],
    dated: true,
    columns: [
      { key: 'day', label: 'Day', type: 'date' },
      { key: 'currency', label: 'Currency', type: 'text' },
      { key: 'orders', label: 'Orders placed', type: 'int' },
      { key: 'paid', label: 'Orders paid', type: 'int' },
      { key: 'gmv', label: 'Value paid', type: 'money' },
    ],
    async run({ db, period, money }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT date_trunc('day', "createdAt")::date AS day, "buyerCurrency" AS currency, count(*) AS orders,
               count(*) FILTER (WHERE "paidAt" IS NOT NULL) AS paid,
               COALESCE(sum("buyerTotalMinor") FILTER (WHERE "paidAt" IS NOT NULL), 0) AS gmv
        FROM "Order" WHERE "createdAt" >= ${period.start} AND "createdAt" < ${period.endExclusive}
        GROUP BY 1, 2 ORDER BY 1, 2 LIMIT ${cap}`;
      return { rows: rows.map((r) => ({ day: day(r.day), currency: r.currency, orders: n(r.orders), paid: n(r.paid), gmv: money(r.gmv, r.currency) })) };
    },
  },
  {
    id: 'revenue',
    title: 'Platform revenue',
    description: 'Fees recognised when escrow was released, per day and currency, from the ledger.',
    roles: [SUPER, FINANCE],
    dated: true,
    columns: [
      { key: 'day', label: 'Day', type: 'date' },
      { key: 'currency', label: 'Currency', type: 'text' },
      { key: 'entries', label: 'Releases', type: 'int' },
      { key: 'fees', label: 'Fees earned', type: 'money' },
    ],
    async run({ db, period, money }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT date_trunc('day', "createdAt")::date AS day, currency, count(*) AS entries, sum("amountMinor") AS fees
        FROM "LedgerEntry" WHERE account = 'PLATFORM_REVENUE' AND side = 'CREDIT' AND "createdAt" >= ${period.start} AND "createdAt" < ${period.endExclusive}
        GROUP BY 1, 2 ORDER BY 1, 2 LIMIT ${cap}`;
      return { rows: rows.map((r) => ({ day: day(r.day), currency: r.currency, entries: n(r.entries), fees: money(r.fees, r.currency) })) };
    },
  },
  {
    id: 'payouts',
    title: 'Provider payouts',
    description: 'Payouts created in the period, with their status and the finance reference once paid.',
    roles: [SUPER, FINANCE],
    dated: true,
    columns: [
      { key: 'created', label: 'Created', type: 'date' },
      { key: 'provider', label: 'Provider', type: 'text' },
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'currency', label: 'Currency', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'paidAt', label: 'Paid', type: 'date' },
      { key: 'reference', label: 'Reference', type: 'text' },
    ],
    async run({ db, period, money }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT po."createdAt", pr."displayName" AS provider, po."orderId", po."amountMinor", po.currency, po.status, po."paidAt", po.reference
        FROM "Payout" po LEFT JOIN "Profile" pr ON pr."userId" = po."providerId"
        WHERE po."createdAt" >= ${period.start} AND po."createdAt" < ${period.endExclusive}
        ORDER BY po."createdAt" LIMIT ${cap}`;
      return {
        rows: rows.map((r) => ({
          created: day(r.createdAt), provider: r.provider ?? String(r.orderId).slice(0, 8), order: String(r.orderId).slice(0, 8), amount: money(r.amountMinor, r.currency),
          currency: r.currency, status: label(r.status), paidAt: day(r.paidAt), reference: r.reference,
        })),
      };
    },
  },
  {
    id: 'audit',
    title: 'Audit trail',
    description: 'Every recorded action in the period: who did what, to which record, and when. Exporting it is itself recorded.',
    roles: [SUPER, COMPLIANCE],
    dated: true,
    columns: [
      { key: 'time', label: 'Time (UTC)', type: 'text' },
      { key: 'actorRole', label: 'Role', type: 'text' },
      { key: 'actorId', label: 'Actor', type: 'text' },
      { key: 'action', label: 'Action', type: 'text' },
      { key: 'entityType', label: 'Entity', type: 'text' },
      { key: 'entityId', label: 'Entity id', type: 'text' },
      { key: 'correlationId', label: 'Correlation id', type: 'text' },
    ],
    async run({ db, period }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT ts, "actorRole", "actorId", action, "entityType", "entityId", "correlationId"
        FROM "AuditLog"
        WHERE ts >= ${period.start} AND ts < ${period.endExclusive}
        ORDER BY seq LIMIT ${cap}`;
      return {
        rows: rows.map((r) => ({
          time: new Date(r.ts).toISOString().slice(0, 19).replace('T', ' '), actorRole: r.actorRole ?? 'system', actorId: r.actorId, action: r.action,
          entityType: r.entityType, entityId: r.entityId, correlationId: r.correlationId,
        })),
      };
    },
  },
  {
    id: 'orders',
    title: 'Orders',
    description: 'Every order placed in the period with its parties, value and current status.',
    roles: [SUPER, SUPPORT, FINANCE, ANALYST],
    dated: true,
    columns: [
      { key: 'created', label: 'Placed', type: 'date' },
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'buyer', label: 'Buyer', type: 'text' },
      { key: 'provider', label: 'Provider', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'total', label: 'Total', type: 'money' },
      { key: 'currency', label: 'Currency', type: 'text' },
      { key: 'released', label: 'Released', type: 'money' },
    ],
    async run({ db, period, money }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT o."createdAt", o.id, b."displayName" AS buyer, p."displayName" AS provider, o.status, o."buyerTotalMinor", o."buyerCurrency", o."releasedMinor"
        FROM "Order" o LEFT JOIN "Profile" b ON b."userId" = o."buyerId" LEFT JOIN "Profile" p ON p."userId" = o."providerId"
        WHERE o."createdAt" >= ${period.start} AND o."createdAt" < ${period.endExclusive}
        ORDER BY o."createdAt" LIMIT ${cap}`;
      return {
        rows: rows.map((r) => ({
          created: day(r.createdAt), order: String(r.id).slice(0, 8), buyer: r.buyer, provider: r.provider, status: label(r.status),
          total: money(r.buyerTotalMinor, r.buyerCurrency), currency: r.buyerCurrency, released: money(r.releasedMinor, r.buyerCurrency),
        })),
      };
    },
  },
  {
    id: 'disputes',
    title: 'Disputes',
    description: 'Disputes opened in the period, how they ended and how long they took.',
    roles: [SUPER, SUPPORT, FINANCE],
    dated: true,
    columns: [
      { key: 'opened', label: 'Opened', type: 'date' },
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'reason', label: 'Reason', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'outcome', label: 'Outcome', type: 'text' },
      { key: 'hours', label: 'Hours to resolve', type: 'int' },
    ],
    async run({ db, period }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT d."createdAt", d."orderId", d.reason, d.status, d.outcome,
               CASE WHEN d."resolvedAt" IS NULL THEN NULL ELSE round(extract(epoch FROM (d."resolvedAt" - d."createdAt")) / 3600) END AS hours
        FROM "Dispute" d WHERE d."createdAt" >= ${period.start} AND d."createdAt" < ${period.endExclusive}
        ORDER BY d."createdAt" LIMIT ${cap}`;
      return { rows: rows.map((r) => ({ opened: day(r.createdAt), order: String(r.orderId).slice(0, 8), reason: r.reason, status: label(r.status), outcome: label(r.outcome), hours: r.hours === null ? null : n(r.hours) })) };
    },
  },
  {
    id: 'kyc',
    title: 'Verification activity',
    description: 'KYC cases submitted in the period, by day and current status.',
    roles: [SUPER, COMPLIANCE, ANALYST],
    dated: true,
    columns: [
      { key: 'day', label: 'Submitted', type: 'date' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'cases', label: 'Cases', type: 'int' },
    ],
    async run({ db, period }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT date_trunc('day', "submittedAt")::date AS day, status, count(*) AS cases
        FROM "KycCase" WHERE "submittedAt" >= ${period.start} AND "submittedAt" < ${period.endExclusive}
        GROUP BY 1, 2 ORDER BY 1, 2 LIMIT ${cap}`;
      return { rows: rows.map((r) => ({ day: day(r.day), status: label(r.status), cases: n(r.cases) })) };
    },
  },
  {
    id: 'providers',
    title: 'Provider performance',
    description: 'Orders, completions, problems and rating for each provider with orders in the period.',
    roles: [SUPER, ANALYST],
    dated: true,
    columns: [
      { key: 'provider', label: 'Provider', type: 'text' },
      { key: 'orders', label: 'Orders', type: 'int' },
      { key: 'completed', label: 'Completed', type: 'int' },
      { key: 'problems', label: 'Disputed or refunded', type: 'int' },
      { key: 'rating', label: 'Rating', type: 'text' },
      { key: 'reviews', label: 'Reviews', type: 'int' },
    ],
    async run({ db, period }) {
      const rows = await db.$queryRaw<any[]>`
        SELECT COALESCE(p."displayName", left(o."providerId", 8)) AS provider, count(*) AS orders,
               count(*) FILTER (WHERE o.status = 'COMPLETED') AS completed,
               count(*) FILTER (WHERE o.status IN ('DISPUTED', 'REFUNDED')) AS problems,
               r.score, COALESCE(r."ratingCount", 0) AS reviews
        FROM "Order" o LEFT JOIN "Profile" p ON p."userId" = o."providerId" LEFT JOIN "Reputation" r ON r."userId" = o."providerId"
        WHERE o."createdAt" >= ${period.start} AND o."createdAt" < ${period.endExclusive}
        GROUP BY o."providerId", p."displayName", r.score, r."ratingCount" ORDER BY count(*) DESC LIMIT ${cap}`;
      return {
        rows: rows.map((r) => ({
          provider: r.provider, orders: n(r.orders), completed: n(r.completed), problems: n(r.problems),
          // Same rule as the app: no number until there are enough reviews to mean something.
          rating: n(r.reviews) >= 3 ? (n(r.score) / 100).toFixed(2) : 'not enough reviews', reviews: n(r.reviews),
        })),
      };
    },
  },
  {
    id: 'reconciliation',
    title: 'Ledger reconciliation',
    description: 'Checks that payments, escrow and payouts agree with the ledger. A clean report has no rows.',
    roles: [SUPER, FINANCE],
    dated: false,
    columns: [
      { key: 'check', label: 'Check', type: 'text' },
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'expected', label: 'Expected', type: 'money' },
      { key: 'actual', label: 'Actual', type: 'money' },
      { key: 'currency', label: 'Currency', type: 'text' },
    ],
    async run({ db, money }) {
      const out: Row[] = [];
      // 1. Money the gateway says it captured must have reached escrow in the ledger.
      const missing = await db.$queryRaw<any[]>`
        SELECT p."orderId", p."amountMinor", p.currency FROM "Payment" p
        WHERE p.status IN ('CAPTURED', 'REFUNDED')
          AND NOT EXISTS (SELECT 1 FROM "LedgerEntry" l WHERE l."orderId" = p."orderId" AND l.account = 'GATEWAY' AND l.side = 'DEBIT')
        LIMIT 1000`;
      for (const r of missing) out.push({ check: 'Captured payment missing from ledger', order: String(r.orderId).slice(0, 8), expected: money(r.amountMinor, r.currency), actual: money(0, r.currency), currency: r.currency });

      // 2. Finished orders must hold nothing in escrow.
      const stuck = await db.$queryRaw<any[]>`
        SELECT o.id, o."buyerCurrency" AS currency,
               COALESCE(sum(CASE WHEN l.side = 'CREDIT' THEN l."amountMinor" ELSE -l."amountMinor" END), 0) AS held
        FROM "Order" o JOIN "LedgerEntry" l ON l."orderId" = o.id AND l.account = 'ESCROW'
        WHERE o.status IN ('COMPLETED', 'REFUNDED', 'CANCELLED')
        GROUP BY o.id, o."buyerCurrency" HAVING COALESCE(sum(CASE WHEN l.side = 'CREDIT' THEN l."amountMinor" ELSE -l."amountMinor" END), 0) <> 0 LIMIT 1000`;
      for (const r of stuck) out.push({ check: 'Finished order still holds escrow', order: String(r.id).slice(0, 8), expected: money(0, r.currency), actual: money(r.held, r.currency), currency: r.currency });

      // 3. What we owe a provider (or a logistics partner) in the ledger must equal their unpaid payouts.
      const owed = await db.$queryRaw<any[]>`
        SELECT l."orderId", l.currency,
               sum(CASE WHEN l.side = 'CREDIT' THEN l."amountMinor" ELSE -l."amountMinor" END) AS payable,
               COALESCE((SELECT sum(po."amountMinor") FROM "Payout" po WHERE po."orderId" = l."orderId" AND po.status = 'PENDING'), 0) AS pending
        FROM "LedgerEntry" l WHERE l.account IN ('PROVIDER_PAYABLE', 'LOGISTICS_PAYABLE')
        GROUP BY l."orderId", l.currency
        HAVING sum(CASE WHEN l.side = 'CREDIT' THEN l."amountMinor" ELSE -l."amountMinor" END)
               <> COALESCE((SELECT sum(po."amountMinor") FROM "Payout" po WHERE po."orderId" = l."orderId" AND po.status = 'PENDING'), 0) LIMIT 1000`;
      for (const r of owed) out.push({ check: 'Provider payable differs from pending payouts', order: String(r.orderId).slice(0, 8), expected: money(r.pending, r.currency), actual: money(r.payable, r.currency), currency: r.currency });

      return { rows: out, note: out.length === 0 ? 'All checks passed: payments, escrow and payouts agree with the ledger.' : `${out.length} difference(s) need attention.` };
    },
  },
];

export const reportById = (id: string) => REPORTS.find((r) => r.id === id);
export const reportsFor = (role: string) => REPORTS.filter((r) => r.roles.includes(role));

export { minorToDecimal };
