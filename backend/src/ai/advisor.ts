import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// An advisor turns facts into a suggestion for an administrator (FR-ADM-10). It is given only the facts it is handed, no
// contact details, and what it returns is advice: the caller stores it, labels it, and never acts on it.
export interface Advice {
  text: string;
  advisor: string;
}

export abstract class AiAdvisor {
  abstract advise(kind: string, facts: Record<string, unknown>): Promise<Advice>;
}

// Works with no outside service: a plain-language summary built from the facts with fixed rules.
export function summariseDispute(f: Record<string, any>): string {
  const lines = [
    `Dispute on an order of ${f.amount ?? 'unknown value'}, raised by the ${String(f.openedBy ?? '').toLowerCase()} as "${String(f.category ?? 'OTHER').replace(/_/g, ' ').toLowerCase()}".`,
    `Reason given: ${f.reason ?? 'none'}.`,
    `Order status before the dispute: ${String(f.priorStatus ?? '').toLowerCase().replace(/_/g, ' ')}. Shipping evidence on file: ${f.evidenceCount ?? 0}.`,
    `Responses so far: buyer ${f.buyerResponses ?? 0}, provider ${f.providerResponses ?? 0}, with ${f.photoCount ?? 0} photos.`,
  ];
  if (f.messagesFlagged) lines.push(`${f.messagesFlagged} message(s) in the conversation look like they share contact details.`);
  if (f.hoursOpen != null) lines.push(`Open for ${f.hoursOpen} hours${f.firstResponseBreached ? '; the first-response target was missed' : ''}.`);
  const gaps: string[] = [];
  if ((f.providerResponses ?? 0) === 0) gaps.push('the provider has not answered');
  if ((f.evidenceCount ?? 0) === 0) gaps.push('there is no shipping evidence');
  if (gaps.length) lines.push(`Gaps to close before deciding: ${gaps.join('; ')}.`);
  return lines.join('\n');
}

// A pre-screen of a verification case: what is missing, what has not passed the scan, what repeats or is about to
// expire. It looks at the record, never at the pictures, and a person still decides.
export function prescreenKyc(f: Record<string, any>): string {
  const lines = [`Verification case for a ${String(f.role ?? '').toLowerCase().replace(/_/g, ' ')}: ${f.documentCount ?? 0} documents submitted.`];
  const missing: string[] = f.missingRequired ?? [];
  lines.push(missing.length ? `Missing required documents: ${missing.join(', ')}.` : 'All required documents are present.');
  if (f.notClean) lines.push(`${f.notClean} document(s) have not passed the malware scan, so approval is blocked until they do.`);
  if ((f.duplicateChecksums ?? 0) > 0) lines.push(`${f.duplicateChecksums} document(s) are identical files uploaded under different types. Check that each is the right document.`);
  if ((f.expired ?? []).length) lines.push(`Already expired: ${f.expired.join(', ')}.`);
  if ((f.expiringSoon ?? []).length) lines.push(`Expiring within 60 days: ${f.expiringSoon.join(', ')}.`);
  const clean = !missing.length && !f.notClean && !(f.duplicateChecksums > 0) && !(f.expired ?? []).length;
  lines.push(clean ? 'Nothing in the record stands in the way. Open each document before deciding.' : 'Resolve the points above, or ask the applicant for more information.');
  return lines.join('\n');
}

// Suggests categories for a request by the words it shares with category names. Plain word matching, so it is a hint.
export function suggestCategories(f: Record<string, any>): string {
  const words = new Set(String(`${f.title ?? ''} ${f.description ?? ''}`).toLowerCase().match(/[a-z\u4e00-\u9fff]{3,}/g) ?? []);
  const scored = ((f.categories ?? []) as { id: string; nameEn: string; nameZh: string }[])
    .map((c) => {
      const parts = `${c.nameEn} ${c.nameZh}`.toLowerCase().match(/[a-z\u4e00-\u9fff]{3,}/g) ?? [];
      const hits = parts.filter((p) => words.has(p) || [...words].some((w) => w.length > 4 && (p.startsWith(w) || w.startsWith(p))));
      return { name: c.nameEn, hits: hits.length };
    })
    .filter((c) => c.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3);
  if (!scored.length) return 'No category stands out from the wording. Choose by reading the request.';
  return `Likely categories: ${scored.map((c) => c.name).join(', ')}. Current category: ${f.currentCategory ?? 'none'}.`;
}

@Injectable()
export class RuleAdvisor extends AiAdvisor {
  async advise(kind: string, facts: Record<string, unknown>): Promise<Advice> {
    if (kind === 'DISPUTE_SUMMARY') return { text: summariseDispute(facts), advisor: 'rules-v1' };
    if (kind === 'KYC_PRESCREEN') return { text: prescreenKyc(facts), advisor: 'rules-v1' };
    if (kind === 'REQUEST_CATEGORY') return { text: suggestCategories(facts), advisor: 'rules-v1' };
    throw new Error(`No advisor for ${kind}`);
  }
}

// Optional: a language-model service behind AI_ADVISOR_URL, which receives { kind, facts } and answers { text, model }.
// If it is not set, or it fails, the rule advisor answers so the feature never depends on the outside service.
@Injectable()
export class HttpAdvisor extends AiAdvisor {
  private readonly log = new Logger('AiAdvisor');
  constructor(private config: ConfigService, private fallback: RuleAdvisor) {
    super();
  }

  async advise(kind: string, facts: Record<string, unknown>): Promise<Advice> {
    const url = this.config.get<string>('AI_ADVISOR_URL');
    if (!url) return this.fallback.advise(kind, facts);
    try {
      const key = this.config.get<string>('AI_ADVISOR_KEY');
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ kind, facts }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new Error(`advisor answered ${r.status}`);
      const j = (await r.json()) as { text?: string; model?: string };
      if (!j.text) throw new Error('advisor gave no text');
      return { text: j.text.slice(0, 4000), advisor: j.model ?? 'external' };
    } catch (e) {
      this.log.warn(`external advisor failed, using rules: ${(e as Error).message}`);
      return this.fallback.advise(kind, facts);
    }
  }
}
