import { existsSync } from 'fs';
import { createRequire } from 'module';
import type PDFDocument from 'pdfkit';

// PDFKit's built-in fonts only cover Western European text. Provider names are often Chinese, so when a CJK font is
// installed it is used for exactly the strings that need it; when none is, those characters become "?" instead of
// printing as garbage. Production images must install one (Debian: fonts-noto-cjk) or set PDF_CJK_FONT.
const CANDIDATES = [
  process.env.PDF_CJK_FONT,
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
  'C:\\Windows\\Fonts\\msyh.ttc',
  '/System/Library/Fonts/PingFang.ttc',
].filter((p): p is string => !!p);

let cached: string | null | undefined;
export function findCjkFont(): string | null {
  if (cached === undefined) cached = CANDIDATES.find((p) => existsSync(p)) ?? null;
  return cached;
}

// Test hook: lets a test force the "no font installed" path.
export function resetFontCache(value?: string | null) {
  cached = value;
}

// Anything outside Latin-1 plus the common punctuation and euro sign cannot be drawn by the built-in fonts.
const NEEDS_CJK = /[^\u0000-\u00ff\u2018-\u201f\u2013\u2014\u2026\u20ac]/;
export const needsCjk = (s: string) => NEEDS_CJK.test(s);

// Control characters are never meaningful in a report and some break PDF text; drop them first.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

type Doc = InstanceType<typeof PDFDocument>;
const registered = new WeakSet<Doc>();

// Sets the right font on the document for this string and returns the string to draw. Call it as the text argument:
// doc.text(fontFor(doc, s, bold), ...) so the font is selected just before the text is written.
export function fontFor(doc: Doc, text: string, bold = false): string {
  const s = clean(String(text));
  const plain = bold ? 'Helvetica-Bold' : 'Helvetica';
  if (!needsCjk(s)) {
    doc.font(plain);
    return s;
  }
  const path = findCjkFont();
  if (!path) {
    doc.font(plain);
    return s.replace(/[^\u0000-\u00ff\u2018-\u201f\u2013\u2014\u2026\u20ac]/gu, '?');
  }
  if (!registered.has(doc)) {
    // A .ttc holds several fonts; pick the first (Simplified Chinese in Noto and YaHei collections).
    // Resolved from the project root so it works both compiled (CommonJS) and under Jest's ES-module mode.
    const fontkit = createRequire(`${process.cwd()}/package.json`)('fontkit');
    const opened = fontkit.openSync(path);
    const first = opened.fonts ? opened.fonts[0] : opened;
    doc.registerFont('cjk', path, first.postscriptName);
    registered.add(doc);
  }
  doc.font('cjk');
  return s;
}
