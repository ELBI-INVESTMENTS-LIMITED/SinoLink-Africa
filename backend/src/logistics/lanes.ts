// Pure lane rules for shipment requests (FR-LOG-04). A lane is "origin country - destination country", for example
// CN-KE. No framework imports, so the matching is tested without a database.
export const LANE_PATTERN = /^[A-Z]{2}-[A-Z]{2}$/;

export const laneOf = (origin: string, destination: string): string => `${origin.toUpperCase()}-${destination.toUpperCase()}`;

export interface PartnerCoverage {
  lanes: string[];
  modes: string[];
}

export interface RequestRoute {
  originCountry: string;
  destinationCountry: string;
  mode?: string | null;
}

// A partner sees a request when it serves that lane and, if the request names a way of moving the goods, does that too.
// A partner that listed no modes is taken to do any.
export function partnerCovers(p: PartnerCoverage, r: RequestRoute): boolean {
  if (!p.lanes.includes(laneOf(r.originCountry, r.destinationCountry))) return false;
  if (r.mode && p.modes.length > 0 && !p.modes.includes(r.mode)) return false;
  return true;
}

// Lanes as entered: trimmed, upper-cased, no duplicates, and nothing that is not a lane.
export function cleanLanes(input: string[] | undefined): string[] {
  return [...new Set((input ?? []).map((l) => l.trim().toUpperCase()).filter((l) => LANE_PATTERN.test(l)))];
}
