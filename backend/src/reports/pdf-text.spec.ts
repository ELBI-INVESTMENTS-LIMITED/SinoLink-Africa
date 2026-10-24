import PDFDocument from 'pdfkit';
import { fontFor, findCjkFont, needsCjk, resetFontCache } from './pdf-text';
import { toPdf } from './report-format';
import { buildReceipt, renderReceipt } from '../orders/receipt';

const doc = () => new PDFDocument();
const hasFont = findCjkFont() !== null;

describe('needsCjk', () => {
  it('leaves Western text alone and flags Chinese', () => {
    for (const ok of ['Acme Ltd', 'Café Müller', 'Price – 5 € “quoted”']) expect(needsCjk(ok)).toBe(false);
    for (const cjk of ['深圳太阳能', 'Acme 深圳', 'Привет']) expect(needsCjk(cjk)).toBe(true);
  });
});

describe('without a CJK font installed', () => {
  afterEach(() => resetFontCache(undefined));
  it('replaces characters it cannot draw instead of printing garbage', () => {
    resetFontCache(null);
    expect(fontFor(doc(), 'Acme 深圳 Ltd')).toBe('Acme ?? Ltd');
    expect(fontFor(doc(), 'Plain text')).toBe('Plain text');
  });
  it('still produces valid PDFs', async () => {
    resetFontCache(null);
    const pdf = await renderReceipt(buildReceipt('BUYER', {
      orderId: 'abcdef12-0000', status: 'PAID', paidAt: new Date(), title: '太阳能板', quantity: 1, buyerName: '阿明', providerName: '深圳太阳能', paymentRef: null,
      quote: { currency: 'USD', itemMinor: 100n, shippingMinor: 0n, otherMinor: 0n, feeMinor: 3n, feeBps: 300, totalMinor: 103n, buyerCurrency: 'USD', fxRate: null, buyerTotalMinor: 103n }, exponents: { USD: 2 },
    }));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('strips control characters that can corrupt a page', () => {
    expect(fontFor(doc(), 'a\u0000b\u0007c')).toBe('abc');
  });
});

(hasFont ? describe : describe.skip)('with a CJK font installed', () => {
  it('keeps the Chinese text and embeds the font', async () => {
    expect(fontFor(doc(), '深圳太阳能')).toBe('深圳太阳能');
    const pdf = await toPdf({
      title: 'Orders', generatedAt: '2026-10-24T10:00:00.000Z', period: null,
      columns: [{ key: 'name', label: 'Provider', type: 'text' }], rows: [{ name: '深圳太阳能' }, { name: 'Plain' }],
    });
    expect(pdf.toString('latin1')).toMatch(/\/FontFile2|\/FontFile3/); // an embedded font program
  });
});
