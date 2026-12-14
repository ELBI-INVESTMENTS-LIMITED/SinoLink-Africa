import { ConfigService } from '@nestjs/config';
import { IdentityVerifier, VerificationInput, VerificationOutcome, VerificationResult } from './identity-verifier';

// Stand-in vendor for development, tests and demos. It reads no images. A document past its expiry date fails;
// otherwise the answer is KYC_FAKE_OUTCOME (pass | fail | review, default review) so each path can be exercised.
export class FakeIdentityVerifier extends IdentityVerifier {
  readonly name = 'fake';
  constructor(private config: ConfigService) {
    super();
  }

  async verify(input: VerificationInput): Promise<VerificationResult> {
    const reference = `fake-${input.caseId.slice(0, 8)}`;
    const now = Date.now();
    const expired = input.documents.filter((d) => d.expiryDate && d.expiryDate.getTime() < now);
    if (expired.length) return { outcome: 'FAIL', reasons: expired.map((d) => `${d.docType} has expired`), reference };
    const want = (this.config.get<string>('KYC_FAKE_OUTCOME') ?? 'review').toUpperCase();
    const outcome: VerificationOutcome = want === 'PASS' || want === 'FAIL' ? want : 'REVIEW';
    const reasons = {
      PASS: ['Fake vendor: documents accepted'],
      FAIL: ['Fake vendor: documents rejected'],
      REVIEW: ['Fake vendor: needs a person to look'],
    }[outcome];
    return { outcome, reasons, reference };
  }
}
