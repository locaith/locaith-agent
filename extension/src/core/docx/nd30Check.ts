/**
 * Bộ KIỂM TRA một tệp Word (.docx) có đúng thể thức Nghị định 30/2020/NĐ-CP không — tập trung vào chỗ model hay làm sai nhất:
 * ĐƯỜNG KẺ / GẠCH CHÂN ở đầu văn bản.
 *
 *   Thành phần                      Quy định (Phụ lục I)
 *   ──────────────────────────────  ─────────────────────────────────────────────────────────────────────────────
 *   Tiêu ngữ (ô 1)                  đường kẻ ngang nét liền BẰNG độ dài dòng chữ
 *   Tên cơ quan ban hành (ô 2)      đường kẻ nét liền dài 1/3 – 1/2 độ dài dòng chữ, đặt cân đối (canh giữa)
 *   Trích yếu, văn bản có tên loại  như trên (1/3 – 1/2, cân đối)
 *   "V/v …" của công văn            KHÔNG có đường kẻ
 *   Địa chỉ cơ quan (ô 13)          đường kẻ nét liền hết chiều ngang vùng trình bày, nằm PHÍA TRÊN khối địa chỉ
 *
 * Đọc bất kỳ .docx nào (do công cụ này, python-docx, docx-js hay Word tạo) bằng cách quét XML — không cần Word, không cần Python.
 * Bộ kiểm chỉ báo điều nó ĐO được; điều không nhận diện được thì nói là "không nhận diện được", không đoán.
 */

import { strFromU8, unzipSync } from 'fflate';
import { textWidthPt, type FontStyle } from './fontMetrics';

export type Severity = 'error' | 'warn' | 'info';

export interface CheckItem {
  severity: Severity;
  code: string;
  message: string;
}

export type RuleWhere = 'tieu_ngu' | 'co_quan' | 'trich_yeu' | 'vv' | 'dia_chi';
export type RuleKind = 'paragraph-border' | 'cell-border' | 'text-underline' | 'char-line';

export interface FoundRule {
  where: RuleWhere;
  kind: RuleKind;
  /** Dòng chữ mà đường kẻ bám theo. */
  afterText: string;
  lengthCm: number;
  textCm?: number;
  ratio?: number;
}

export interface Nd30CheckReport {
  /** Không có lỗi (error). Cảnh báo (warn) không làm hỏng. */
  ok: boolean;
  items: CheckItem[];
  rules: FoundRule[];
  /** Văn bản có tên loại (quyết định, tờ trình…) hay công văn; null = không nhận diện được. */
  kind: 'cong_van' | 'co_ten_loai' | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Chuẩn hoá chữ
// ─────────────────────────────────────────────────────────────────────────────

const TW_PER_CM = 1440 / 2.54;
const twToCm = (tw: number): number => tw / TW_PER_CM;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Bỏ dấu, hạ chữ thường, gộp khoảng trắng, mọi loại gạch ngang thành "-". */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

const DOC_TYPES = new Set(
  [
    'NGHỊ QUYẾT', 'QUYẾT ĐỊNH', 'CHỈ THỊ', 'QUY CHẾ', 'QUY ĐỊNH', 'THÔNG CÁO', 'THÔNG BÁO', 'HƯỚNG DẪN', 'CHƯƠNG TRÌNH', 'KẾ HOẠCH', 'PHƯƠNG ÁN', 'ĐỀ ÁN', 'DỰ ÁN',
    'BÁO CÁO', 'BIÊN BẢN', 'TỜ TRÌNH', 'HỢP ĐỒNG', 'CÔNG ĐIỆN', 'BẢN GHI NHỚ', 'BẢN THỎA THUẬN', 'GIẤY ỦY QUYỀN', 'GIẤY MỜI', 'GIẤY GIỚI THIỆU', 'GIẤY NGHỈ PHÉP',
    'PHIẾU GỬI', 'PHIẾU CHUYỂN', 'PHIẾU BÁO',
  ].map(fold),
);

// ─────────────────────────────────────────────────────────────────────────────
// Quét XML
// ─────────────────────────────────────────────────────────────────────────────

interface RunInfo {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  sizePt?: number;
  font?: string;
}

interface Para {
  idx: number;
  text: string;
  runs: RunInfo[];
  borderBottom: boolean;
  borderTop: boolean;
  leftTw: number;
  rightTw: number;
  jc: string;
  /** Nhận diện vùng chứa: số hiệu bảng/hàng/ô, hoặc 'body'. */
  cell: string;
  inTable: boolean;
  tableIdx: number;
  rowIdx: number;
  cellIdx: number;
  containerTw: number;
  cellBorderBottom: boolean;
  isLastInCell: boolean;
  hasShape: boolean;
}

interface PageInfo {
  widthTw?: number;
  heightTw?: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  titlePg: boolean;
  headerRefs: string[];
  footerRefs: string[];
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
}

function onOff(tag: string | undefined): boolean {
  if (tag === undefined) return false;
  const v = attr(tag, 'w:val');
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
}

function parseRuns(pXml: string): RunInfo[] {
  const runs: RunInfo[] = [];
  const re = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pXml))) {
    const inner = m[1];
    const rpr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(inner)?.[1] ?? '';
    let text = '';
    // <w:br/> là ngắt dòng thủ công ("\n") — giữ lại để đo từng dòng; <w:tab/> coi như một khoảng trắng.
    const tre = /<w:t\b[^>]*>([^<]*)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b([^>]*)\/>/g;
    let t: RegExpExecArray | null;
    while ((t = tre.exec(inner))) {
      if (t[1] !== undefined) text += decode(t[1]);
      else if (t[0].startsWith('<w:br') && !/w:type="(page|column)"/.test(t[2] ?? '')) text += '\n';
      else text += ' ';
    }
    const bTag = /<w:b\b[^>]*\/?>/.exec(rpr)?.[0];
    const iTag = /<w:i\b[^>]*\/?>/.exec(rpr)?.[0];
    const uTag = /<w:u\b[^>]*\/?>/.exec(rpr)?.[0];
    const sz = /<w:sz\b[^>]*w:val="(\d+)"/.exec(rpr)?.[1];
    const font = /<w:rFonts\b[^>]*w:ascii="([^"]*)"/.exec(rpr)?.[1] ?? /<w:rFonts\b[^>]*w:hAnsi="([^"]*)"/.exec(rpr)?.[1];
    runs.push({
      text,
      bold: onOff(bTag),
      italic: onOff(iTag),
      underline: uTag !== undefined && (attr(uTag, 'w:val') ?? 'single') !== 'none',
      ...(sz ? { sizePt: Number(sz) / 2 } : {}),
      ...(font ? { font } : {}),
    });
  }
  return runs;
}

function parseDefaults(stylesXml: string | undefined): { font?: string; sizePt: number } {
  if (!stylesXml) return { sizePt: 10 };
  const dd = /<w:docDefaults>([\s\S]*?)<\/w:docDefaults>/.exec(stylesXml)?.[1] ?? '';
  const normal = /<w:style\b[^>]*w:styleId="Normal"[^>]*>([\s\S]*?)<\/w:style>/.exec(stylesXml)?.[1] ?? '';
  const fontOf = (x: string): string | undefined => /<w:rFonts\b[^>]*w:ascii="([^"]*)"/.exec(x)?.[1];
  const sizeOf = (x: string): number | undefined => {
    const v = /<w:sz\b[^>]*w:val="(\d+)"/.exec(x)?.[1];
    return v ? Number(v) / 2 : undefined;
  };
  const font = fontOf(normal) ?? fontOf(dd);
  return { ...(font ? { font } : {}), sizePt: sizeOf(normal) ?? sizeOf(dd) ?? 10 };
}

function parsePage(xml: string): PageInfo {
  const sects = [...xml.matchAll(/<w:sectPr\b[^>]*>([\s\S]*?)<\/w:sectPr>/g)];
  const last = sects.length ? sects[sects.length - 1][1] : '';
  const pgSz = /<w:pgSz\b[^>]*\/?>/.exec(last)?.[0];
  const pgMar = /<w:pgMar\b[^>]*\/?>/.exec(last)?.[0];
  const num = (tag: string | undefined, a: string): number | undefined => {
    const v = tag ? attr(tag, a) : undefined;
    return v !== undefined && v !== '' ? Number(v) : undefined;
  };
  return {
    widthTw: num(pgSz, 'w:w'),
    heightTw: num(pgSz, 'w:h'),
    top: num(pgMar, 'w:top'),
    bottom: num(pgMar, 'w:bottom'),
    left: num(pgMar, 'w:left'),
    right: num(pgMar, 'w:right'),
    titlePg: /<w:titlePg\b/.test(last),
    headerRefs: [...last.matchAll(/<w:headerReference\b[^>]*w:type="(\w+)"/g)].map((x) => x[1]),
    footerRefs: [...last.matchAll(/<w:footerReference\b[^>]*w:type="(\w+)"/g)].map((x) => x[1]),
  };
}

/**
 * Quét `<w:body>` theo thứ tự tài liệu → danh sách đoạn văn kèm vị trí (bảng/hàng/ô) và độ rộng vùng chứa.
 * Chỉ xử lý bảng không lồng nhau (bảng lồng trong ô hiếm gặp ở văn bản hành chính).
 */
function scanParagraphs(xml: string, textWidthTw: number): Para[] {
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const paras: Para[] = [];
  const re = /<(\/?)w:(tbl|tr|tc|p)\b([^>]*?)(\/?)>/g;
  let tableIdx = -1;
  let rowIdx = -1;
  let cellIdx = -1;
  let inTable = false;
  let grid: number[] = [];
  let cellWidth = textWidthTw;
  let cellBorderBottom = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const closing = m[1] === '/';
    const tag = m[2];
    const selfClosed = m[4] === '/';
    if (tag === 'tbl') {
      if (!closing) {
        inTable = true;
        tableIdx++;
        rowIdx = -1;
        const tblXml = body.slice(m.index, body.indexOf('</w:tbl>', m.index) + 8);
        grid = [...tblXml.matchAll(/<w:gridCol\b[^>]*w:w="(\d+)"/g)].map((x) => Number(x[1]));
      } else {
        inTable = false;
        cellWidth = textWidthTw;
        cellBorderBottom = false;
      }
    } else if (tag === 'tr') {
      if (!closing) {
        rowIdx++;
        cellIdx = -1;
      }
    } else if (tag === 'tc') {
      if (!closing) {
        cellIdx++;
        const tcEnd = body.indexOf('</w:tc>', m.index);
        const tcXml = body.slice(m.index, tcEnd < 0 ? undefined : tcEnd);
        const tcPr = /<w:tcPr>([\s\S]*?)<\/w:tcPr>/.exec(tcXml)?.[1] ?? '';
        const w = /<w:tcW\b[^>]*w:w="(\d+)"/.exec(tcPr)?.[1];
        const span = Number(/<w:gridSpan\b[^>]*w:val="(\d+)"/.exec(tcPr)?.[1] ?? 1);
        cellWidth = w ? Number(w) : grid.slice(cellIdx, cellIdx + span).reduce((a, b) => a + b, 0) || textWidthTw;
        const bb = /<w:tcBorders>[\s\S]*?<w:bottom\b([^>]*)\/?>/.exec(tcPr)?.[1];
        cellBorderBottom = bb !== undefined && !/w:val="(nil|none)"/.test(bb);
      }
    } else if (tag === 'p' && !closing) {
      const end = selfClosed ? m.index + m[0].length : body.indexOf('</w:p>', m.index) + 6;
      const pXml = selfClosed ? '' : body.slice(m.index, end);
      const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(pXml)?.[1] ?? '';
      const bdr = /<w:pBdr>([\s\S]*?)<\/w:pBdr>/.exec(pPr)?.[1] ?? '';
      const side = (name: string): boolean => {
        const t = new RegExp(`<w:${name}\\b([^>]*)\\/?>`).exec(bdr)?.[1];
        return t !== undefined && !/w:val="(nil|none)"/.test(t);
      };
      const ind = /<w:ind\b([^>]*)\/?>/.exec(pPr)?.[1] ?? '';
      const left = Number(attr(ind, 'w:left') ?? attr(ind, 'w:start') ?? 0) || 0;
      const right = Number(attr(ind, 'w:right') ?? attr(ind, 'w:end') ?? 0) || 0;
      const runs = parseRuns(pXml);
      paras.push({
        idx: paras.length,
        text: runs.map((r) => r.text).join('').replace(/\n/g, ' '),
        runs,
        borderBottom: side('bottom'),
        borderTop: side('top'),
        leftTw: left,
        rightTw: right,
        jc: /<w:jc\b[^>]*w:val="(\w+)"/.exec(pPr)?.[1] ?? 'left',
        cell: inTable ? `t${tableIdx}r${rowIdx}c${cellIdx}` : 'body',
        inTable,
        tableIdx: inTable ? tableIdx : -1,
        rowIdx: inTable ? rowIdx : -1,
        cellIdx: inTable ? cellIdx : -1,
        containerTw: inTable ? cellWidth : textWidthTw,
        cellBorderBottom: inTable ? cellBorderBottom : false,
        isLastInCell: false,
        hasShape: /<w:pict\b|<v:line\b|<wps:wsp\b|<wp:anchor\b|<wp:inline\b/.test(pXml),
      });
      re.lastIndex = Math.max(re.lastIndex, end);
    }
  }
  for (let i = 0; i < paras.length; i++) paras[i].isLastInCell = i === paras.length - 1 || paras[i + 1].cell !== paras[i].cell;
  return paras;
}

// ─────────────────────────────────────────────────────────────────────────────
// Đo
// ─────────────────────────────────────────────────────────────────────────────

function styleOf(r: RunInfo): FontStyle {
  return r.bold ? 'bold' : r.italic ? 'italic' : 'regular';
}

/** Độ rộng (cm) của từng dòng THỦ CÔNG (ngắt bằng <w:br/>) theo từng run (đậm/nghiêng/cỡ chữ riêng). */
function lineWidthsCm(p: Para, defaultPt: number, onlyUnderlined = false): number[] {
  const lines: number[] = [0];
  for (const r of p.runs) {
    if (onlyUnderlined && !r.underline) continue;
    r.text.split('\n').forEach((part, k) => {
      if (k > 0) lines.push(0);
      lines[lines.length - 1] += textWidthPt(part, r.sizePt ?? defaultPt, styleOf(r));
    });
  }
  return lines.map((pt) => pt / (72 / 2.54));
}

/** Độ rộng (cm) của dòng chữ DÀI NHẤT trong đoạn (đoạn có ngắt dòng thủ công thì không cộng dồn các dòng). */
function textCmOf(p: Para, defaultPt: number, onlyUnderlined = false): number {
  return Math.max(0, ...lineWidthsCm(p, defaultPt, onlyUnderlined));
}

/**
 * "Độ dài dòng chữ" mà đường kẻ bám theo. Chữ dài xuống dòng thì dòng dài nhất chính là bề rộng khả dụng của đoạn
 * (vùng chứa trừ thụt lề) — không được lấy độ dài cả câu, nếu không trích yếu dài sẽ bị báo kẻ "quá ngắn" oan.
 */
function lineTextCm(p: Para, defaultPt: number): number {
  const avail = twToCm(Math.max(0, p.containerTw - p.leftTw - p.rightTw));
  const full = textCmOf(p, defaultPt);
  return avail > 0 ? Math.min(full, avail) : full;
}

const isBlank = (p: Para): boolean => p.text.trim() === '';
const isCharLine = (p: Para): boolean => /^[\s\-_–—─━═=.~*]{3,}$/.test(p.text) && p.text.trim().length >= 3;

interface Line {
  kind: RuleKind;
  lengthCm: number;
  side: 'bottom' | 'top';
}

/** Đường kẻ nằm ngay DƯỚI đoạn `i` (cùng ô/vùng chứa): viền dưới của chính nó, đoạn trống có viền ngay sau, viền trên đoạn sau, gạch chân chữ, viền ô, hàng ký tự gạch. */
function lineBelow(paras: Para[], i: number, defaultPt: number): Line | null {
  const p = paras[i];
  const lenOf = (q: Para): number => twToCm(Math.max(0, q.containerTw - q.leftTw - q.rightTw));
  if (p.borderBottom) return { kind: 'paragraph-border', lengthCm: lenOf(p), side: 'bottom' };
  const next = paras[i + 1];
  if (next && next.cell === p.cell) {
    if (isBlank(next) && (next.borderBottom || next.borderTop)) return { kind: 'paragraph-border', lengthCm: lenOf(next), side: next.borderBottom ? 'bottom' : 'top' };
    if (next.borderTop && !isBlank(next)) return { kind: 'paragraph-border', lengthCm: lenOf(next), side: 'top' };
    if (isCharLine(next)) return { kind: 'char-line', lengthCm: textCmOf(next, defaultPt), side: 'bottom' };
  }
  if (p.runs.some((r) => r.underline) && p.text.trim() !== '') return { kind: 'text-underline', lengthCm: textCmOf(p, defaultPt, true), side: 'bottom' };
  if (p.inTable && p.cellBorderBottom && p.isLastInCell) return { kind: 'cell-border', lengthCm: twToCm(p.containerTw), side: 'bottom' };
  return null;
}

const KIND_VI: Record<RuleKind, string> = {
  'paragraph-border': 'viền đoạn văn',
  'cell-border': 'viền dưới của ô bảng (dài suốt chiều rộng ô)',
  'text-underline': 'gạch chân chữ',
  'char-line': 'hàng ký tự gạch (- - - -) — không phải đường kẻ nét liền',
};

// ─────────────────────────────────────────────────────────────────────────────
// Kiểm tra
// ─────────────────────────────────────────────────────────────────────────────

const A4 = { w: 11906, h: 16838 };
const TOL = 45; // twip ≈ 0,8 mm

export function checkNd30Docx(bytes: Uint8Array): Nd30CheckReport {
  const items: CheckItem[] = [];
  const rules: FoundRule[] = [];
  const add = (severity: Severity, code: string, message: string): void => void items.push({ severity, code, message });
  const finish = (kind: Nd30CheckReport['kind']): Nd30CheckReport => ({ ok: !items.some((i) => i.severity === 'error'), items, rules, kind });

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => /^word\/(document|styles|header\d*|footer\d*)\.xml$/.test(f.name) });
  } catch {
    add('error', 'KHONG_DOC_DUOC', 'Không đọc được tệp: không phải gói .docx hợp lệ (zip hỏng hoặc sai định dạng).');
    return finish(null);
  }
  const docXml = files['word/document.xml'] ? strFromU8(files['word/document.xml']) : '';
  if (!docXml) {
    add('error', 'KHONG_DOC_DUOC', 'Không thấy word/document.xml trong gói .docx.');
    return finish(null);
  }
  const stylesXml = files['word/styles.xml'] ? strFromU8(files['word/styles.xml']) : undefined;
  const defaults = parseDefaults(stylesXml);
  const page = parsePage(docXml);

  // ── Trang: A4 dọc, lề 20–25 / 20–25 / 30–35 / 15–20 mm
  const mm = (tw: number): number => Math.round((tw / TW_PER_CM) * 10);
  if (page.widthTw === undefined || page.heightTw === undefined) {
    add('warn', 'KHO_GIAY', 'Không đọc được khổ giấy; thể thức đòi A4 (210 × 297 mm) dọc.');
  } else if (Math.abs(page.widthTw - A4.w) > 60 || Math.abs(page.heightTw - A4.h) > 60) {
    add('error', 'KHO_GIAY', `Khổ giấy ${mm(page.widthTw)} × ${mm(page.heightTw)} mm; thể thức đòi A4 dọc (210 × 297 mm).`);
  }
  const range = (name: string, v: number | undefined, lo: number, hi: number): void => {
    if (v === undefined) return;
    if (v < lo * 56.7 - TOL || v > hi * 56.7 + TOL) add('error', 'LE_TRANG', `Lề ${name} ${mm(v)} mm; thể thức đòi ${lo}–${hi} mm.`);
  };
  range('trên', page.top, 20, 25);
  range('dưới', page.bottom, 20, 25);
  range('trái', page.left, 30, 35);
  range('phải', page.right, 15, 20);

  const textWidthTw = page.widthTw && page.left !== undefined && page.right !== undefined ? page.widthTw - page.left - page.right : A4.w - 1701 - 1134;
  const paras = scanParagraphs(docXml, textWidthTw);
  if (paras.length === 0) {
    add('error', 'KHONG_DOC_DUOC', 'Không tìm thấy đoạn văn nào trong tài liệu.');
    return finish(null);
  }

  // ── Phông chữ
  const fonts = new Set<string>();
  for (const p of paras) for (const r of p.runs) if (r.text.trim() !== '') fonts.add((r.font ?? defaults.font ?? '?').trim());
  const badFonts = [...fonts].filter((f) => f !== '?' && fold(f) !== 'times new roman');
  if (badFonts.length > 0) add('error', 'FONT', `Phông chữ ${badFonts.map((f) => `"${f}"`).join(', ')}; thể thức đòi Times New Roman.`);
  else if (fonts.has('?')) add('warn', 'FONT', 'Một số chữ không khai báo phông; hãy đặt Times New Roman rõ ràng (cả ascii, hAnsi, eastAsia, cs).');

  // ── Số trang (không hiện ở trang 1): cần PHÂN BIỆT trang đầu khi có trường PAGE trong đầu trang
  const hdrKeys = Object.keys(files).filter((k) => /^word\/header\d*\.xml$/.test(k));
  const headerHasPage = hdrKeys.some((k) => /<w:instrText[^>]*>\s*PAGE\b|<w:fldSimple\b[^>]*w:instr="\s*PAGE\b/.test(strFromU8(files[k])));
  if (headerHasPage && !page.titlePg) add('error', 'SO_TRANG', 'Số trang đang hiện cả ở trang 1; thể thức đòi KHÔNG hiện ở trang 1 (bật "Different First Page" / titlePg).');

  // ── Nhận diện các dòng chữ chuẩn
  const idxOf = (pred: (p: Para) => boolean, from = 0): number => paras.findIndex((p, i) => i >= from && pred(p));
  const iQh = idxOf((p) => fold(p.text).includes('cong hoa xa hoi chu nghia viet nam'));
  const iTn = idxOf((p) => fold(p.text).includes('doc lap - tu do - hanh phuc'));
  if (iQh < 0) add('error', 'QUOC_HIEU', 'Thiếu dòng Quốc hiệu "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM".');
  if (iTn < 0) add('error', 'TIEU_NGU', 'Thiếu dòng Tiêu ngữ "Độc lập - Tự do - Hạnh phúc".');

  // ── Tiêu ngữ: đường kẻ BẰNG độ dài dòng chữ
  if (iTn >= 0) {
    const tn = paras[iTn];
    const ln = lineBelow(paras, iTn, defaults.sizePt);
    const tcm = lineTextCm(tn, defaults.sizePt);
    if (!ln) {
      add('error', 'KE_TIEU_NGU', 'Thiếu đường kẻ ngang dưới Tiêu ngữ (nét liền, dài BẰNG dòng chữ "Độc lập - Tự do - Hạnh phúc").');
    } else {
      const ratio = ln.lengthCm / tcm;
      rules.push({ where: 'tieu_ngu', kind: ln.kind, afterText: tn.text.trim(), lengthCm: round2(ln.lengthCm), textCm: round2(tcm), ratio: round2(ratio) });
      if (ln.kind === 'char-line') add('error', 'KE_TIEU_NGU', `Đường kẻ dưới Tiêu ngữ là ${KIND_VI[ln.kind]}; phải là đường kẻ nét liền (viền đoạn văn).`);
      else if (ratio < 0.85 || ratio > 1.2) add('error', 'KE_TIEU_NGU', `Đường kẻ dưới Tiêu ngữ dài ${round2(ln.lengthCm)} cm = ${Math.round(ratio * 100)}% dòng chữ (${round2(tcm)} cm); phải BẰNG độ dài dòng chữ (khoảng 100%).`);
      else if (ln.kind === 'text-underline') add('info', 'KE_TIEU_NGU', 'Tiêu ngữ dùng gạch chân chữ: độ dài đúng, chấp nhận được; nên dùng đường kẻ (viền đoạn) để đồng nhất với các đường kẻ khác.');
      else if (ln.kind === 'cell-border') add('error', 'KE_TIEU_NGU', `Đường kẻ dưới Tiêu ngữ là ${KIND_VI[ln.kind]}.`);
    }
  }

  // ── Tên cơ quan ban hành: ô trái của bảng đầu trang, đoạn chữ HOA cuối trước đường kẻ
  let orgIdx = -1;
  if (iQh >= 0 && paras[iQh].inTable) {
    const t = paras[iQh].tableIdx;
    const r = paras[iQh].rowIdx;
    const leftCell = paras.filter((p) => p.tableIdx === t && p.rowIdx === r && p.cellIdx < paras[iQh].cellIdx);
    const candidates = leftCell.filter((p) => p.text.trim() !== '' && !isCharLine(p));
    if (candidates.length > 0) orgIdx = candidates[candidates.length - 1].idx;
  } else if (iQh > 0) {
    // Không dùng bảng: tìm đoạn chữ HOA ngay trước dòng Quốc hiệu
    for (let k = iQh - 1; k >= 0 && k >= iQh - 4; k--) {
      const t = paras[k].text.trim();
      if (t && t === t.toLocaleUpperCase('vi-VN') && !/^số\s*:/i.test(t)) {
        orgIdx = k;
        break;
      }
    }
  }
  if (orgIdx < 0) {
    add('warn', 'CO_QUAN', 'Không nhận diện được ô Tên cơ quan ban hành (cạnh Quốc hiệu) — kiểm tra thủ công đường kẻ 1/3–1/2 dưới tên cơ quan.');
  } else {
    const org = paras[orgIdx];
    const ln = lineBelow(paras, orgIdx, defaults.sizePt);
    const tcm = lineTextCm(org, defaults.sizePt);
    if (!ln) {
      add('error', 'KE_CO_QUAN', `Thiếu đường kẻ ngang dưới tên cơ quan ban hành «${org.text.trim()}» (nét liền, dài 1/3–1/2 dòng chữ, đặt cân đối).`);
    } else {
      const cellOfLine = ln.kind === 'paragraph-border' ? paras[orgIdx + 1] && isBlank(paras[orgIdx + 1]) ? paras[orgIdx + 1] : org : org;
      const centered = ln.kind !== 'paragraph-border' || cellOfLine.jc === 'center' || Math.abs(cellOfLine.leftTw - cellOfLine.rightTw) < 40;
      const ratio = ln.lengthCm / tcm;
      rules.push({ where: 'co_quan', kind: ln.kind, afterText: org.text.trim(), lengthCm: round2(ln.lengthCm), textCm: round2(tcm), ratio: round2(ratio) });
      if (ln.kind === 'char-line') add('error', 'KE_CO_QUAN', `Đường kẻ dưới tên cơ quan là ${KIND_VI[ln.kind]}; phải là đường kẻ nét liền ngắn 1/3–1/2 dòng chữ.`);
      else if (ln.kind === 'text-underline') add('error', 'KE_CO_QUAN', `Tên cơ quan «${org.text.trim()}» bị GẠCH CHÂN CẢ DÒNG (100% độ dài); thể thức đòi đường kẻ ngắn 1/3–1/2 dòng chữ, đặt cân đối ở dưới — bỏ gạch chân chữ, dùng viền đoạn văn.`);
      else if (ln.kind === 'cell-border') add('error', 'KE_CO_QUAN', `Đường kẻ dưới tên cơ quan là ${KIND_VI[ln.kind]} (${round2(ln.lengthCm)} cm) — quá dài; phải 1/3–1/2 dòng chữ (${round2(tcm / 3)}–${round2(tcm / 2)} cm).`);
      else if (ratio < 0.3 || ratio > 0.55) add('error', 'KE_CO_QUAN', `Đường kẻ dưới tên cơ quan dài ${round2(ln.lengthCm)} cm = ${Math.round(ratio * 100)}% dòng chữ (${round2(tcm)} cm); phải 1/3–1/2 (${round2(tcm / 3)}–${round2(tcm / 2)} cm).`);
      else if (!centered) add('warn', 'KE_CO_QUAN', 'Đường kẻ dưới tên cơ quan chưa đặt cân đối (canh giữa) so với dòng chữ.');
    }
  }

  // ── Văn bản có tên loại hay công văn
  const typeIdx = paras.findIndex((p) => !p.inTable && DOC_TYPES.has(fold(p.text)));
  let kind: Nd30CheckReport['kind'] = null;
  if (typeIdx >= 0) {
    kind = 'co_ten_loai';
    let sj = typeIdx + 1;
    while (sj < paras.length && isBlank(paras[sj]) && !paras[sj].borderBottom) sj++;
    const subj = paras[sj];
    if (!subj || subj.inTable) {
      add('warn', 'TRICH_YEU', `Văn bản có tên loại «${paras[typeIdx].text.trim()}» nhưng không thấy trích yếu ("Về việc …") ngay dưới.`);
    } else {
      const ln = lineBelow(paras, sj, defaults.sizePt);
      const tcm = lineTextCm(subj, defaults.sizePt);
      if (!ln) {
        add('error', 'KE_TRICH_YEU', `Thiếu đường kẻ ngang dưới trích yếu «${subj.text.trim()}» (nét liền, dài 1/3–1/2 dòng chữ, đặt cân đối).`);
      } else {
        const ratio = ln.lengthCm / tcm;
        rules.push({ where: 'trich_yeu', kind: ln.kind, afterText: subj.text.trim(), lengthCm: round2(ln.lengthCm), textCm: round2(tcm), ratio: round2(ratio) });
        if (ln.kind === 'char-line') add('error', 'KE_TRICH_YEU', `Đường kẻ dưới trích yếu là ${KIND_VI[ln.kind]}; phải là đường kẻ nét liền ngắn 1/3–1/2 dòng chữ.`);
        else if (ln.kind === 'text-underline') add('error', 'KE_TRICH_YEU', `Trích yếu «${subj.text.trim()}» bị GẠCH CHÂN CẢ DÒNG; thể thức đòi đường kẻ ngắn 1/3–1/2 dòng chữ, đặt cân đối ở dưới — bỏ gạch chân chữ, dùng viền đoạn văn.`);
        else if (ratio < 0.3 || ratio > 0.55) add('error', 'KE_TRICH_YEU', `Đường kẻ dưới trích yếu dài ${round2(ln.lengthCm)} cm = ${Math.round(ratio * 100)}% dòng chữ (${round2(tcm)} cm); phải 1/3–1/2 (${round2(tcm / 3)}–${round2(tcm / 2)} cm).`);
      }
    }
  } else {
    // Công văn: "V/v …" KHÔNG có đường kẻ
    const iVv = paras.findIndex((p) => /^v\s*\/\s*v\b/i.test(p.text.trim()));
    if (iVv >= 0) {
      kind = 'cong_van';
      const ln = lineBelow(paras, iVv, defaults.sizePt);
      if (ln) {
        rules.push({ where: 'vv', kind: ln.kind, afterText: paras[iVv].text.trim(), lengthCm: round2(ln.lengthCm) });
        add('error', 'KE_VV', `Dòng «${paras[iVv].text.trim()}» của công văn CÓ đường kẻ/gạch chân; thể thức KHÔNG kẻ dưới "V/v …" — bỏ đi.`);
      }
    }
  }

  // ── Ô 13: địa chỉ cơ quan → đường kẻ nét liền hết chiều ngang vùng trình bày, nằm PHÍA TRÊN
  // Nhận diện trên chữ đã bỏ dấu (ASCII): `\b` của JS không hiểu chữ có dấu nên "Điện thoại:" sẽ không khớp nếu viết bằng tiếng Việt có dấu.
  const KEY = /(^|[^a-z])(dia chi|dien thoai|dt|tel|fax|website|web|email|e-mail)\s*[:.]/;
  const looksAddrFooter = (t: string): boolean => /@/.test(t) || KEY.test(fold(t));
  // Trong thân văn bản chỉ coi là khối ô 13 khi có CẢ email lẫn điện thoại/website (tránh nhầm dòng "Địa chỉ: …" trong nội dung giấy mời, giấy giới thiệu).
  const looksAddrBody = (t: string): boolean => /@/.test(t) && /(^|[^a-z])(dien thoai|dt|tel|fax|website|web)\s*[:.]/.test(fold(t));
  interface AddrHit {
    text: string;
    hasTopLine: boolean;
    lengthCm: number;
  }
  const addrHits: AddrHit[] = [];
  const scanAddr = (list: Para[], pred: (t: string) => boolean): void => {
    const seenHead = new Set<number>();
    list.forEach((p, i) => {
      if (!pred(p.text)) return;
      // Khối địa chỉ nhiều dòng: đường kẻ nằm ở đoạn ĐẦU của khối → lần ngược tới đoạn có viền trên, hoặc đoạn đầu tiên sau một dòng trống.
      let s = i;
      while (s > 0 && !list[s].borderTop && list[s - 1].text.trim() !== '') s--;
      if (seenHead.has(s)) return;
      seenHead.add(s);
      const head = list[s];
      const prev = s > 0 ? list[s - 1] : undefined;
      const prevLine = !!prev && isBlank(prev) && (prev.borderBottom || prev.borderTop);
      const lineP = head.borderTop ? head : prevLine ? prev : undefined;
      addrHits.push({
        text: head.text.trim() || p.text.trim(),
        hasTopLine: lineP !== undefined,
        lengthCm: lineP ? twToCm(Math.max(0, lineP.containerTw - lineP.leftTw - lineP.rightTw)) : 0,
      });
    });
  };
  scanAddr(paras, looksAddrBody);
  for (const k of Object.keys(files).filter((x) => /^word\/footer\d*\.xml$/.test(x))) scanAddr(scanParagraphs(strFromU8(files[k]), textWidthTw), looksAddrFooter);
  if (addrHits.length > 0) {
    const a = addrHits[0];
    if (!a.hasTopLine) {
      add('error', 'KE_DIA_CHI', `Khối địa chỉ cơ quan («${a.text.slice(0, 40)}…») thiếu đường kẻ nét liền PHÍA TRÊN (hết chiều ngang vùng trình bày, đặt cuối trang 1).`);
    } else {
      rules.push({ where: 'dia_chi', kind: 'paragraph-border', afterText: a.text, lengthCm: round2(a.lengthCm) });
      const full = twToCm(textWidthTw);
      if (a.lengthCm < full - 1) add('error', 'KE_DIA_CHI', `Đường kẻ trên khối địa chỉ dài ${round2(a.lengthCm)} cm; phải kéo HẾT chiều ngang vùng trình bày (${round2(full)} cm).`);
    }
  }

  // ── Gạch chân chữ ở nơi khác / hàng ký tự gạch / hình vẽ
  const handled = new Set<number>();
  for (const r of rules) {
    const hit = paras.findIndex((p) => p.text.trim() === r.afterText);
    if (hit >= 0) handled.add(hit);
  }
  const stray = paras.filter((p) => !handled.has(p.idx) && p.runs.some((r) => r.underline && r.text.trim() !== ''));
  if (stray.length > 0) {
    const sample = stray.slice(0, 3).map((p) => `«${p.runs.filter((r) => r.underline).map((r) => r.text).join('').trim().slice(0, 40)}»`).join(', ');
    add('warn', 'GACH_CHAN', `Có chữ bị gạch chân (${stray.length} chỗ: ${sample}). Thể thức không dùng gạch chân chữ để thay đường kẻ; chỉ giữ nếu nhấn mạnh có chủ ý.`);
  }
  const charLines = paras.filter((p, i) => isCharLine(p) && !rules.some((r) => r.kind === 'char-line' && paras[i - 1]?.text.trim() === r.afterText));
  if (charLines.length > 0) add('warn', 'KY_TU_GACH', `Có ${charLines.length} dòng toàn ký tự gạch ("- - -", "———") dùng làm đường kẻ; hãy dùng viền đoạn văn (nét liền) để dài đúng quy định và không vỡ dòng.`);
  if (paras.some((p) => p.hasShape)) add('info', 'HINH_VE', 'Tài liệu có hình vẽ/khung (shape, ảnh): bộ kiểm không đo được độ dài đường kẻ vẽ bằng hình — nếu đường kẻ đầu văn bản là hình, hãy đối chiếu mắt hoặc thay bằng viền đoạn văn.');

  return finish(kind);
}

// ─────────────────────────────────────────────────────────────────────────────
// Trình bày kết quả cho model / người dùng
// ─────────────────────────────────────────────────────────────────────────────

const WHERE_VI: Record<RuleWhere, string> = {
  tieu_ngu: 'Tiêu ngữ',
  co_quan: 'Tên cơ quan ban hành',
  trich_yeu: 'Trích yếu',
  vv: 'V/v (công văn)',
  dia_chi: 'Địa chỉ cơ quan (ô 13)',
};

export function formatNd30Report(name: string, r: Nd30CheckReport): string {
  const lines: string[] = [];
  const errors = r.items.filter((i) => i.severity === 'error');
  const warns = r.items.filter((i) => i.severity === 'warn');
  const infos = r.items.filter((i) => i.severity === 'info');
  lines.push(`Kiểm tra thể thức Nghị định 30/2020 — ${name}: ${r.ok ? 'ĐẠT' : `CHƯA ĐẠT (${errors.length} lỗi)`}${warns.length ? `, ${warns.length} cảnh báo` : ''}.`);
  if (r.kind) lines.push(`Loại nhận diện: ${r.kind === 'cong_van' ? 'công văn (có "V/v", không tên loại)' : 'văn bản có tên loại + trích yếu'}.`);
  if (r.rules.length > 0) {
    lines.push('Đường kẻ tìm thấy:');
    for (const x of r.rules) {
      const rel = x.ratio !== undefined && x.textCm !== undefined ? ` = ${Math.round(x.ratio * 100)}% dòng chữ (${x.textCm} cm)` : '';
      lines.push(`- ${WHERE_VI[x.where]}: ${x.lengthCm} cm${rel} · ${KIND_VI[x.kind]}`);
    }
  }
  if (errors.length > 0) {
    lines.push('LỖI cần sửa:');
    for (const e of errors) lines.push(`✘ [${e.code}] ${e.message}`);
  }
  if (warns.length > 0) {
    lines.push('Cảnh báo:');
    for (const e of warns) lines.push(`! [${e.code}] ${e.message}`);
  }
  for (const e of infos) lines.push(`i [${e.code}] ${e.message}`);
  if (r.ok && errors.length === 0 && warns.length === 0) lines.push('Không phát hiện lỗi thể thức nào trong các mục đã đo.');
  lines.push('Phạm vi: bộ kiểm đo trang giấy, lề, phông, số trang, quốc hiệu/tiêu ngữ và các đường kẻ; KHÔNG thay cho việc đọc lại nội dung (viết hoa, căn cứ, chữ ký, nơi nhận).');
  return lines.join('\n');
}
