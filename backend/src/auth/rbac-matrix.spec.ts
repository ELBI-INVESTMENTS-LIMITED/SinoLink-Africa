import 'reflect-metadata';
import { AdminController } from '../admin/admin.controller';
import { KycController } from '../kyc/kyc.controller';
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

  it('no handler on either controller is left without roles', () => {
    for (const ctrl of [AdminController, KycController])
      for (const roles of Object.values(matrix(ctrl))) expect(roles?.length).toBeGreaterThan(0);
  });
});
