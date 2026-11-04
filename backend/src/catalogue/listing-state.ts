// Pure listing lifecycle (FR-CAT-05). No framework imports so it can be tested exhaustively.
//   Draft -> Pending Review -> (Published | Rejected);  Published <-> Hidden
// A supplier edits only Draft and Hidden listings; a rejected one goes back to Draft to be reworked.
export type ListingStatus = 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'HIDDEN' | 'REJECTED';
export type ListingAction = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE' | 'REVISE';
export type ListingActor = 'SUPPLIER' | 'ADMIN';

const T: Record<ListingStatus, Partial<Record<ListingAction, ListingStatus>>> = {
  DRAFT: { SUBMIT: 'PENDING_REVIEW' },
  PENDING_REVIEW: { APPROVE: 'PUBLISHED', REJECT: 'REJECTED' },
  PUBLISHED: { HIDE: 'HIDDEN' },
  // A hidden listing goes back through review when the supplier changes it; an administrator may simply restore it.
  HIDDEN: { SUBMIT: 'PENDING_REVIEW', RESTORE: 'PUBLISHED' },
  REJECTED: { REVISE: 'DRAFT' },
};

const ALLOWED: Record<ListingAction, ListingActor[]> = {
  SUBMIT: ['SUPPLIER'],
  REVISE: ['SUPPLIER'],
  HIDE: ['SUPPLIER', 'ADMIN'],
  APPROVE: ['ADMIN'],
  REJECT: ['ADMIN'],
  RESTORE: ['ADMIN'],
};

export function nextListingStatus(current: ListingStatus, action: ListingAction): ListingStatus {
  const next = T[current][action];
  if (!next) throw new Error(`Cannot ${action} a listing in status ${current}`);
  return next;
}

export const canListingTransition = (s: ListingStatus, a: ListingAction) => T[s][a] !== undefined;
export const actorMayListing = (actor: ListingActor, action: ListingAction) => ALLOWED[action].includes(actor);

/** Suppliers may change content only while the listing is a draft or hidden (FR-CAT-05). */
export const canEditListing = (s: ListingStatus) => s === 'DRAFT' || s === 'HIDDEN';

/** Only published listings are visible to buyers (FR-CAT-02). */
export const visibleToBuyers = (s: ListingStatus) => s === 'PUBLISHED';

export const MAX_LISTING_IMAGES = 8; // SRS FR-CAT-01
export const AVAILABILITY = ['IN_STOCK', 'MADE_TO_ORDER', 'LIMITED'] as const;
export type Availability = (typeof AVAILABILITY)[number];
