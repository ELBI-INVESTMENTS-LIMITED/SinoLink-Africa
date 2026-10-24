import { parsePeriod } from './report-period';

const now = new Date('2026-10-24T15:30:00Z');

describe('parsePeriod', () => {
  it('defaults to the last 30 days including today', () => {
    const p = parsePeriod(undefined, undefined, now);
    expect(p.to).toBe('2026-10-24');
    expect(p.from).toBe('2026-09-25');
    expect(p.endExclusive.toISOString()).toBe('2026-10-25T00:00:00.000Z');
  });
  it('treats both dates as inclusive whole UTC days', () => {
    const p = parsePeriod('2026-10-01', '2026-10-01', now);
    expect(p.start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(p.endExclusive.toISOString()).toBe('2026-10-02T00:00:00.000Z');
  });
  it('rejects malformed, impossible and reversed dates', () => {
    for (const bad of ['2026-13-01', '2026-02-31', '10/01/2026', 'yesterday', '2026-1-1'])
      expect(() => parsePeriod(bad, '2026-10-24', now)).toThrow(/Dates must/);
    expect(() => parsePeriod('2026-10-24', '2026-10-01', now)).toThrow(/after/);
  });
  it('limits the range to a year', () => {
    expect(() => parsePeriod('2025-01-01', '2026-10-24', now)).toThrow(/at most/);
    expect(() => parsePeriod('2025-10-24', '2026-10-24', now)).not.toThrow();
  });
});
