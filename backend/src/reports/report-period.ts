import { AppError } from '../common/app-error';

export const MAX_RANGE_DAYS = 366;
const DAY = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface Period {
  from: string; // inclusive, YYYY-MM-DD (UTC)
  to: string; // inclusive, YYYY-MM-DD (UTC)
  start: Date; // from at 00:00 UTC
  endExclusive: Date; // the day after `to` at 00:00 UTC
}

const parseDay = (s: string) => {
  if (!ISO_DATE.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  // Rejects things like 2026-02-31, which Date would silently roll into March.
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
};

// Reports cover whole UTC days. With no dates given, the last 30 days up to and including today.
export function parsePeriod(from: string | undefined, to: string | undefined, now = new Date()): Period {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = to ? parseDay(to) : today;
  const start = from ? parseDay(from) : end && new Date(end.getTime() - 29 * DAY);
  if (!start || !end) throw new AppError('VALIDATION_FAILED', 'Dates must look like 2026-10-31.', 400, [{ field: !start ? 'from' : 'to', issue: 'invalid' }]);
  if (start > end) throw new AppError('VALIDATION_FAILED', 'The start date is after the end date.', 400, [{ field: 'from', issue: 'after_to' }]);
  if ((end.getTime() - start.getTime()) / DAY + 1 > MAX_RANGE_DAYS)
    throw new AppError('VALIDATION_FAILED', `Choose a period of at most ${MAX_RANGE_DAYS} days.`, 400, [{ field: 'from', issue: 'range_too_long' }]);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), start, endExclusive: new Date(end.getTime() + DAY) };
}
