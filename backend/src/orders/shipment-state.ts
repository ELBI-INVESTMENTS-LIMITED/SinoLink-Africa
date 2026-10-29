// Pure shipment rules (FR-LOG-02). The status list is the FRD's, in the order a parcel moves through it.
export const SHIPMENT_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

// What a person can post by hand. SHIPPED comes from marking the order shipped, DELIVERED from confirming delivery,
// because both of those also move the order itself.
export const TRACKING_STATUSES = ['IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY'] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

export const SHIPMENT_MODES = ['AIR', 'SEA', 'ROAD'] as const;
export type ShipmentMode = (typeof SHIPMENT_MODES)[number];

// A parcel never moves backwards, but a further note on the same step is fine ("still in customs").
export const canAdvance = (from: string, to: string): boolean => {
  const a = SHIPMENT_STATUSES.indexOf(from as ShipmentStatus);
  const b = SHIPMENT_STATUSES.indexOf(to as ShipmentStatus);
  return a >= 0 && b >= 0 && b >= a;
};

// Estimated arrival cannot be before estimated departure.
export const validDates = (etd?: Date | null, eta?: Date | null): boolean => !etd || !eta || eta.getTime() >= etd.getTime();
