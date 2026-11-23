// Pure request lifecycle (FR-REQ). No framework imports so it can be tested exhaustively.
export type RequestStatus = 'DRAFT' | 'OPEN' | 'ACCEPTED' | 'EXPIRED' | 'CANCELLED';
export type RequestAction = 'PUBLISH' | 'ACCEPT' | 'EXPIRE' | 'CANCEL';

const TRANSITIONS: Record<RequestStatus, Partial<Record<RequestAction, RequestStatus>>> = {
  DRAFT: { PUBLISH: 'OPEN', CANCEL: 'CANCELLED' },
  OPEN: { ACCEPT: 'ACCEPTED', EXPIRE: 'EXPIRED', CANCEL: 'CANCELLED' },
  ACCEPTED: {},
  EXPIRED: {},
  CANCELLED: {},
};

export function nextStatus(current: RequestStatus, action: RequestAction): RequestStatus {
  const next = TRANSITIONS[current][action];
  if (!next) throw new Error(`Cannot ${action} a request in status ${current}`);
  return next;
}

export const canEdit = (s: RequestStatus) => s === 'DRAFT';
export const acceptsQuotations = (s: RequestStatus) => s === 'OPEN';

export const MAX_IMAGES = 5;
export const MAX_LINKS = 3;

// Only plain web links are kept; anything else (javascript:, file:, intent:) is refused.
export function isSafeLink(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && raw.length <= 2000;
  } catch {
    return false;
  }
}

// FR-REQ-08: the stages a buyer sees. The stored status stays simple (it drives the rules above); the stage is worked out
// from it plus what has happened since: whether any provider has opened the request, whether quotations have arrived,
// and whether the order that came from it has finished.
export type RequestStage = 'DRAFT' | 'SUBMITTED' | 'SOURCING' | 'QUOTATION_RECEIVED' | 'ACCEPTED' | 'CLOSED' | 'CANCELLED' | 'EXPIRED';

export function requestStage(status: RequestStatus, f: { quotations: number; viewedByProvider: boolean; orderFinished?: boolean }): RequestStage {
  switch (status) {
    case 'DRAFT': return 'DRAFT';
    case 'OPEN': return f.quotations > 0 ? 'QUOTATION_RECEIVED' : f.viewedByProvider ? 'SOURCING' : 'SUBMITTED';
    case 'ACCEPTED': return f.orderFinished ? 'CLOSED' : 'ACCEPTED';
    case 'EXPIRED': return 'EXPIRED';
    case 'CANCELLED': return 'CANCELLED';
  }
}
