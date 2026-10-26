import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { fontFor } from './pdf-text';

// A report is a title, typed columns and plain rows. The renderers below turn the same result into CSV, XLSX or PDF,
// so a figure is computed once and every format shows the same number.
export type ColumnType = 'text' | 'int' | 'money' | 'date';
export interface Column {
  key: string;
  label: string;
  type: ColumnType;
}
export type Cell = string | number | null;
export interface ReportResult {
  title: string;
  generatedAt: string; // ISO
  period: { from: string; to: string } | null;
  columns: Column[];
  rows: Record<string, Cell>[];
  note?: string;
  truncated?: boolean;
}

export const MAX_ROWS = 50_000;

// Integer minor units to a decimal string, using the currency's own number of decimals. No floating point.
export function minorToDecimal(minor: bigint | string | number, exponent: number): string {
  const v = BigInt(minor);
  const neg = v < 0n;
  let digits = (neg ? -v : v).toString().padStart(exponent + 1, '0');
  if (exponent > 0) digits = `${digits.slice(0, digits.length - exponent)}.${digits.slice(digits.length - exponent)}`;
  return neg ? `-${digits}` : digits;
}

// Spreadsheet programs run text that starts with = + - @ as a formula. Report data includes names typed by
// users, so any such cell is neutralised with a leading apostrophe (OWASP CSV injection).
export function safeCell(v: Cell, type: ColumnType): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (type === 'text' && /^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

const csvQuote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function toCsv(r: ReportResult): string {
  const lines = [r.columns.map((c) => csvQuote(c.label)).join(',')];
  for (const row of r.rows) lines.push(r.columns.map((c) => csvQuote(safeCell(row[c.key] ?? null, c.type))).join(','));
  // BOM so Excel opens UTF-8 (Chinese names) correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export async function toXlsx(r: ReportResult): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SinoLinkAfrica';
  wb.created = new Date(r.generatedAt);
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  ws.columns = r.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, c.label.length + 4) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of r.rows) {
    ws.addRow(
      Object.fromEntries(
        r.columns.map((c) => {
          const v = row[c.key] ?? null;
          // Counts stay numeric so they can be summed; money stays text so no digit is ever rounded by a float.
          if (c.type === 'int' && v !== null) return [c.key, Number(v)];
          return [c.key, safeCell(v, c.type)];
        }),
      ),
    );
  }
  r.columns.forEach((c, i) => {
    if (c.type === 'money' || c.type === 'int') ws.getColumn(i + 1).alignment = { horizontal: 'right' };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const GREEN = '#0b6b3a';

export function toPdf(r: ReportResult): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: r.title, Author: 'SinoLinkAfrica' }, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const colW = width / r.columns.length;
    const rowH = 18;

    const header = () => {
      doc.fontSize(8).fillColor('#ffffff');
      const y = doc.y;
      doc.rect(left, y, width, rowH).fill(GREEN);
      doc.fillColor('#ffffff');
      r.columns.forEach((c, i) => doc.text(fontFor(doc, c.label, true), left + i * colW + 4, y + 5, { width: colW - 8, height: rowH, ellipsis: true, lineBreak: false, align: c.type === 'money' || c.type === 'int' ? 'right' : 'left' }));
      doc.y = y + rowH;
      doc.fillColor('#111111');
    };

    doc.fontSize(16).fillColor(GREEN).text(fontFor(doc, r.title, true));
    doc.fontSize(9).fillColor('#555555');
    doc.text(fontFor(doc, `${r.period ? `Period ${r.period.from} to ${r.period.to}  ·  ` : ''}Generated ${r.generatedAt.replace('T', ' ').slice(0, 16)} UTC  ·  ${r.rows.length} rows${r.truncated ? ' (truncated)' : ''}`));
    if (r.note) doc.text(fontFor(doc, r.note));
    doc.moveDown(0.6);
    header();

    doc.fontSize(8);
    r.rows.forEach((row, n) => {
      if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 14) {
        doc.addPage();
        header();
        doc.fontSize(8);
      }
      const y = doc.y;
      if (n % 2 === 1) doc.rect(left, y, width, rowH).fill('#f1f6f3');
      doc.fillColor('#111111');
      r.columns.forEach((c, i) =>
        doc.text(fontFor(doc, safeCell(row[c.key] ?? null, c.type)), left + i * colW + 4, y + 5, { width: colW - 8, height: rowH, ellipsis: true, lineBreak: false, align: c.type === 'money' || c.type === 'int' ? 'right' : 'left' }),
      );
      doc.y = y + rowH;
    });
    if (r.rows.length === 0) doc.moveDown().fillColor('#555555').text(fontFor(doc, r.note ?? 'No data for this period.'), left);

    // Page numbers need every page to exist first, hence bufferPages.
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      // The footer sits inside the bottom margin; without this PDFKit would add a blank page to make room for it.
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor('#777777').text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 28, { width, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
