// Legal documents people must accept (privacy law, FR-AUTH consent). Pure so the rules are tested without a database.
export type LegalDocument = 'TERMS' | 'PRIVACY';
export const DOCUMENTS: LegalDocument[] = ['TERMS', 'PRIVACY'];

// The version in force is configuration, not code: publishing a new text means changing the version here (environment)
// and bumping it, after which everyone is asked to accept again.
export function currentVersions(env: Record<string, string | undefined> = process.env): Record<LegalDocument, string> {
  return { TERMS: env.LEGAL_TERMS_VERSION || '2026-10-01', PRIVACY: env.LEGAL_PRIVACY_VERSION || '2026-10-01' };
}

export interface Accepted {
  document: string;
  version: string;
}

// Documents whose current version this person has not accepted yet.
export function pendingDocuments(accepted: Accepted[], versions = currentVersions()): LegalDocument[] {
  return DOCUMENTS.filter((d) => !accepted.some((a) => a.document === d && a.version === versions[d]));
}

export const isDocument = (v: unknown): v is LegalDocument => DOCUMENTS.includes(v as LegalDocument);
