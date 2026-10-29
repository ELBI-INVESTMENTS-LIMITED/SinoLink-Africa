import { canAdvance, SHIPMENT_STATUSES, TRACKING_STATUSES, validDates } from './shipment-state';

describe('shipment status rules', () => {
  it('lists the FRD statuses in the order a parcel moves through them', () => {
    expect(SHIPMENT_STATUSES).toEqual(['SHIPPED', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  });
  it('only lets people post the steps that do not also move the order', () => {
    expect(TRACKING_STATUSES).toEqual(['IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY']);
  });
  it('moves forward or stays, and never goes back', () => {
    expect(canAdvance('SHIPPED', 'IN_TRANSIT')).toBe(true);
    expect(canAdvance('IN_TRANSIT', 'IN_TRANSIT')).toBe(true);
    expect(canAdvance('SHIPPED', 'OUT_FOR_DELIVERY')).toBe(true);
    expect(canAdvance('CUSTOMS', 'IN_TRANSIT')).toBe(false);
    expect(canAdvance('DELIVERED', 'CUSTOMS')).toBe(false);
  });
  it('refuses a status it does not know', () => {
    expect(canAdvance('SHIPPED', 'LOST')).toBe(false);
    expect(canAdvance('LOST', 'IN_TRANSIT')).toBe(false);
  });
  it('does not allow arrival before departure', () => {
    expect(validDates(new Date('2026-11-01'), new Date('2026-11-10'))).toBe(true);
    expect(validDates(new Date('2026-11-10'), new Date('2026-11-01'))).toBe(false);
    expect(validDates(null, new Date('2026-11-01'))).toBe(true);
    expect(validDates(new Date('2026-11-01'), undefined)).toBe(true);
  });
});
