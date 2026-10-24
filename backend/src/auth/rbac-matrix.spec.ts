import 'reflect-metadata';
import { AdminController } from '../admin/admin.controller';
import { KycController } from '../kyc/kyc.controller';
import { MessagingController } from '../messaging/messaging.controller';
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
    out[`${verb} /${base}${path === '/' ? '' : '/' + path}`] = Reflect.getMetadata(ROLES_KEY, fn) ?? classRoles;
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
      'POST /admin/users/:id/status': ['ADMIN_SUPER', 'ADMIN_SUPPORT'],
      'POST /admin/admins': SUPER,
      'GET /admin/audit': REVIEW,
      'GET /admin/audit/verify': REVIEW,
      'GET /admin/config': SUPER,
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

  it('provider KYC API is limited to provider roles', () => {
    const m = matrix(KycController);
    expect(Object.keys(m)).toHaveLength(4);
    for (const roles of Object.values(m)) expect(roles).toEqual(PROVIDER);
  });

  it('sourcing requests are buyer-only and the inbox is for sourcing providers', () => {
    for (const roles of Object.values(matrix(RequestsController))) expect(roles).toEqual(BUYER);
    expect(Object.keys(matrix(RequestsController))).toHaveLength(10);
    for (const roles of Object.values(matrix(InboxController))) expect(roles).toEqual(SOURCING_PROVIDER);
  });

  it('quotation actions are split by side', () => {
    expect(matrix(QuotationsController)).toEqual({
      'GET /quotations/mine': SOURCING_PROVIDER,
      'POST /quotations/:id/withdraw': SOURCING_PROVIDER,
      'POST /quotations/:id/accept': BUYER,
    });
  });

  it('messaging is open to buyers and sourcing providers only', () => {
    for (const roles of Object.values(matrix(MessagingController))) expect(roles).toEqual([...BUYER, ...SOURCING_PROVIDER]);
  });

  it('no handler on either controller is left without roles', () => {
    for (const ctrl of [AdminController, KycController, RequestsController, InboxController, QuotationsController, MessagingController])
      for (const roles of Object.values(matrix(ctrl))) expect(roles?.length).toBeGreaterThan(0);
  });
});
