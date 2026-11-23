import PDFDocument from 'pdfkit';
import { fontFor } from '../reports/pdf-text';
import { minorToDecimal } from '../reports/report-format';

// Receipts (FR-ORD). The model is built from stored figures only, never recomputed, so a receipt always shows
// exactly what the buyer was charged. Building the model is pure and tested; rendering is the thin layer below.
export interface ReceiptInput {
  orderId: string;
  status: string;
  paidAt: Date;
  title: string;
  quantity: number | null;
  buyerName: string | null;
  providerName: string | null;
  paymentRef: string | null;
  quote: {
    currency: string; itemMinor: bigint; shippingMinor: bigint; otherMinor: bigint; feeMinor: bigint; feeBps: number;
    totalMinor: bigint; buyerCurrency: string; fxRate: string | null; buyerTotalMinor: bigint;
  };
  exponents: Record<string, number>;
  reference?: string | null;
}

export interface ReceiptLine {
  label: string;
  value: string;
  strong?: boolean;
}

export interface ReceiptModel {
  kind: 'RECEIPT' | 'STATEMENT';
  number: string;
  heading: string;
  banner: string | null;
  meta: ReceiptLine[];
  lines: ReceiptLine[];
  footer: string;
}

// Readable amounts for people: thousands separators on the whole part (the CSV and XLSX exports stay machine-friendly).
const fmt = (minor: bigint, cur: string, exps: Record<string, number>) => {
  const [whole, frac] = minorToDecimal(minor, exps[cur] ?? 2).split('.');
  return `${cur} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac !== undefined ? `.${frac}` : ''}`;
};
// The order's SLA-YYYYMM-NNNNNN reference when it has one, else the short code older orders were known by.
const ref = (i: { orderId: string; reference?: string | null }) => i.reference ?? i.orderId.slice(0, 8).toUpperCase();

export function buildReceipt(role: 'BUYER' | 'PROVIDER', i: ReceiptInput): ReceiptModel {
  const q = i.quote;
  const f = (m: bigint) => fmt(m, q.currency, i.exponents);
  const refunded = i.status === 'REFUNDED' || i.status === 'CANCELLED';
  const meta: ReceiptLine[] = [
    { label: 'Order', value: ref(i) },
    { label: 'Date paid', value: i.paidAt.toISOString().slice(0, 10) },
    { label: 'Item', value: i.quantity ? `${i.title} (x${i.quantity})` : i.title },
    { label: role === 'BUYER' ? 'Sold by' : 'Bought by', value: (role === 'BUYER' ? i.providerName : i.buyerName) ?? 'Account holder' },
  ];
  if (i.paymentRef) meta.push({ label: 'Payment reference', value: i.paymentRef });

  if (role === 'BUYER') {
    const lines: ReceiptLine[] = [
      { label: 'Goods', value: f(q.itemMinor) },
      { label: 'Shipping', value: f(q.shippingMinor) },
      { label: 'Other charges', value: f(q.otherMinor) },
      { label: `Platform fee (${(q.feeBps / 100).toFixed(2)}%)`, value: f(q.feeMinor) },
      { label: 'Total in quotation currency', value: f(q.totalMinor), strong: q.currency === q.buyerCurrency },
    ];
    if (q.currency !== q.buyerCurrency) {
      lines.push({ label: `Exchange rate (1 ${q.currency})`, value: `${q.fxRate ?? ''} ${q.buyerCurrency}` });
      lines.push({ label: 'Total charged', value: fmt(q.buyerTotalMinor, q.buyerCurrency, i.exponents), strong: true });
    }
    return {
      kind: 'RECEIPT', number: `R-${ref(i)}`, heading: 'Payment receipt',
      banner: refunded ? 'This order was refunded. The amount below was returned to the buyer.' : null,
      meta, lines,
      footer: 'Your payment is held in escrow and released to the provider once you confirm delivery. Keep this receipt for your records.',
    };
  }

  // The provider sees what they quoted and what the platform keeps, in the currency they quoted in.
  const net = q.itemMinor + q.shippingMinor + q.otherMinor;
  return {
    kind: 'STATEMENT', number: `S-${ref(i)}`, heading: 'Sale statement',
    banner: refunded ? 'This order was refunded. No payout is due.' : null,
    meta,
    lines: [
      { label: 'Goods', value: f(q.itemMinor) },
      { label: 'Shipping', value: f(q.shippingMinor) },
      { label: 'Other charges', value: f(q.otherMinor) },
      { label: 'Quoted amount (your earnings before fees)', value: f(net), strong: true },
      { label: `Platform fee (${(q.feeBps / 100).toFixed(2)}%), paid by the buyer`, value: f(q.feeMinor) },
      { label: 'Buyer paid in total', value: f(q.totalMinor) },
    ],
    footer: 'The platform fee is added to the buyer\'s total; it is not deducted from your quoted amount. Payouts are made after the buyer confirms delivery.',
  };
}

const GREEN = '#0b6b3a';

export function renderReceipt(m: ReceiptModel, generatedAt = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${m.heading} ${m.number}`, Author: 'SinoLinkAfrica' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    doc.rect(0, 0, doc.page.width, 70).fill(GREEN);
    doc.fillColor('#ffffff').fontSize(20).text(fontFor(doc, 'SinoLinkAfrica', true), left, 26);
    doc.fillColor('#111111').fontSize(18).text(fontFor(doc, m.heading, true), left, 100);
    doc.fontSize(10).fillColor('#555555').text(fontFor(doc, `${m.number}  ·  Issued ${generatedAt.toISOString().slice(0, 10)}`), left, 124);

    let y = 150;
    if (m.banner) {
      doc.rect(left, y, width, 30).fill('#fdf0cc');
      doc.fillColor('#7a5600').fontSize(10).text(fontFor(doc, m.banner), left + 10, y + 10, { width: width - 20 });
      y += 44;
    }
    const row = (l: ReceiptLine, shade: boolean) => {
      if (shade) doc.rect(left, y - 4, width, 22).fill('#f1f6f3');
      doc.fillColor('#111111').fontSize(10.5);
      doc.text(fontFor(doc, l.label, l.strong), left + 8, y, { width: width * 0.55, lineBreak: false, ellipsis: true });
      doc.text(fontFor(doc, l.value, l.strong), left + width * 0.55, y, { width: width * 0.45 - 8, align: 'right', lineBreak: false, ellipsis: true });
      y += 22;
    };
    m.meta.forEach((l, i) => row(l, i % 2 === 1));
    y += 14;
    doc.moveTo(left, y).lineTo(left + width, y).strokeColor(GREEN).lineWidth(1.5).stroke();
    y += 12;
    m.lines.forEach((l, i) => row(l, i % 2 === 1));
    y += 20;
    doc.fillColor('#555555').fontSize(9).text(fontFor(doc, m.footer), left, y, { width });
    doc.end();
  });
}
