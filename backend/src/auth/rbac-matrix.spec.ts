import 'reflect-metadata';
import { AdminController } from '../admin/admin.controller';
import { KycController } from '../kyc/kyc.controller';
import { LogisticsController } from '../logistics/logistics.controller';
import { DisputesController } from '../disputes/disputes.controller';
import { MessageReportsController } from '../messaging/message-reports.controller';
import { AdminListingsController, CatalogueController, ListingsController } from '../catalogue/catalogue.controller';
import { DisputesAdminController } from '../disputes/disputes-admin.controller';
import { MessagingController } from '../messaging/messaging.controller';
import { ReportsController } from '../reports/reports.controller';
import { PayoutsAdminController } from '../payments/payouts-admin.controller';
import { OpsController } from '../ops/ops.controller';
import { AiController } from '../ai/ai.controller';
import { PrivacyController } from '../privacy/privacy.controller';
import { OrdersController } from '../orders/orders.controller';
import { InboxController, QuotationsController, RequestsController } from '../requests/requests.controller';
import { ROLES_KEY } from './jwt.guard';

// FR-AUTH-05 deny-by-default: every handler on a protected controller must resolve to an explicit role list.
// This test is the role-by-endpoint matrix; changing access means changing it on purpose.
function matrix(ctrl: new (...a: any[]) => unknown) {
  const base = Reflect.getMetadata('path', ctrl) as string;
  const classRoles: string[] | undefined = Reflect.getMetadata(ROLES_KEY, ctrl);
  const out: Record<string, string[] | undefined> = {};
  for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
    const fn = ctrl.prototype[name];
    if (name === 'constructor' || typeof fn !== 'function') continue;
    const method = Reflect.getMetadata('method', fn);
    if (method === undefined) continue;
    const verb = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'][method] ?? String(method);
    const path = Reflect.getMetadata('path', fn);
    // A controller with no prefix has the base "/", which must not add slashes to its routes.
    const route = [base, path].map((p: string) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
    out[`${verb} /${route}`] = Reflect.getMetadata(ROLES_KEY, fn) ?? classRoles;
  }
  return out;
}

const ALL = ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'];
const SUPER = ['ADMIN_SUPER'];
const REVIEW = ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'];
const USERS_READ = ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'];
const PROVIDER = ['AGENT', 'SUPPLIER', 'LOGISTICS'];
const BUYER = ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS'];
const SOURCING_PROVIDER = ['AGENT', 'SUPPLIER'];

describe('role-by-endpoint matrix', () => {
  it('admin API', () => {
    expect(matrix(AdminController)).toEqual({
      'GET /admin/metrics': ALL,
      'GET /admin/users': USERS_READ,
      'GET /admin/users/:id': USERS_READ,
      'GET /admin/orders': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST'],
      'GET /admin/requests': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST'],
      'GET /admin/quotations': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST'],
      'GET /admin/shipments': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST'],
      'GET /admin/orders/:id': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST'],
      'POST /admin/users/:id/status': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/users/:id/role': SUPER,
      'POST /admin/users/:id/reset-mfa': SUPER,
      'POST /admin/fees/simulate': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
      'PUT /admin/users/:id/buyer-type': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/admins': SUPER,
      'GET /admin/audit': REVIEW,
      'GET /admin/audit/verify': REVIEW,
      'GET /admin/config': SUPER,
      'GET /admin/retention': ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'],
      'GET /admin/notification-templates': SUPER,
      'PUT /admin/notification-templates': SUPER,
      'PUT /admin/config/:key': SUPER,
      'GET /admin/kyc/cases': REVIEW,
      'GET /admin/kyc/cases/:id': REVIEW,
      'GET /admin/kyc/cases/:id/documents/:docId': REVIEW,
      'POST /admin/kyc/cases/:id/claim': REVIEW,
      'POST /admin/kyc/cases/:id/decision': REVIEW,
      'GET /admin/master/:resource': ALL,
      'POST /admin/master/:resource': SUPER,
      'PUT /admin/master/:resource/:id': SUPER,
    });
  });

  it('verification is for providers (required) and buyers (optional, FR-KYC-09), never administrators', () => {
    const m = matrix(KycController);
    expect(Object.keys(m)).toHaveLength(4);
    for (const roles of Object.values(m)) expect(roles).toEqual([...PROVIDER, ...BUYER]);
  });

  it('sourcing requests are buyer-only and the inbox is for sourcing providers', () => {
    for (const roles of Object.values(matrix(RequestsController))) expect(roles).toEqual(BUYER);
    expect(Object.keys(matrix(RequestsController))).toHaveLength(11);
    for (const roles of Object.values(matrix(InboxController))) expect(roles).toEqual(SOURCING_PROVIDER);
  });

  it('quotation actions are split by side', () => {
    expect(matrix(QuotationsController)).toEqual({
      'GET /quotations/mine': SOURCING_PROVIDER,
      'POST /quotations/:id/withdraw': SOURCING_PROVIDER,
      'POST /quotations/:id/accept': BUYER,
      'POST /quotations/:id/reject': BUYER,
      'POST /quotations/:id/request-changes': BUYER,
    });
  });

  it('messaging is open to buyers and sourcing providers only', () => {
    for (const roles of Object.values(matrix(MessagingController))) expect(roles).toEqual([...BUYER, ...SOURCING_PROVIDER]);
  });

  it('the message-report queue is for support administrators only', () => {
    expect(matrix(MessageReportsController)).toEqual({
      'GET /admin/message-reports': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/message-reports/:id/review': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
    });
  });

  it('the catalogue: buyers browse, approved suppliers author, support administrators moderate (FR-CAT)', () => {
    expect(matrix(CatalogueController)).toEqual({
      'GET /catalogue/status': [...BUYER, 'SUPPLIER'],
      'GET /catalogue': BUYER,
      'GET /catalogue/:id': BUYER,
    });
    for (const roles of Object.values(matrix(ListingsController))) expect(roles).toEqual(['SUPPLIER']);
    expect(Object.keys(matrix(ListingsController))).toHaveLength(10);
    for (const roles of Object.values(matrix(AdminListingsController))) expect(roles).toEqual(['ADMIN_SUPER', 'ADMIN_SUPPORT']);
    expect(Object.keys(matrix(AdminListingsController))).toHaveLength(3);
  });

  it('order actions are split by side', () => {
    const m = matrix(OrdersController);
    const BOTH = [...BUYER, ...SOURCING_PROVIDER];
    expect(m).toEqual({
      'GET /orders': BOTH,
      'GET /orders/summary': BOTH,
      'GET /orders/:id': BOTH,
      'GET /orders/:id/receipt': BOTH,
      'POST /orders/:id/pay': BUYER,
      'GET /orders/:id/delivery-code': BUYER,
      'POST /orders/:id/evidence/upload-url': SOURCING_PROVIDER,
      'POST /orders/group': BUYER,
      'POST /orders/:id/ungroup': BUYER,
      'POST /orders/:id/stage': SOURCING_PROVIDER,
      'POST /orders/:id/ship': SOURCING_PROVIDER,
      'POST /orders/:id/tracking': SOURCING_PROVIDER,
      'POST /orders/:id/deliver': BOTH,
      'POST /orders/:id/complete': BUYER,
      'GET /orders/:id/cancel-preview': BOTH,
      'POST /orders/:id/cancel': BOTH,
      'GET /orders/:id/dispute': BOTH,
      'POST /orders/:id/dispute': BOTH,
    });
  });

  it('only the two sides of an order answer a dispute', () => {
    expect(matrix(DisputesController)).toEqual({
      'POST /disputes/:id/respond': [...BUYER, ...SOURCING_PROVIDER],
      'POST /disputes/:id/evidence/upload-url': [...BUYER, ...SOURCING_PROVIDER],
    });
  });

  it('shipment requests belong to the provider, and quoting on them to the logistics partner', () => {
    expect(matrix(LogisticsController)).toEqual({
      'POST /orders/:orderId/shipment-request': SOURCING_PROVIDER,
      'GET /orders/:orderId/shipment-request': SOURCING_PROVIDER,
      'POST /shipment-requests/:id/accept': SOURCING_PROVIDER,
      'POST /shipment-requests/:id/cancel': SOURCING_PROVIDER,
      'GET /logistics/requests': ['LOGISTICS'],
      'GET /logistics/requests/:id': ['LOGISTICS'],
      'POST /logistics/requests/:id/quote': ['LOGISTICS'],
      'POST /logistics/requests/:id/quote/withdraw': ['LOGISTICS'],
      'GET /logistics/earnings': ['LOGISTICS'],
      'GET /logistics/jobs': ['LOGISTICS'],
      'GET /logistics/jobs/:orderId': ['LOGISTICS'],
      'POST /logistics/jobs/:orderId/tracking': ['LOGISTICS'],
      'POST /logistics/jobs/:orderId/evidence/upload-url': ['LOGISTICS'],
    });
  });

  it('dispute decisions and approvals are separate admin duties', () => {
    expect(matrix(DisputesAdminController)).toEqual({
      'GET /admin/disputes': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE'],
      'GET /admin/disputes/:id': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE'],
      'POST /admin/disputes/:id/messages': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/disputes/:id/decision': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/disputes/:id/request-info': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/disputes/:id/close': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/release-requests/:id/approve': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
    });
  });

  it('AI suggestions are for the administrators who own the task', () => {
    expect(matrix(AiController)).toEqual({
      'POST /admin/ai/dispute-summary/:disputeId': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/ai/kyc-prescreen/:caseId': ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'],
      'POST /admin/ai/request-category/:requestId': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'GET /admin/ai/suggestions': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE'],
      'POST /admin/ai/suggestions/:id/decide': ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE'],
    });
  });

  it('operations exceptions are a finance duty', () => {
    expect(matrix(OpsController)).toEqual({
      'GET /admin/exceptions': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
      'POST /admin/exceptions/:id/resolve': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
    });
  });

  it('personal-data export and deletion are for the signed-in person, never an administrator', () => {
    expect(matrix(PrivacyController)).toEqual({
      'GET /privacy/export': ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS'],
      'POST /privacy/delete-account': ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS'],
    });
  });

  it('payouts are a finance duty', () => {
    expect(matrix(PayoutsAdminController)).toEqual({
      'GET /admin/payouts': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
      'POST /admin/payouts/:id/approve': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
      'POST /admin/payouts/:id/paid': ['ADMIN_SUPER', 'ADMIN_FINANCE'],
    });
  });

  it('reports are open to every admin role; each report narrows it further', () => {
    expect(matrix(ReportsController)).toEqual({ 'GET /admin/reports': ALL, 'GET /admin/reports/:id': ALL });
  });

  it('no handler on either controller is left without roles', () => {
    for (const ctrl of [AdminController, KycController, RequestsController, InboxController, QuotationsController, MessagingController, OrdersController, DisputesController, LogisticsController, DisputesAdminController, PayoutsAdminController, ReportsController])
      for (const roles of Object.values(matrix(ctrl))) expect(roles?.length).toBeGreaterThan(0);
  });
});
