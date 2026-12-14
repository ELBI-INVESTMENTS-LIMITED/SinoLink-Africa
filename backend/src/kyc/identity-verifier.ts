// Identity verification adapter (FR-KYC-06). A real vendor (Smile ID, Dojah, Sumsub, ...) plugs in behind this;
// business code never sees the vendor's API. Until one is chosen, KYC_AUTO stays off or uses the fake vendor.
export type VerificationOutcome = 'PASS' | 'FAIL' | 'REVIEW';

export interface VerificationInput {
  caseId: string;
  userId: string;
  documents: { docType: string; storageKey: string; expiryDate: Date | null }[];
}

export interface VerificationResult {
  outcome: VerificationOutcome; // PASS and FAIL are clear; REVIEW means a person must look
  reasons: string[]; // short, human-readable; shown in the audit trail
  reference?: string; // the vendor's own id for the check, kept for support requests
}

export abstract class IdentityVerifier {
  abstract readonly name: string;
  abstract verify(input: VerificationInput): Promise<VerificationResult>;
}
