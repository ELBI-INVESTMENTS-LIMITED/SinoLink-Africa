import { jest } from '@jest/globals';
import ExcelJS from 'exceljs';
import { minorToDecimal, ReportResult, safeCell, toCsv, toPdf, toXlsx } from './report-format';

jest.setTimeout(30_000); // ExcelJS is slow when the whole suite runs in parallel with coverage on

const result = (rows: ReportResult['rows'], over: Partial<ReportResult> = {}): ReportResult => ({
  title: 'Sales',
  generatedAt: '2026-10-24T10:00:00.000Z',
  period: { from: '2026-10-01', to: '2026-10-24' },
  columns: [
    { key: 'name', label: 'Provider', type: 'text' },
    { key: 'orders', label: 'Orders', type: 'int' },
    { key: 'gmv', label: 'GMV', type: 'money' },
  ],
  rows,
  ...over,
});

describe('minorToDecimal', () => {
  it('places the decimal point by the currency exponent', () => {
    expect(minorToDecimal(123456n, 2)).toBe('1234.56');
    expect(minorToDecimal('5', 2)).toBe('0.05');
    expect(minorToDecimal(1500, 0)).toBe('1500');
    expect(minorToDecimal(-250n, 2)).toBe('-2.50');
  });
  it('keeps every digit of amounts beyond float precision', () => {
    expect(minorToDecimal(9_007_199_254_740_993n, 2)).toBe('90071992547409.93');
  });
});

describe('CSV', () => {
  it('quotes commas, quotes and newlines', () => {
    const csv = toCsv(result([{ name: 'Acme, "Ltd"\nNairobi', orders: 2, gmv: '10.00' }]));
    expect(csv).toContain('"Acme, ""Ltd""\nNairobi",2,10.00');
  });
  it('neutralises spreadsheet formulas in text cells', () => {
    for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd']) expect(safeCell(evil, 'text')).toBe(`'${evil}`);
    expect(toCsv(result([{ name: '=1+1', orders: 1, gmv: '1.00' }]))).toContain("'=1+1");
  });
  it('leaves negative money alone (it is not text)', () => {
    expect(safeCell('-2.50', 'money')).toBe('-2.50');
  });
  it('starts with a byte order mark so Excel reads Chinese names', () => {
    expect(toCsv(result([{ name: '深圳太阳能', orders: 1, gmv: '1.00' }])).startsWith('﻿')).toBe(true);
  });
  it('writes the header even with no rows', () => {
    expect(toCsv(result([]))).toBe('﻿Provider,Orders,GMV\r\n');
  });
});

describe('XLSX', () => {
  it('round-trips headers, numbers and text, and neutralises formulas', async () => {
    const buf = await toXlsx(result([{ name: '=cmd', orders: 3, gmv: '12.50' }, { name: '深圳太阳能', orders: 4, gmv: '9007199254740.99' }]));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).values).toEqual([undefined, 'Provider', 'Orders', 'GMV']);
    expect(ws.getRow(2).getCell(1).value).toBe("'=cmd");
    expect(ws.getRow(2).getCell(2).value).toBe(3); // numeric, so it can be summed
    expect(ws.getRow(3).getCell(1).value).toBe('深圳太阳能');
    expect(ws.getRow(3).getCell(3).value).toBe('9007199254740.99'); // text, never rounded
  });
  it('makes a legal sheet name from awkward titles', async () => {
    const buf = await toXlsx(result([], { title: 'Orders/Payments: a very long report title that exceeds the limit' }));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    expect(wb.worksheets[0].name.length).toBeLessThanOrEqual(31);
    expect(wb.worksheets[0].name).not.toMatch(/[\\/?*[\]:]/);
  });
});

describe('PDF', () => {
  it('produces a PDF document', async () => {
    const pdf = await toPdf(result([{ name: 'Acme', orders: 1, gmv: '1.00' }]));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(800);
  });
  it('paginates long reports instead of overflowing', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ name: `Provider ${i}`, orders: i, gmv: '1.00' }));
    const many = (await toPdf(result(rows))).toString('latin1');
    const few = (await toPdf(result(rows.slice(0, 3)))).toString('latin1');
    const pages = (s: string) => (s.match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages(few)).toBe(1);
    expect(pages(many)).toBeGreaterThan(3);
  });
  it('handles an empty report and unusual text without throwing', async () => {
    await expect(toPdf(result([]))).resolves.toBeInstanceOf(Buffer);
    await expect(toPdf(result([{ name: '深圳太阳能 \u0000 ünïcode', orders: 1, gmv: '1.00' }]))).resolves.toBeInstanceOf(Buffer);
  });
});
