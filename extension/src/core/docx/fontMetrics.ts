/**
 * Độ rộng chữ Times New Roman (đơn vị 1/1000 em) để tính ĐỘ DÀI đường kẻ của văn bản hành chính:
 * Nghị định 30/2020/NĐ-CP đòi đường kẻ dưới tiêu ngữ "bằng độ dài dòng chữ", còn dưới tên cơ quan và dưới trích yếu
 * "từ 1/3 đến 1/2 độ dài dòng chữ" — nên phải biết dòng chữ dài bao nhiêu mà không cần Word đo hộ.
 *
 * Số liệu là bảng AFM chuẩn của Times (Roman / Bold / Italic), trùng Times New Roman đến từng đơn vị ở các ký tự Latinh.
 * Chữ tiếng Việt có dấu dùng độ rộng của chữ gốc (à, ả, ạ, ă, â… = a; ơ = o; ư = u; đ = d): đủ chính xác (sai số vài %) cho mục đích này.
 */

export type FontStyle = 'regular' | 'bold' | 'italic';

const DIGITS = '0123456789';

function table(entries: Record<string, number>, digits: number): Record<string, number> {
  const t: Record<string, number> = { ...entries };
  for (const d of DIGITS) t[d] = digits;
  return t;
}

const REGULAR = table(
  {
    ' ': 250, '!': 333, '"': 408, '#': 500, $: 500, '%': 833, '&': 778, "'": 180, '(': 333, ')': 333, '*': 500, '+': 564, ',': 250, '-': 333, '.': 250, '/': 278,
    ':': 278, ';': 278, '<': 564, '=': 564, '>': 564, '?': 444, '@': 921,
    A: 722, B: 667, C: 667, D: 722, E: 611, F: 556, G: 722, H: 722, I: 333, J: 389, K: 722, L: 611, M: 889, N: 722, O: 722, P: 556, Q: 722, R: 667, S: 556, T: 611, U: 722, V: 722, W: 944, X: 722, Y: 722, Z: 611,
    a: 444, b: 500, c: 444, d: 500, e: 444, f: 333, g: 500, h: 500, i: 278, j: 278, k: 500, l: 278, m: 778, n: 500, o: 500, p: 500, q: 500, r: 333, s: 389, t: 278, u: 500, v: 500, w: 722, x: 500, y: 500, z: 444,
  },
  500,
);

const BOLD = table(
  {
    ' ': 250, '!': 333, '"': 555, '#': 500, $: 500, '%': 1000, '&': 833, "'": 278, '(': 333, ')': 333, '*': 500, '+': 570, ',': 250, '-': 333, '.': 250, '/': 278,
    ':': 333, ';': 333, '<': 570, '=': 570, '>': 570, '?': 500, '@': 930,
    A: 722, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 778, I: 389, J: 500, K: 778, L: 667, M: 944, N: 722, O: 778, P: 611, Q: 778, R: 722, S: 556, T: 667, U: 722, V: 722, W: 1000, X: 722, Y: 722, Z: 667,
    a: 500, b: 556, c: 444, d: 556, e: 444, f: 333, g: 500, h: 556, i: 278, j: 333, k: 556, l: 278, m: 833, n: 556, o: 500, p: 556, q: 556, r: 444, s: 389, t: 333, u: 556, v: 500, w: 722, x: 500, y: 500, z: 444,
  },
  500,
);

const ITALIC = table(
  {
    ' ': 250, '!': 333, '"': 420, '#': 500, $: 500, '%': 833, '&': 778, "'": 214, '(': 333, ')': 333, '*': 500, '+': 675, ',': 250, '-': 333, '.': 250, '/': 278,
    ':': 333, ';': 333, '<': 675, '=': 675, '>': 675, '?': 500, '@': 920,
    A: 611, B: 611, C: 667, D: 722, E: 611, F: 611, G: 722, H: 722, I: 333, J: 444, K: 667, L: 556, M: 833, N: 667, O: 722, P: 611, Q: 722, R: 611, S: 500, T: 556, U: 722, V: 611, W: 833, X: 611, Y: 556, Z: 556,
    a: 500, b: 500, c: 444, d: 500, e: 444, f: 278, g: 500, h: 500, i: 278, j: 278, k: 444, l: 278, m: 722, n: 500, o: 500, p: 500, q: 500, r: 389, s: 389, t: 278, u: 500, v: 444, w: 667, x: 444, y: 444, z: 389,
  },
  500,
);

const TABLES: Record<FontStyle, Record<string, number>> = { regular: REGULAR, bold: BOLD, italic: ITALIC };

/** Chữ gốc của một ký tự có dấu: "ế" → "e", "Đ" → "D". Ký tự không có chữ gốc Latinh giữ nguyên. */
function baseOf(ch: string): string {
  if (ch === 'đ') return 'd';
  if (ch === 'Đ') return 'D';
  const first = ch.normalize('NFD')[0];
  return first ?? ch;
}

/** Độ rộng của một chuỗi, tính bằng điểm (pt), ở cỡ chữ `sizePt` và kiểu `style`. */
export function textWidthPt(text: string, sizePt: number, style: FontStyle = 'regular'): number {
  const t = TABLES[style];
  let units = 0;
  for (const ch of text.normalize('NFC')) units += t[baseOf(ch)] ?? 500;
  return (units / 1000) * sizePt;
}

/** 1 cm = 28,3465 pt. */
export const PT_PER_CM = 72 / 2.54;

export function textWidthCm(text: string, sizePt: number, style: FontStyle = 'regular'): number {
  return textWidthPt(text, sizePt, style) / PT_PER_CM;
}

// ─────────────────────────────────────────────────────────────────────────────
// Ngắt dòng tên cơ quan / trích yếu
// ─────────────────────────────────────────────────────────────────────────────

/** Bỏ dấu + IN HOA để so khớp cụm từ ("Đào tạo" = "DAO TAO"). */
function key(word: string): string {
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase();
}

/** Các cặp từ KHÔNG được cắt giữa chừng (cụm danh từ quen thuộc trong tên cơ quan). */
const GLUE = new Set(
  [
    'UY BAN', 'NHAN DAN', 'HOI DONG', 'DAO TAO', 'GIAO DUC', 'XA HOI', 'THANH PHO', 'THI XA', 'THI TRAN', 'NOI VU', 'TAI CHINH', 'NGOAI VU', 'TU PHAP',
    'KE HOACH', 'DAU TU', 'CONG THUONG', 'NONG NGHIEP', 'NONG THON', 'PHAT TRIEN', 'TAI NGUYEN', 'MOI TRUONG', 'GIAO THONG', 'VAN TAI', 'XAY DUNG',
    'THONG TIN', 'TRUYEN THONG', 'LAO DONG', 'THUONG BINH', 'KHOA HOC', 'CONG NGHE', 'VAN HOA', 'THE THAO', 'DU LICH', 'QUOC PHONG', 'CONG AN',
    'VAN PHONG', 'THANH TRA', 'KIEM SAT', 'TOA AN', 'TRUNG UONG', 'HO CHI', 'CHI MINH', 'Y TE', 'DAN TOC', 'TON GIAO', 'QUAN LY',
  ].map((s) => s),
);
/** Từ nối: không nên đứng đầu hoặc cuối một dòng. */
const CONNECTIVE = new Set(['VA', 'CUA', 'THUOC', 'TAI', 'VE', 'DE', 'CHO', 'O', 'TRONG']);
/** Từ mở đầu đơn vị hành chính: ngắt dòng ngay TRƯỚC chúng là chỗ đẹp nhất ("… / TỈNH SƠN LA"). */
const PLACE_HEAD = new Set(['TINH', 'HUYEN', 'QUAN', 'PHUONG']);

/** Phạt (cm) khi cắt giữa words[p-1] và words[p]; âm = thưởng. */
function breakPenalty(words: string[], p: number): number {
  const L = key(words[p - 1]);
  const R = key(words[p]);
  let pen = 0;
  if (GLUE.has(`${L} ${R}`)) pen += 4;
  if (CONNECTIVE.has(R)) pen += 1.5;
  if (CONNECTIVE.has(L)) pen += 1.5;
  const next = words[p + 1] ? key(words[p + 1]) : '';
  const placeHead = PLACE_HEAD.has(R) || (R === 'THANH' && next === 'PHO') || (R === 'THI' && (next === 'XA' || next === 'TRAN')) || (R === 'XA' && next !== 'HOI');
  if (placeHead) pen -= 0.8;
  return pen;
}

/**
 * Chia chữ thành các dòng CÂN BẰNG sao cho mỗi dòng vừa `maxCm`, ngắt ở chỗ tự nhiên của tên cơ quan.
 * Văn bản hành chính thật ngắt "ỦY BAN NHÂN DÂN / TỈNH SƠN LA" và "SỞ GIÁO DỤC VÀ ĐÀO TẠO / TỈNH SƠN LA" — không để Word tự ngắt
 * thành "… TỈNH SƠN / LA" (một chữ rớt lẻ dòng), và cũng không cắt giữa cụm ("ĐÀO / TẠO", "NHÂN / DÂN").
 * Duyệt mọi cách đặt điểm ngắt (tên cơ quan ít từ nên rẻ), chọn cách có (dòng dài nhất + phạt cụm + phạt tràn) nhỏ nhất.
 */
export function wrapBalanced(text: string, maxCm: number, sizePt: number, style: FontStyle = 'regular', maxLines = 4): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const w = (s: string): number => textWidthCm(s, sizePt, style);
  if (words.length <= 1 || w(words.join(' ')) <= maxCm) return [words.join(' ')];

  const n = words.length;
  // Độ rộng mọi đoạn words[a..b) — tính một lần.
  const seg: number[][] = Array.from({ length: n + 1 }, () => Array<number>(n + 1).fill(0));
  for (let a = 0; a < n; a++) for (let b = a + 1; b <= n; b++) seg[a][b] = w(words.slice(a, b).join(' '));
  const pen: number[] = Array.from({ length: n }, (_, p) => (p === 0 ? 0 : breakPenalty(words, p)));

  interface Cand {
    cuts: number[];
    cost: number;
    fits: boolean;
  }
  let best: Cand | null = null;
  for (let k = 2; k <= Math.min(maxLines, n); k++) {
    const holder: { v: Cand | null } = { v: null };
    // Chọn k-1 điểm ngắt tăng dần trong 1..n-1.
    const cuts: number[] = [];
    const walk = (start: number): void => {
      if (cuts.length === k - 1) {
        const bounds = [0, ...cuts, n];
        let widest = 0;
        let over = 0;
        for (let j = 0; j < k; j++) {
          const x = seg[bounds[j]][bounds[j + 1]];
          widest = Math.max(widest, x);
          if (x > maxCm) over += x - maxCm;
        }
        let cost = widest + 10 * over;
        for (const c of cuts) cost += pen[c];
        if (!holder.v || cost < holder.v.cost) holder.v = { cuts: [...cuts], cost, fits: over === 0 };
        return;
      }
      for (let c = start; c <= n - (k - 1 - cuts.length); c++) {
        cuts.push(c);
        walk(c + 1);
        cuts.pop();
      }
    };
    walk(1);
    if (holder.v) {
      best = holder.v;
      if (holder.v.fits) break; // ít dòng nhất mà vẫn vừa
    }
  }
  if (!best) return [words.join(' ')];
  const bounds = [0, ...best.cuts, n];
  return bounds.slice(0, -1).map((s, j) => words.slice(s, bounds[j + 1]).join(' '));
}