import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';
import { Actor } from './admin.service';

// FR-ADM-06 master data. Each resource names its Prisma delegate, primary key and the fields an admin may write.
const RESOURCES = {
  categories: { model: 'category', pk: 'id', fields: ['parentId', 'nameEn', 'nameZh', 'active', 'sortOrder'], order: { sortOrder: 'asc' } },
  countries: { model: 'country', pk: 'code', fields: ['code', 'name', 'dialCode', 'active'], order: { code: 'asc' } },
  cities: { model: 'city', pk: 'id', fields: ['countryCode', 'name', 'active', 'sortOrder'], order: { name: 'asc' } },
  currencies: { model: 'currency', pk: 'code', fields: ['code', 'name', 'minorUnit', 'active'], order: { code: 'asc' } },
  checklists: { model: 'kycChecklistItem', pk: 'id', fields: ['role', 'country', 'docType', 'required', 'sortOrder', 'active'], order: { sortOrder: 'asc' } },
  'fx-rates': { model: 'fxRate', pk: 'id', fields: ['base', 'quote', 'rate', 'asOf', 'source'], order: { asOf: 'desc' } },
} as const;

export type ResourceName = keyof typeof RESOURCES;
export const isResource = (n: string): n is ResourceName => n in RESOURCES;

@Injectable()
export class MasterDataService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // The delegates share a shape but not a type, so the dynamic access is confined to this helper.
  private db(name: ResourceName) {
    return (this.prisma as any)[RESOURCES[name].model] as {
      findMany(a: unknown): Promise<unknown[]>;
      findUnique(a: unknown): Promise<unknown>;
      create(a: unknown): Promise<any>;
      update(a: unknown): Promise<any>;
    };
  }

  list(name: ResourceName) {
    return this.db(name).findMany({ orderBy: RESOURCES[name].order, take: 500 });
  }

  private pick(name: ResourceName, body: Record<string, unknown>) {
    const data: Record<string, unknown> = {};
    for (const f of RESOURCES[name].fields) if (body[f] !== undefined) data[f] = body[f];
    if (name === 'fx-rates' && data.asOf) data.asOf = new Date(data.asOf as string);
    if (name === 'fx-rates' && (!(Number(data.rate) > 0))) throw new AppError('VALIDATION_FAILED', 'rate must be positive.', 400);
    return data;
  }

  async create(actor: Actor, name: ResourceName, body: Record<string, unknown>) {
    const data = this.pick(name, body);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await (tx as any)[RESOURCES[name].model].create({ data });
        await this.record(actor, name, row, undefined, tx);
        return row;
      });
    } catch (e) {
      throw this.translate(e);
    }
  }

  async update(actor: Actor, name: ResourceName, id: string, body: Record<string, unknown>) {
    const pk = RESOURCES[name].pk;
    const data = this.pick(name, body);
    delete data[pk]; // keys are immutable
    try {
      return await this.prisma.$transaction(async (tx) => {
        const model = (tx as any)[RESOURCES[name].model];
        const before = await model.findUnique({ where: { [pk]: id } });
        if (!before) throw new AppError('NOT_FOUND', 'Record not found.', 404);
        const row = await model.update({ where: { [pk]: id }, data });
        await this.record(actor, name, row, before, tx);
        return row;
      });
    } catch (e) {
      throw this.translate(e);
    }
  }

  private record(actor: Actor, name: ResourceName, row: any, before: unknown, tx: Prisma.TransactionClient) {
    return this.audit.record({
      actorId: actor.id, actorRole: actor.role, action: before ? 'MASTER_DATA_UPDATED' : 'MASTER_DATA_CREATED',
      entityType: RESOURCES[name].model, entityId: String(row[RESOURCES[name].pk]),
      before, after: row, ip: actor.ip, correlationId: actor.correlationId,
    }, tx);
  }

  private translate(e: unknown) {
    if (e instanceof AppError) return e;
    const code = (e as { code?: string })?.code;
    if (code === 'P2002') return new AppError('DUPLICATE', 'A record with these values already exists.', 409);
    if (code === 'P2003' || code === 'P2007' || code === 'P2009') return new AppError('VALIDATION_FAILED', 'Invalid values.', 400);
    if (e instanceof Prisma.PrismaClientValidationError) return new AppError('VALIDATION_FAILED', 'Invalid or missing fields.', 400);
    return e;
  }
}
