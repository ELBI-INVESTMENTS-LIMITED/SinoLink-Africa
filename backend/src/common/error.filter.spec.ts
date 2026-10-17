import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { AppError } from './app-error';
import { buildEnvelope } from './error.filter';
import { decodeCursor, encodeCursor, toPage } from './pagination';

describe('error envelope', () => {
  it('uses the stable code of an AppError', () => {
    const e = buildEnvelope(new AppError('QUOTATION_EXPIRED', 'This quotation has expired.', 409, [{ field: 'quotation_id', issue: 'expired' }]), 'c1').error;
    expect(e).toMatchObject({ code: 'QUOTATION_EXPIRED', status: 409, retryable: false, correlation_id: 'c1' });
    expect(e.details).toHaveLength(1);
  });

  it('turns class-validator message arrays into details', () => {
    const e = buildEnvelope(new BadRequestException(['email must be an email', 'password too short']), 'c2').error;
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.details.map((d) => d.issue)).toEqual(['email must be an email', 'password too short']);
  });

  it('maps HTTP exceptions to codes and keeps the message', () => {
    expect(buildEnvelope(new NotFoundException('Nope'), 'c').error).toMatchObject({ code: 'NOT_FOUND', message: 'Nope', status: 404 });
    expect(buildEnvelope(new ConflictException('Account already exists'), 'c').error.code).toBe('CONFLICT');
  });

  it('marks 429 retryable', () => {
    expect(buildEnvelope(new HttpException('slow down', 429), 'c').error.retryable).toBe(true);
  });

  it('never leaks internals for unexpected errors', () => {
    const e = buildEnvelope(new Error('connect ECONNREFUSED 10.0.0.5:5432'), 'c').error;
    expect(e).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(e.message).not.toContain('ECONNREFUSED');
  });
});

describe('cursor pagination', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}` }));

  it('returns next_cursor only when more rows exist', () => {
    const p = toPage(rows(4), 3);
    expect(p.items).toHaveLength(3);
    expect(decodeCursor(p.next_cursor!)).toBe('id2');
    expect(toPage(rows(3), 3).next_cursor).toBeNull();
  });

  it('round-trips and rejects garbage', () => {
    expect(decodeCursor(encodeCursor('abc'))).toBe('abc');
    expect(decodeCursor(undefined)).toBeUndefined();
    expect(() => decodeCursor('')).not.toThrow();
  });
});
