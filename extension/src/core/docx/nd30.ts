/**
 * Bộ sinh Word (.docx) cho VĂN BẢN HÀNH CHÍNH đúng thể thức Nghị định 30/2020/NĐ-CP — XÁC ĐỊNH, không cần Python, không cần Word.
 *
 * Vì sao có file này: trước đây model phải tự chép một script Python 80 dòng rồi chạy. Mô hình yếu hơn chép sai, máy người dùng
 * không có `python`, và hay quên các ĐƯỜNG KẾ (gạch chân) mà thể thức đòi:
 *   • dưới tiêu ngữ: bằng độ dài dòng chữ "Độc lập - Tự do - Hạnh phúc";
 *   • dưới tên cơ quan ban hành: 1/3 – 1/2 độ dài dòng chữ, đặt cân đối;
 *   • dưới trích yếu (văn bản có tên loại): 1/3 – 1/2 độ dài dòng chữ, đặt cân đối;
 *   • trên khối địa chỉ cơ quan (ô 13, cuối trang 1): nét liền, hết chiều ngang vùng trình bày;
 *   • công văn: dòng "V/v …" KHÔNG có đường kẻ.
 * Ở đây model chỉ đưa NỘI DUNG; mọi đường kẻ do code vẽ (viền đoạn văn, không phải chữ gạch chân) và được ghi lại trong `rules`
 * để công cụ báo cáo số đo thật cho model/người dùng. Gạch chân chữ (`<w:u>`) chỉ xuất hiện khi nội dung tự yêu cầu `__chữ__`.
 */

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { textWidthCm, wrapBalanced, type FontStyle } from './fontMetrics';

/** Dấu hiệu "tệp do bộ sinh này tạo": tác giả trong docProps/core.xml. */
export const ND30_CREATOR = 'Locaith AI';

/**
 * Tệp còn NGUYÊN BẢN do bộ sinh này tạo (chưa ai mở sửa)? Word khi lưu luôn thêm `cp:lastModifiedBy`, nên có phần tử đó
 * nghĩa là người dùng đã sửa tay — khi đó công cụ không được tự ghi đè (mất công của họ).
 */
export function isPristineNd30Output(bytes: Uint8Array): boolean {
  try {
    const f = unzipSync(bytes, { filter: (x) => x.name === 'docProps/core.xml' });
    const core = f['docProps/core.xml'];
    if (!core) return false;
    const xml = strFromU8(core);
    return xml.includes(`<dc:creator>${ND30_CREATOR}</dc:creator>`) && !xml.includes('lastModifiedBy');
  } catch {
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Kiểu dữ liệu
// ─────────────────────────────────────────────────────────────────────────────

export interface Nd30Signer {
  /** Quyền hạn + chức vụ, mỗi dòng một phần tử: ["TM. ỦY BAN NHÂN DÂN", "CHỦ TỊCH"]. Tự IN HOA. */
  title_lines: string[];
  /** Họ tên (không học hàm, học vị). Trống → "[Họ và tên]". */
  name?: string;
}

export interface Nd30Spec {
  /** Cơ quan chủ quản (nếu có). Tự IN HOA. */
  parent_org?: string;
  /** Cơ quan, tổ chức ban hành văn bản. Tự IN HOA. */
  org: string;
  /** "Số: 15/QĐ-BNV". Thiếu tiền tố "Số:" thì tự thêm. */
  number?: string;
  /** "Hà Nội, ngày 05 tháng 01 năm 2026". Tự chuẩn số 0 của ngày/tháng. */
  place_date?: string;
  /** Tên loại văn bản ("QUYẾT ĐỊNH", "TỜ TRÌNH"…). Rỗng/thiếu = CÔNG VĂN. Tự IN HOA. */
  doc_type?: string;
  /** Trích yếu: "Về việc …" (có tên loại) hoặc "V/v …" (công văn). */
  subject?: string;
  /** Kính gửi: một hay nhiều nơi. */
  addressees?: string[];
  /** Nội dung theo từng đoạn. `## A|B` = đề mục giữa trang đậm (| xuống dòng); "Căn cứ…" nghiêng; "Điều N." đậm. */
  body: string[];
  signers?: Nd30Signer[];
  /** Nơi nhận (không cần dấu "-" đầu dòng). */
  recipients?: string[];
  /** Ô 13: địa chỉ, email, website, điện thoại (đặt cuối trang 1, dưới đường kẻ). */
  office_address?: string[];
}

export type RuleRole = 'tieu_ngu' | 'co_quan' | 'trich_yeu' | 'dia_chi';

export interface RuleReport {
  role: RuleRole;
  /** Độ dài đường kẻ (cm). */
  lengthCm: number;
  /** Độ dài dòng chữ mà đường kẻ bám theo (cm); không có với ô 13. */
  textCm?: number;
  /** lengthCm / textCm. */
  ratio?: number;
  note: string;
}

export interface Nd30Result {
  bytes: Uint8Array;
  /** Nội dung từng phần của gói .docx (để kiểm thử và để báo cáo). */
  parts: Record<string, string>;
  rules: RuleReport[];
  /** Những chỗ công cụ đã TỰ chuẩn hoá (IN HOA, số 0 của ngày…). */
  notes: string[];
  /** Những chỗ cần người soạn xem lại. */
  warnings: string[];
  /** Chỗ còn để `[trong ngoặc vuông]` — phải liệt kê trong "Cần điền/kiểm tra". */
  placeholders: string[];
  isCongVan: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Hằng số trang (Phụ lục I): A4 dọc, lề 20/20/30/20 mm, Times New Roman
// ─────────────────────────────────────────────────────────────────────────────

const TW_PER_CM = 1440 / 2.54;
const cm = (v: number): number => Math.round(v * TW_PER_CM);

export const PAGE = { widthTw: 11906, heightTw: 16838, topTw: 1134, bottomTw: 1134, leftTw: 1701, rightTw: 1134 } as const;
export const TEXT_WIDTH_TW = PAGE.widthTw - PAGE.leftTw - PAGE.rightTw; // 9071 twip = 16,0 cm
const TEXT_WIDTH_CM = TEXT_WIDTH_TW / TW_PER_CM;

// Cột trái (tên cơ quan, số, V/v) 6,7 cm; cột phải (quốc hiệu, tiêu ngữ, ngày) 9,3 cm — quốc hiệu IN HOA đậm 12 pt dài ≈ 8,8 cm nên còn dư ≈ 0,5 cm.
const HEADER_LEFT_TW = cm(6.7);
const HEADER_RIGHT_TW = TEXT_WIDTH_TW - HEADER_LEFT_TW;

/** Tỉ lệ đường kẻ dưới tên cơ quan / trích yếu: giữa 1/3 và 1/2 độ dài dòng chữ. */
export const RULE_RATIO = 0.42;

const QUOC_HIEU = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
const TIEU_NGU = 'Độc lập - Tự do - Hạnh phúc';

// ─────────────────────────────────────────────────────────────────────────────
// Làm sạch văn bản
// ─────────────────────────────────────────────────────────────────────────────

/** Bỏ ký tự không hợp lệ trong XML 1.0, chuẩn NFC (model đôi khi trả chữ có dấu dạng tổ hợp), gộp xuống dòng. */
function clean(s: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(s ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

/**
 * Ký hiệu nhấn mạnh trong nội dung: `**đậm**`, `__gạch chân__`, `*nghiêng*`.
 * Mẫu nghiêng dùng lookbehind/lookahead (KHÔNG dùng `(^|[^*])` như trước): cách cũ khiến mẫu nghiêng bắt đầu sớm hơn mẫu đậm
 * một ký tự (ở khoảng trắng đứng trước `**`) nên luôn thắng, và «`**92%**`» bị vẽ thành «*92%*» nghiêng kèm dấu sao thừa.
 * Dấu `*` kẹp giữa chữ/số ("2*3*4") không phải ký hiệu nghiêng.
 */
const EMPHASIS = /\*\*(.+?)\*\*|__(.+?)__|(?<![*\p{L}\p{N}])\*(?![\s*])(.+?)(?<![\s*])\*(?![*\p{L}\p{N}])/gu;

/** Ô tiêu đề không có chữ đậm/nghiêng riêng: bỏ ký hiệu markdown model hay đưa vào. */
function plain(s: unknown): string {
  return clean(s)
    .replace(EMPHASIS, (_m, b?: string, u?: string, i?: string) => b ?? u ?? i ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ─────────────────────────────────────────────────────────────────────────────
// Dựng OOXML
// ─────────────────────────────────────────────────────────────────────────────

interface RunFmt {
  sz: number; // pt
  b?: boolean;
  i?: boolean;
  u?: boolean;
}

function rPr(f: RunFmt): string {
  return (
    '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>' +
    (f.b ? '<w:b/><w:bCs/>' : '') +
    (f.i ? '<w:i/><w:iCs/>' : '') +
    '<w:color w:val="000000"/>' +
    `<w:sz w:val="${f.sz * 2}"/><w:szCs w:val="${f.sz * 2}"/>` +
    (f.u ? '<w:u w:val="single"/>' : '') +
    '</w:rPr>'
  );
}

function run(text: string, f: RunFmt): string {
  if (text === '') return '';
  const pieces = text.split('\n');
  const inner = pieces.map((p, k) => (k ? '<w:br/>' : '') + (p === '' ? '' : `<w:t xml:space="preserve">${esc(p)}</w:t>`)).join('');
  return `<w:r>${rPr(f)}${inner}</w:r>`;
}

/** `**đậm**`, `*nghiêng*`, `__gạch chân__` trong nội dung → các run tương ứng (không lồng nhau). */
function inline(text: string, base: RunFmt): string {
  const out: string[] = [];
  let last = 0;
  for (const m of text.matchAll(EMPHASIS)) {
    const start = m.index ?? 0;
    if (start > last) out.push(run(text.slice(last, start), base));
    if (m[1] !== undefined) out.push(run(m[1], { ...base, b: true }));
    else if (m[2] !== undefined) out.push(run(m[2], { ...base, u: true }));
    else out.push(run(m[3] ?? '', { ...base, i: true }));
    last = start + m[0].length;
  }
  if (last < text.length) out.push(run(text.slice(last), base));
  return out.join('');
}

interface ParaFmt {
  jc?: 'left' | 'center' | 'both' | 'right';
  beforePt?: number;
  afterPt?: number;
  /** Bội số dòng (1 = dòng đơn). */
  lineMult?: number;
  firstLineCm?: number;
  leftTw?: number;
  rightTw?: number;
  keepNext?: boolean;
  /** Cỡ chữ của dấu đoạn (đoạn trống không làm cao thêm). */
  markPt?: number;
}

function para(inner: string, p: ParaFmt = {}): string {
  const spacing = `<w:spacing w:before="${Math.round((p.beforePt ?? 0) * 20)}" w:after="${Math.round((p.afterPt ?? 0) * 20)}" w:line="${Math.round((p.lineMult ?? 1) * 240)}" w:lineRule="auto"/>`;
  const ind =
    p.firstLineCm || p.leftTw || p.rightTw
      ? `<w:ind w:left="${p.leftTw ?? 0}" w:right="${p.rightTw ?? 0}"${p.firstLineCm ? ` w:firstLine="${cm(p.firstLineCm)}"` : ''}/>`
      : '';
  const mark = p.markPt ? `<w:rPr><w:sz w:val="${p.markPt * 2}"/><w:szCs w:val="${p.markPt * 2}"/></w:rPr>` : '';
  return `<w:p><w:pPr>${p.keepNext ? '<w:keepNext/>' : ''}${spacing}${ind}<w:jc w:val="${p.jc ?? 'left'}"/>${mark}</w:pPr>${inner}</w:p>`;
}

/**
 * ĐƯỜNG KẺ NGANG nét liền, dài `lengthTw`, canh giữa trong khung rộng `containerTw`.
 * Là viền dưới (hoặc trên) của một đoạn trống cao đúng 3 pt — KHÔNG phải chữ gạch chân — nên chiều dài chính xác và không lệch theo font.
 */
function rule(containerTw: number, lengthTw: number, side: 'bottom' | 'top' = 'bottom'): string {
  const inset = Math.max(0, Math.floor((containerTw - lengthTw) / 2));
  return (
    `<w:p><w:pPr><w:pBdr><w:${side} w:val="single" w:sz="6" w:space="0" w:color="000000"/></w:pBdr>` +
    `<w:spacing w:before="0" w:after="0" w:line="60" w:lineRule="exact"/><w:ind w:left="${inset}" w:right="${inset}"/><w:jc w:val="center"/>` +
    '<w:rPr><w:sz w:val="4"/><w:szCs w:val="4"/></w:rPr></w:pPr></w:p>'
  );
}

function cell(widthTw: number, inner: string): string {
  return `<w:tc><w:tcPr><w:tcW w:w="${widthTw}" w:type="dxa"/></w:tcPr>${inner || para('')}</w:tc>`;
}

/** Bảng không viền, cố định độ rộng cột, lề ô bằng 0. */
function table(colsTw: number[], rows: string[][], cantSplit = false): string {
  const grid = colsTw.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const trs = rows
    .map((cells) => `<w:tr>${cantSplit ? '<w:trPr><w:cantSplit/></w:trPr>' : ''}${cells.map((c, k) => cell(colsTw[k] ?? 0, c)).join('')}</w:tr>`)
    .join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${colsTw.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
    '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>' +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>' +
    `<w:tblLook w:val="0000"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${trs}</w:tbl>`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Chuẩn hoá nội dung model đưa vào
// ─────────────────────────────────────────────────────────────────────────────

function asStrings(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [v];
  return arr.map((x) => clean(x).trim()).filter((x) => x !== '');
}

/** Ngày <10 và tháng 1, 2 thêm 0; tháng 3–12 KHÔNG thêm 0 (Điều 8, khoản 2 Phụ lục I). Trả null nếu không khớp mẫu. */
export function normalizeDate(s: string): string | null {
  const m = /ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})/i.exec(s);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const day = d < 10 ? `0${d}` : String(d);
  const month = mo < 3 ? `0${mo}` : String(mo);
  return s.replace(m[0], `ngày ${day} tháng ${month} năm ${m[3]}`);
}

/** Dòng cuối một danh sách "- A;" "- B." : bỏ dấu cuối cũ rồi đặt lại ";" cho các dòng trước và "." cho dòng cuối. */
function listPunctuation(items: string[], single: 'none' | 'period'): string[] {
  return items.map((raw, k) => {
    const t = raw.replace(/^[-•–]\s*/, '').replace(/[;.,]+$/, '').trim();
    if (items.length === 1) return single === 'period' ? t + '.' : t;
    return t + (k === items.length - 1 ? '.' : ';');
  });
}

export interface PreparedSpec {
  spec: Required<Pick<Nd30Spec, 'org' | 'body'>> & Nd30Spec;
  notes: string[];
  warnings: string[];
}

/** Ép dữ liệu thô của model về `Nd30Spec`, tự sửa lỗi nhỏ có thể sửa an toàn và ghi lại. Trả chuỗi nếu thiếu thứ bắt buộc. */
export function prepareNd30Spec(raw: unknown): PreparedSpec | string {
  if (!raw || typeof raw !== 'object') return 'Thiếu nội dung văn bản.';
  const r = raw as Record<string, unknown>;
  const notes: string[] = [];
  const warnings: string[] = [];

  const org = plain(r.org);
  if (!org) return 'Thiếu `org` (cơ quan, tổ chức ban hành văn bản).';
  const body = asStrings(r.body);
  if (body.length === 0) return 'Thiếu `body` (nội dung văn bản, mỗi đoạn một phần tử).';

  const upper = (label: string, v: string): string => {
    const u = v.toLocaleUpperCase('vi-VN');
    if (u !== v) notes.push(`${label} được IN HOA theo thể thức.`);
    return u;
  };

  const parentRaw = plain(r.parent_org);
  const docTypeRaw = plain(r.doc_type);
  const isCongVan = docTypeRaw === '';

  let number = plain(r.number);
  if (!number) {
    number = 'Số: [số]/[ký hiệu]';
  } else if (!/^Số\s*:/i.test(number)) {
    number = `Số: ${number}`;
    notes.push('Đã thêm tiền tố "Số:" vào số, ký hiệu.');
  } else {
    number = number.replace(/^Số\s*:\s*/i, 'Số: ');
  }
  if (!/\[/.test(number) && !/\d+\s*\/\s*\S+/.test(number)) warnings.push('Số, ký hiệu thường có dạng "15/QĐ-BNV" (số/viết tắt loại-viết tắt cơ quan).');

  let placeDate = plain(r.place_date);
  if (!placeDate) {
    placeDate = '[Địa danh], ngày [dd] tháng [m] năm [yyyy]';
  } else {
    const fixed = normalizeDate(placeDate);
    if (fixed === null) {
      if (!/\[/.test(placeDate)) warnings.push('Địa danh, ngày tháng chưa đúng dạng "Hà Nội, ngày 05 tháng 01 năm 2026".');
    } else if (fixed !== placeDate) {
      notes.push('Đã chuẩn số 0 của ngày/tháng (ngày <10 và tháng 1, 2 thêm 0; tháng 3–12 không thêm 0).');
      placeDate = fixed;
    }
  }

  let subject = plain(r.subject);
  if (isCongVan && subject && !/^V\s*\/\s*v\b/i.test(subject)) {
    subject = `V/v ${subject.replace(/^Về việc\s*/i, '')}`;
    notes.push('Đã thêm "V/v" đầu trích yếu công văn.');
  }

  const addressees = asStrings(r.addressees).map(plain);
  if (isCongVan && addressees.length === 0) warnings.push('Công văn cần dòng "Kính gửi: …".');

  const signers: Nd30Signer[] = [];
  const rawSigners = Array.isArray(r.signers) ? r.signers : r.signers && typeof r.signers === 'object' ? [r.signers] : [];
  for (const s of rawSigners) {
    if (!s || typeof s !== 'object') continue;
    const so = s as Record<string, unknown>;
    const titleRaw = asStrings(so.title_lines ?? so.title).map(plain);
    const titles = titleRaw.map((t) => t.toLocaleUpperCase('vi-VN'));
    if (titles.some((t, k) => t !== titleRaw[k])) notes.push('Quyền hạn, chức vụ người ký được IN HOA.');
    let name = plain(so.name);
    if (!name) name = '[Họ và tên]';
    signers.push({ title_lines: titles, name });
  }

  const recipients = listPunctuation(asStrings(r.recipients).map(plain), 'period');
  if (recipients.length > 0 && !recipients.some((x) => /^Lưu\b/i.test(x))) warnings.push('Nơi nhận chưa có dòng cuối "Lưu: VT, …".');
  if (recipients.length === 0) warnings.push('Chưa có "Nơi nhận" (dòng cuối luôn là "- Lưu: VT, <đơn vị soạn> (<số bản>).").');

  // "Căn cứ" kết thúc bằng ; hoặc . (Phụ lục I)
  for (const line of body) {
    if (/^Căn cứ\b/.test(line) && !/[;.,]$/.test(line)) {
      warnings.push(`Dòng "${line.slice(0, 40)}…" cần kết thúc bằng ";" (dòng căn cứ cuối: ".").`);
      break;
    }
  }

  const spec: PreparedSpec['spec'] = {
    org: upper('Tên cơ quan ban hành', org),
    body,
    number,
    place_date: placeDate,
    subject,
    addressees: addressees.length > 1 ? listPunctuation(addressees, 'none') : addressees,
    signers,
    recipients,
    office_address: asStrings(r.office_address).map(plain),
    ...(parentRaw ? { parent_org: upper('Tên cơ quan chủ quản', parentRaw) } : {}),
    doc_type: docTypeRaw ? upper('Tên loại văn bản', docTypeRaw) : '',
  };
  if (spec.doc_type && !spec.subject) warnings.push('Văn bản có tên loại nên có trích yếu ("Về việc …").');
  return { spec, notes, warnings };
}

// ─────────────────────────────────────────────────────────────────────────────
// Dựng văn bản
// ─────────────────────────────────────────────────────────────────────────────

const PLACEHOLDER = /\[[^\]\n]{1,80}\]/g;

function collectPlaceholders(spec: PreparedSpec['spec']): string[] {
  const all = [
    spec.parent_org,
    spec.org,
    spec.number,
    spec.place_date,
    spec.doc_type,
    spec.subject,
    ...(spec.addressees ?? []),
    ...spec.body,
    ...(spec.signers ?? []).flatMap((s) => [...s.title_lines, s.name ?? '']),
    ...(spec.recipients ?? []),
    ...(spec.office_address ?? []),
  ].filter((x): x is string => typeof x === 'string');
  const seen = new Set<string>();
  for (const t of all) for (const m of t.matchAll(PLACEHOLDER)) seen.add(m[0]);
  return [...seen];
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function pageNumberField(sz: number): string {
  const f: RunFmt = { sz };
  return (
    `<w:r>${rPr(f)}<w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r>${rPr(f)}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
    `<w:r>${rPr(f)}<w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r>${rPr(f)}<w:t>2</w:t></w:r>` +
    `<w:r>${rPr(f)}<w:fldChar w:fldCharType="end"/></w:r>`
  );
}

export interface BuildOptions {
  /** Ngày ghi vào thuộc tính tài liệu; mặc định hôm nay. Tiêm vào để test ra kết quả cố định. */
  now?: Date;
}

export function buildNd30Docx(prepared: PreparedSpec, opts: BuildOptions = {}): Nd30Result {
  const { spec } = prepared;
  const isCongVan = !spec.doc_type;
  const rules: RuleReport[] = [];
  const warnings = [...prepared.warnings];

  const widthCm = (text: string, pt: number, style: FontStyle): number => textWidthCm(text, pt, style);
  const twOf = (lenCm: number): number => cm(lenCm);

  /** Ngắt chữ thành các dòng cân bằng vừa `maxCm`; trả về chữ đã chèn xuống dòng và độ rộng dòng DÀI NHẤT (cm). */
  const balanced = (text: string, maxCm: number, pt: number, style: FontStyle): { text: string; widest: number } => {
    const lines = wrapBalanced(text, maxCm, pt, style);
    return { text: lines.join('\n'), widest: Math.min(Math.max(...lines.map((l) => widthCm(l, pt, style))), maxCm) };
  };

  // ── Khối đầu trang: bảng 2 hàng × 2 cột (hàng 1: tên cơ quan | quốc hiệu, tiêu ngữ; hàng 2: số | địa danh, ngày — thẳng hàng với nhau)
  const leftW = HEADER_LEFT_TW;
  const rightW = HEADER_RIGHT_TW;
  const leftCm = leftW / TW_PER_CM - 0.15; // chừa mép an toàn để Word không tự ngắt thêm một dòng

  const left1: string[] = [];
  if (spec.parent_org) left1.push(para(run(balanced(spec.parent_org, leftCm, 12, 'regular').text, { sz: 12 }), { jc: 'center' }));
  const orgLines = balanced(spec.org, leftCm, 12, 'bold');
  left1.push(para(run(orgLines.text, { sz: 12, b: true }), { jc: 'center' }));
  // Đường kẻ bám theo dòng DÀI NHẤT của tên cơ quan (tên hai dòng thì lấy dòng dài hơn).
  const orgCm = orgLines.widest;
  const orgRuleCm = orgCm * RULE_RATIO;
  left1.push(rule(leftW, twOf(orgRuleCm)));
  rules.push({ role: 'co_quan', lengthCm: round2(orgRuleCm), textCm: round2(orgCm), ratio: RULE_RATIO, note: 'dưới tên cơ quan ban hành, 1/3–1/2 độ dài dòng chữ, canh giữa' });

  const right1: string[] = [
    para(run(QUOC_HIEU, { sz: 12, b: true }), { jc: 'center' }),
    para(run(TIEU_NGU, { sz: 13, b: true }), { jc: 'center' }),
  ];
  const tieuNguCm = widthCm(TIEU_NGU, 13, 'bold');
  right1.push(rule(rightW, twOf(tieuNguCm)));
  rules.push({ role: 'tieu_ngu', lengthCm: round2(tieuNguCm), textCm: round2(tieuNguCm), ratio: 1, note: 'dưới tiêu ngữ, dài bằng dòng chữ, canh giữa' });

  const left2: string[] = [para(run(spec.number ?? '', { sz: 13 }), { jc: 'center', beforePt: 6 })];
  if (isCongVan && spec.subject) left2.push(para(run(balanced(spec.subject, leftCm, 12, 'regular').text, { sz: 12 }), { jc: 'center', beforePt: 6 })); // V/v: KHÔNG có đường kẻ
  const right2: string[] = [para(run(spec.place_date ?? '', { sz: 13, i: true }), { jc: 'center', beforePt: 6 })];

  const out: string[] = [table([leftW, rightW], [[left1.join(''), right1.join('')], [left2.join(''), right2.join('')]])];

  // ── Tên loại + trích yếu (văn bản có tên loại)
  if (!isCongVan) {
    out.push(para(run(spec.doc_type ?? '', { sz: 14, b: true }), { jc: 'center', beforePt: 14, keepNext: true }));
    if (spec.subject) {
      const maxCm = 12; // trích yếu nằm giữa trang, không rộng quá 12 cm
      const sj = balanced(spec.subject, maxCm, 14, 'bold');
      const subjCm = sj.widest;
      const inset = cm((TEXT_WIDTH_CM - maxCm) / 2);
      out.push(para(run(sj.text, { sz: 14, b: true }), { jc: 'center', keepNext: true, leftTw: inset, rightTw: inset }));
      const ruleCm = subjCm * RULE_RATIO;
      out.push(rule(TEXT_WIDTH_TW, twOf(ruleCm)));
      rules.push({ role: 'trich_yeu', lengthCm: round2(ruleCm), textCm: round2(subjCm), ratio: RULE_RATIO, note: 'dưới trích yếu, 1/3–1/2 độ dài dòng chữ, canh giữa' });
    }
  }

  // ── Kính gửi
  const to = spec.addressees ?? [];
  if (to.length === 1) {
    out.push(para(run(`Kính gửi: ${to[0]}`, { sz: 14 }), { jc: 'center', beforePt: 8, afterPt: 6 }));
  } else if (to.length > 1) {
    to.forEach((x, k) => {
      if (k === 0) out.push(para(run('Kính gửi:', { sz: 14 }), { jc: 'left', beforePt: 8, leftTw: cm(3) }));
      out.push(para(run(`- ${x}`, { sz: 14 }), { jc: 'left', leftTw: cm(4.9), afterPt: k === to.length - 1 ? 6 : 0 }));
    });
  } else {
    out.push(para('', { markPt: 6 }));
  }

  // ── Nội dung
  const body = spec.body;
  body.forEach((line, n) => {
    const last = n === body.length - 1;
    if (line.startsWith('## ')) {
      line
        .slice(3)
        .split('|')
        .forEach((t, j) => out.push(para(inline(plain(t), { sz: 14, b: true }), { jc: 'center', beforePt: j === 0 ? 6 : 0, afterPt: j === 0 ? 0 : 6, keepNext: true })));
    } else if (/^(Căn cứ|Theo đề nghị|Xét đề nghị)/.test(line)) {
      out.push(para(inline(line, { sz: 14, i: true }), { jc: 'both', firstLineCm: 1.27, afterPt: 6, lineMult: 1.3 }));
    } else if (/^Điều\s+\d+[.:]/.test(line)) {
      // «Điều 2. Hiệu lực thi hành» (tiêu đề đứng một mình, không kết thúc bằng dấu câu) → đậm cả dòng; «Điều 1. Ban hành … này.» (câu có nội dung)
      // → chỉ đậm «Điều 1.», phần còn lại in thường — đúng cách trình bày quyết định cá biệt.
      const m = /^(Điều\s+\d+[.:])\s*(.*)$/.exec(line);
      const head = m?.[1] ?? line;
      const rest = m?.[2] ?? '';
      const isTitle = rest === '' || !/[.;:,]$/.test(rest);
      if (isTitle) out.push(para(inline(line, { sz: 14, b: true }), { jc: 'both', firstLineCm: 1.27, afterPt: 6, lineMult: 1.3, keepNext: true }));
      else out.push(para(run(`${head} `, { sz: 14, b: true }) + inline(rest, { sz: 14 }), { jc: 'both', firstLineCm: 1.27, afterPt: 6, lineMult: 1.3 }));
    } else {
      out.push(para(inline(line, { sz: 14 }), { jc: 'both', firstLineCm: 1.27, afterPt: 6, lineMult: 1.3, keepNext: last }));
    }
  });

  // ── Nơi nhận (trái) | quyền hạn, chức vụ, chữ ký, họ tên (phải)
  const signers = spec.signers ?? [];
  const recipients = spec.recipients ?? [];
  if (signers.length > 0 || recipients.length > 0) {
    out.push(para('', { keepNext: true, markPt: 6 }));
    // Khối chữ ký: 1 người 7,4 cm; 2 người mỗi người 5,6 cm; 3 người trở lên mỗi người 4,4 cm. «Nơi nhận» lấy phần còn lại.
    const perCm = signers.length <= 1 ? 7.4 : signers.length === 2 ? 5.6 : 4.4;
    const rw = signers.length === 0 ? 0 : cm(perCm) * signers.length;
    const leftTw = TEXT_WIDTH_TW - rw;
    const cols = signers.length > 0 ? [leftTw, ...signers.map(() => cm(perCm))] : [TEXT_WIDTH_TW];
    const nn: string[] = [];
    if (recipients.length > 0) {
      nn.push(para(run('Nơi nhận:', { sz: 12, b: true, i: true }), { jc: 'left' }));
      for (const x of recipients) nn.push(para(run(`- ${x}`, { sz: 11 }), { jc: 'left' }));
    }
    const cells = [nn.join('')];
    // Mỗi dòng quyền hạn/chức vụ được ngắt cân bằng cho vừa cột; các cột chữ ký được đệm cho BẰNG SỐ DÒNG
    // để họ tên của mọi người ký thẳng hàng với nhau (không thì người có chức vụ ngắn bị đẩy lên cao hơn).
    const titleLines = signers.map((s) => s.title_lines.flatMap((t) => wrapBalanced(t, perCm - 0.25, 14, 'bold')));
    const most = Math.max(0, ...titleLines.map((l) => l.length));
    signers.forEach((s, k) => {
      const lines = titleLines[k].map((t) => para(run(t, { sz: 14, b: true }), { jc: 'center', keepNext: true }));
      for (let pad = titleLines[k].length; pad < most; pad++) lines.push(para('', { jc: 'center', keepNext: true }));
      lines.push(para(run(s.name ?? '', { sz: 14, b: true }), { jc: 'center', beforePt: 60 }));
      cells.push(lines.join(''));
    });
    out.push(table(cols, [cells], true));
  }
  out.push(para('', { markPt: 1 }));

  // ── Ô 13: địa chỉ cơ quan ở CUỐI TRANG 1, dưới đường kẻ nét liền hết chiều ngang vùng trình bày → chân trang của trang đầu
  const addr = spec.office_address ?? [];
  let footerXml = '';
  if (addr.length > 0) {
    const first = `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="6" w:space="4" w:color="000000"/></w:pBdr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>${run(addr[0] ?? '', { sz: 11 })}</w:p>`;
    const rest = addr.slice(1).map((x) => para(run(x, { sz: 11 }), { jc: 'left' }));
    footerXml = `${XML_DECL}<w:ftr ${W_NS}>${first}${rest.join('')}</w:ftr>`;
    rules.push({ role: 'dia_chi', lengthCm: round2(TEXT_WIDTH_CM), note: 'trên khối địa chỉ cơ quan (ô 13), cuối trang 1, nét liền hết chiều ngang vùng trình bày' });
  }

  const sect =
    '<w:sectPr>' +
    '<w:headerReference w:type="default" r:id="rIdH1"/><w:headerReference w:type="first" r:id="rIdH2"/>' +
    (footerXml ? '<w:footerReference w:type="first" r:id="rIdF1"/>' : '') +
    `<w:pgSz w:w="${PAGE.widthTw}" w:h="${PAGE.heightTw}"/>` +
    `<w:pgMar w:top="${PAGE.topTw}" w:right="${PAGE.rightTw}" w:bottom="${PAGE.bottomTw}" w:left="${PAGE.leftTw}" w:header="567" w:footer="567" w:gutter="0"/>` +
    '<w:titlePg/></w:sectPr>';

  const documentXml = `${XML_DECL}<w:document ${W_NS}><w:body>${out.join('')}${sect}</w:body></w:document>`;

  const headerDefault = `${XML_DECL}<w:hdr ${W_NS}>${para(pageNumberField(14), { jc: 'center' })}</w:hdr>`;
  const headerFirst = `${XML_DECL}<w:hdr ${W_NS}>${para('', { markPt: 6 })}</w:hdr>`;

  const stylesXml =
    `${XML_DECL}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>' +
    '<w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:val="vi-VN" w:eastAsia="vi-VN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
    '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '</w:styles>';

  const settingsXml =
    `${XML_DECL}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/>` +
    '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>';

  const rels =
    `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    '<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' +
    '<Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
    '<Relationship Id="rIdH2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header2.xml"/>' +
    (footerXml ? '<Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : '') +
    '</Relationships>';

  const contentTypes =
    `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
    '<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
    (footerXml ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : '') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';

  const rootRels =
    `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>';

  const iso = (opts.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const title = esc([spec.doc_type || 'CÔNG VĂN', spec.subject].filter(Boolean).join(' - '));
  const coreXml =
    `${XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
    'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${title}</dc:title><dc:creator>${ND30_CREATOR}</dc:creator><dc:language>vi-VN</dc:language>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Locaith AI</Application></Properties>`;

  const parts: Record<string, string> = {
    '[Content_Types].xml': contentTypes,
    '_rels/.rels': rootRels,
    'word/document.xml': documentXml,
    'word/_rels/document.xml.rels': rels,
    'word/styles.xml': stylesXml,
    'word/settings.xml': settingsXml,
    'word/header1.xml': headerDefault,
    'word/header2.xml': headerFirst,
    ...(footerXml ? { 'word/footer1.xml': footerXml } : {}),
    'docProps/core.xml': coreXml,
    'docProps/app.xml': appXml,
  };

  const files: Record<string, Uint8Array> = {};
  for (const [name, xml] of Object.entries(parts)) files[name] = strToU8(xml);
  const bytes = zipSync(files, { level: 6, mtime: new Date(Date.UTC(2026, 0, 1)) });

  return { bytes, parts, rules, notes: prepared.notes, warnings, placeholders: collectPlaceholders(spec), isCongVan };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Đổi twip → cm (dùng trong kiểm thử và báo cáo). */
export const twipToCm = (tw: number): number => tw / TW_PER_CM;
