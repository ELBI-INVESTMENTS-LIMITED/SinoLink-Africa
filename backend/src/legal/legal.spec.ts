import { currentVersions, isDocument, pendingDocuments } from './legal';

describe('legal versions', () => {
  it('defaults to a fixed version and can be overridden per document', () => {
    expect(currentVersions({})).toEqual({ TERMS: '2026-10-01', PRIVACY: '2026-10-01' });
    expect(currentVersions({ LEGAL_TERMS_VERSION: '2027-01-15' })).toEqual({ TERMS: '2027-01-15', PRIVACY: '2026-10-01' });
  });
});

describe('pendingDocuments', () => {
  const v = { TERMS: '2', PRIVACY: '1' } as const;
  it('asks for everything from someone who accepted nothing', () => {
    expect(pendingDocuments([], v)).toEqual(['TERMS', 'PRIVACY']);
  });
  it('asks for nothing once the current versions are accepted', () => {
    expect(pendingDocuments([{ document: 'TERMS', version: '2' }, { document: 'PRIVACY', version: '1' }], v)).toEqual([]);
  });
  it('asks again for a document whose version moved on, and only that one', () => {
    expect(pendingDocuments([{ document: 'TERMS', version: '1' }, { document: 'PRIVACY', version: '1' }], v)).toEqual(['TERMS']);
  });
  it('acceptance of one document never counts for the other', () => {
    expect(pendingDocuments([{ document: 'PRIVACY', version: '2' }], v)).toEqual(['TERMS', 'PRIVACY']);
  });
});

describe('isDocument', () => {
  it('knows the documents', () => {
    expect(isDocument('TERMS')).toBe(true);
    expect(isDocument('COOKIES')).toBe(false);
    expect(isDocument(undefined)).toBe(false);
  });
});
