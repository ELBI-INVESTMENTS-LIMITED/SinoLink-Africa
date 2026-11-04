import { actorMayListing, canEditListing, canListingTransition, ListingAction, ListingStatus, nextListingStatus, visibleToBuyers } from './listing-state';

const STATUSES: ListingStatus[] = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'HIDDEN', 'REJECTED'];
const ACTIONS: ListingAction[] = ['SUBMIT', 'APPROVE', 'REJECT', 'HIDE', 'RESTORE', 'REVISE'];

describe('listing lifecycle (FR-CAT-05)', () => {
  it('follows draft, review, then published or rejected', () => {
    expect(nextListingStatus('DRAFT', 'SUBMIT')).toBe('PENDING_REVIEW');
    expect(nextListingStatus('PENDING_REVIEW', 'APPROVE')).toBe('PUBLISHED');
    expect(nextListingStatus('PENDING_REVIEW', 'REJECT')).toBe('REJECTED');
  });

  it('lets a published listing be hidden and come back, and a rejected one be reworked', () => {
    expect(nextListingStatus('PUBLISHED', 'HIDE')).toBe('HIDDEN');
    expect(nextListingStatus('HIDDEN', 'RESTORE')).toBe('PUBLISHED');
    expect(nextListingStatus('HIDDEN', 'SUBMIT')).toBe('PENDING_REVIEW');
    expect(nextListingStatus('REJECTED', 'REVISE')).toBe('DRAFT');
  });

  it('refuses every move not in the table', () => {
    const allowed = new Set(['DRAFT:SUBMIT', 'PENDING_REVIEW:APPROVE', 'PENDING_REVIEW:REJECT', 'PUBLISHED:HIDE', 'HIDDEN:SUBMIT', 'HIDDEN:RESTORE', 'REJECTED:REVISE']);
    for (const s of STATUSES)
      for (const a of ACTIONS) {
        expect(canListingTransition(s, a)).toBe(allowed.has(`${s}:${a}`));
        if (!allowed.has(`${s}:${a}`)) expect(() => nextListingStatus(s, a)).toThrow();
      }
  });

  it('keeps moderation with administrators and authoring with the supplier', () => {
    for (const a of ['APPROVE', 'REJECT', 'RESTORE'] as const) {
      expect(actorMayListing('ADMIN', a)).toBe(true);
      expect(actorMayListing('SUPPLIER', a)).toBe(false);
    }
    for (const a of ['SUBMIT', 'REVISE'] as const) {
      expect(actorMayListing('SUPPLIER', a)).toBe(true);
      expect(actorMayListing('ADMIN', a)).toBe(false);
    }
    expect(actorMayListing('SUPPLIER', 'HIDE')).toBe(true);
    expect(actorMayListing('ADMIN', 'HIDE')).toBe(true);
  });

  it('lets a supplier edit only drafts and hidden listings', () => {
    expect(STATUSES.filter(canEditListing)).toEqual(['DRAFT', 'HIDDEN']);
  });

  it('shows buyers only published listings (FR-CAT-02)', () => {
    expect(STATUSES.filter(visibleToBuyers)).toEqual(['PUBLISHED']);
  });
});
