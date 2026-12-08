/**
 * Góp ý cho Locaith từ bản trình duyệt — như Claude: nút 👍/👎 dưới MỖI câu trả lời.
 *
 * Chạm 👍/👎 là GHI NHẬN và GỬI NGAY về Locaith (nhóm góp ý của đội) — không mở trang nào, không bắt viết gì. Sau đó mới có ô góp ý
 * tuỳ chọn: với 👎 chọn lý do và/hoặc gõ vài chữ, với 👍 gõ điều mình thích. Từ 0.7.24 không còn dải mời chấm sao bật lên sau vài lần dùng.
 *
 * Đánh giá CÔNG KHAI trên Chrome Web Store thì không ai gửi thay người dùng được (Google không có cách nào): đó là lối cố định ở Cài đặt,
 * như nhau cho mọi người, không tặng gì để đổi lấy đánh giá (chính sách cửa hàng cấm thao túng hay mua đánh giá).
 *
 * Vì sao làm ở tầng dữ liệu: phải nhớ câu trả lời nào đã chấm (nút giữ trạng thái khi mở lại khung), giữ góp ý chưa gửi được (mất mạng)
 * để gửi lại lần sau, và chịu được dữ liệu hỏng hoặc của bản cũ trong storage. Hàm thuần → test được từng luật.
 *
 * Dữ liệu gửi đi chỉ gồm 👍/👎, lý do và chữ người dùng tự gõ (nếu có), tên mô hình đã viết câu trả lời, phiên bản / ngôn ngữ / số lần dùng —
 * KHÔNG có nội dung cuộc trò chuyện, địa chỉ trang, email, khoá hay mã máy.
 */

import { FEEDBACK_REASONS, type FeedbackReason, type FeedbackThumb } from '../shared/protocol';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Mã mục của tiện ích trên Chrome Web Store: 32 chữ cái a–p.
 * Bản 0.6.27 mang một mã gõ nhầm (29 ký tự, không tồn tại) và cả test cũng chép đúng mã sai đó — nút «Đánh giá» mở một trang không có thật.
 * Nay có test kiểm đúng định dạng; đổi mục cửa hàng thì sửa MỘT chỗ này.
 */
export const CHROME_STORE_ID = 'amngiccgboohakecgdiadjkdfcablkjc';

/** Trang đánh giá công khai của tiện ích trên Chrome Web Store — lối cố định ở Cài đặt; người dùng tự viết ở đó. */
export const RATING_URL = {
  vi: `https://chromewebstore.google.com/detail/${CHROME_STORE_ID}/reviews?hl=vi`,
  en: `https://chromewebstore.google.com/detail/${CHROME_STORE_ID}/reviews?hl=en`,
} as const;

/** Nơi nhận góp ý: cùng máy chủ với cổng Locaith; đi tới nhóm góp ý của đội (đã có sẵn, cho phép ẩn danh, có giới hạn tốc độ). */
export const RATING_ENDPOINT = 'https://studio-api.locaith.com/api/feedback';

/** Độ dài tối đa của góp ý bằng chữ. */
export const RATING_COMMENT_MAX = 500;
/** Góp ý chưa gửi được (mất mạng…) chỉ giữ chừng này ngày rồi bỏ. */
export const RATING_PENDING_DAYS = 30;
/** Hàng chờ gửi tối đa — đủ cho vài lần chấm liền tay lúc mất mạng; quá thì bỏ mục cũ nhất. */
export const RATING_PENDING_MAX = 6;
/** Nhớ 👍/👎 của chừng này câu trả lời gần nhất, để nút giữ trạng thái khi mở lại cuộc cũ. */
export const RATING_GIVEN_MAX = 300;

/**
 * Loại mục chờ gửi: 'thumb' = 👍/👎, 'detail' = góp ý chi tiết sau đó.
 * 'stars' / 'comment' = hàng chờ của bản ≤ 0.7.23 (dải chấm sao): vẫn đọc lại được để gửi nốt, không tạo mới.
 */
export type RatingKind = 'thumb' | 'detail' | 'stars' | 'comment';

/** Một thứ chờ gửi về Locaith. */
export interface RatingPending {
  kind: RatingKind;
  at: number;
  thumb?: FeedbackThumb;
  reason?: FeedbackReason;
  comment?: string;
  /** Mô hình đã viết câu trả lời được góp ý — chỉ tên, không nội dung. */
  model?: string;
  /** Số sao — chỉ mục của bản cũ. */
  stars?: number;
}

/** 👍/👎 đã chấm cho một câu trả lời. */
export interface RatingGiven {
  id: string;
  thumb: FeedbackThumb;
  at: number;
}

export interface RatingState {
  /** Số tin người dùng đã gửi (chỉ tin thật) — đi kèm góp ý để đội biết người góp ý đã dùng nhiều hay ít. */
  sends: number;
  /** 👍/👎 đã chấm, cũ trước mới sau (tối đa RATING_GIVEN_MAX). */
  given?: RatingGiven[];
  /** Lần gần nhất gửi được một thứ về Locaith. */
  sentAt?: number;
  /** Chưa gửi được (mất mạng, máy chủ bận…) — thử lại ở lần mở sau. */
  pending?: RatingPending[];
}

export const EMPTY_RATING: RatingState = { sends: 0 };

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const starsOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : undefined);
const thumbOf = (v: unknown): FeedbackThumb | undefined => (v === 'up' || v === 'down' ? v : undefined);
const reasonOf = (v: unknown): FeedbackReason | undefined => (typeof v === 'string' && (FEEDBACK_REASONS as readonly string[]).includes(v) ? (v as FeedbackReason) : undefined);
/** id câu trả lời: chuỗi ngắn gồm chữ, số và . _ : - (như newId tạo). */
const ID_RX = /^[\w.:-]{1,80}$/;
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && ID_RX.test(v) ? v : undefined);
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, RATING_COMMENT_MAX) : '');

/** Tên mô hình gửi kèm: chỉ giữ chữ, số và . _ : / + - (bỏ khoảng trắng, @…), tối đa 60 ký tự. */
export function cleanModel(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[^\w.:/+-]/g, '').slice(0, 60);
  return s || undefined;
}

function sanitizePending(v: unknown, now: number): RatingPending[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: RatingPending[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const at = num(o.at);
    if (!at || now - at > RATING_PENDING_DAYS * DAY_MS) continue;
    const comment = textOf(o.comment);
    const model = cleanModel(o.model);
    const thumb = thumbOf(o.thumb);
    if (o.kind === 'thumb' && thumb) {
      out.push({ kind: 'thumb', thumb, at, ...(model ? { model } : {}) });
    } else if (o.kind === 'detail' && thumb) {
      const reason = thumb === 'down' ? reasonOf(o.reason) : undefined;
      if (reason || comment) out.push({ kind: 'detail', thumb, at, ...(reason ? { reason } : {}), ...(comment ? { comment } : {}), ...(model ? { model } : {}) });
    } else if (o.kind === 'stars' || o.kind === 'comment') {
      const stars = starsOf(o.stars);
      if (stars && o.kind === 'stars') out.push({ kind: 'stars', stars, at });
      else if (stars && comment) out.push({ kind: 'comment', stars, comment, at });
    }
  }
  return out.length ? out.slice(-RATING_PENDING_MAX) : undefined;
}

function sanitizeGiven(v: unknown): RatingGiven[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const byId = new Map<string, RatingGiven>();
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = idOf(o.id);
    const thumb = thumbOf(o.thumb);
    const at = num(o.at);
    if (!id || !thumb || !at) continue;
    byId.delete(id); // giữ lần chấm SAU CÙNG của mỗi câu, đúng thứ tự thời gian
    byId.set(id, { id, thumb, at });
  }
  const out = [...byId.values()].slice(-RATING_GIVEN_MAX);
  return out.length ? out : undefined;
}

/** Chuẩn hoá dữ liệu đọc từ storage (có thể bị sửa tay hoặc của bản cũ: các trường của dải chấm sao cũ bị bỏ). */
export function sanitizeRating(v: unknown, now = Date.now()): RatingState {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...EMPTY_RATING };
  const o = v as Record<string, unknown>;
  const sends = typeof o.sends === 'number' && Number.isFinite(o.sends) ? Math.max(0, Math.min(100_000, Math.round(o.sends))) : 0;
  const given = sanitizeGiven(o.given);
  const pending = sanitizePending(o.pending, now);
  return {
    sends,
    ...(given ? { given } : {}),
    ...(num(o.sentAt) ? { sentAt: num(o.sentAt) } : {}),
    ...(pending ? { pending } : {}),
  };
}

/** Ghi nhận một lần gửi tin: trả về trạng thái mới (không sửa bản gốc). */
export function countRatingSend(s: RatingState): RatingState {
  return { ...s, sends: Math.min(100_000, s.sends + 1) };
}

/** 👍/👎 đã chấm cho câu trả lời `id` (nếu có). */
export function thumbFor(s: RatingState, id: string): FeedbackThumb | undefined {
  return s.given?.find((g) => g.id === id)?.thumb;
}

/** Bảng id → 👍/👎 cho giao diện. */
export function givenMap(s: RatingState): Record<string, FeedbackThumb> {
  const out: Record<string, FeedbackThumb> = {};
  for (const g of s.given ?? []) out[g.id] = g.thumb;
  return out;
}

const enqueue = (s: RatingState, item: RatingPending): RatingPending[] => [...(s.pending ?? []), item].slice(-RATING_PENDING_MAX);

/**
 * Người dùng chạm 👍/👎 dưới một câu trả lời: nhớ ngay và xếp hàng gửi về Locaith.
 * Chạm lại đúng nút đã chọn → giữ nguyên (không gửi trùng); đổi 👍 ↔ 👎 → nhớ lựa chọn mới và gửi lựa chọn mới.
 * id hay nút không hợp lệ → giữ nguyên.
 */
export function giveThumb(s: RatingState, id: string, thumb: FeedbackThumb, model?: string, now = Date.now()): RatingState {
  const key = idOf(id);
  const t = thumbOf(thumb);
  if (!key || !t || thumbFor(s, key) === t) return s;
  const m = cleanModel(model);
  const given = [...(s.given ?? []).filter((g) => g.id !== key), { id: key, thumb: t, at: now }].slice(-RATING_GIVEN_MAX);
  return { ...s, given, pending: enqueue(s, { kind: 'thumb', thumb: t, at: now, ...(m ? { model: m } : {}) }) };
}

/**
 * Góp ý chi tiết (tuỳ chọn) cho câu trả lời ĐÃ chấm: lý do (chỉ có nghĩa sau 👎) và/hoặc vài chữ.
 * Chưa chấm câu đó, hoặc không còn gì để gửi → giữ nguyên.
 */
export function addDetail(s: RatingState, id: string, detail: { reason?: unknown; text?: unknown }, model?: string, now = Date.now()): RatingState {
  const key = idOf(id);
  const thumb = key ? thumbFor(s, key) : undefined;
  if (!thumb) return s;
  const reason = thumb === 'down' ? reasonOf(detail.reason) : undefined;
  const comment = textOf(detail.text);
  if (!reason && !comment) return s;
  const m = cleanModel(model);
  return { ...s, pending: enqueue(s, { kind: 'detail', thumb, at: now, ...(reason ? { reason } : {}), ...(comment ? { comment } : {}), ...(m ? { model: m } : {}) }) };
}

/** Đã gửi xong (hoặc máy chủ từ chối hẳn) mục `item` của hàng chờ — so theo loại + thời điểm. Không còn trong hàng → giữ nguyên. */
export function markSent(s: RatingState, item: Pick<RatingPending, 'kind' | 'at'>, now = Date.now()): RatingState {
  const list = s.pending ?? [];
  const idx = list.findIndex((p) => p.kind === item.kind && p.at === item.at);
  if (idx < 0) return s;
  const left = list.filter((_, i) => i !== idx);
  const { pending: _drop, ...rest } = s;
  void _drop;
  return { ...rest, sentAt: now, ...(left.length ? { pending: left } : {}) };
}

/** Nội dung gửi về nhóm góp ý của Locaith (khớp `FeedbackRequest` của backend: message, page, rating tuỳ chọn). */
export interface RatingPayload {
  message: string;
  page: string;
  /** Số sao 1–5 — chỉ mục chấm sao của bản cũ; 👍/👎 không quy ra sao. */
  rating?: number;
}

export interface RatingContext {
  version: string;
  lang: 'vi' | 'en';
  sends: number;
  browser: 'chrome' | 'edge';
}

/** Nhãn lý do cho đội đọc trong nhóm góp ý (tiếng Việt, bất kể ngôn ngữ giao diện). */
const REASON_VI: Record<FeedbackReason, string> = {
  wrong: 'Sai thông tin',
  ignored: 'Không làm đúng yêu cầu',
  incomplete: 'Chưa xong / còn thiếu',
  bug: 'Lỗi tiện ích',
  other: 'Khác',
};

/**
 * Dựng nội dung gửi. KHÔNG có danh tính hay nội dung trò chuyện: không email, không địa chỉ trang đang xem, không khoá, không mã máy —
 * chỉ 👍/👎 (hoặc số sao của bản cũ), lý do và chữ người dùng tự gõ (nếu có), và dòng «tiện ích · phiên bản · ngôn ngữ · số lần dùng · mô hình».
 */
export function buildRatingPayload(p: RatingPending, ctx: RatingContext): RatingPayload {
  const where = ctx.browser === 'edge' ? 'Edge' : 'Chrome';
  const page = `tiện ích ${where} · v${ctx.version.slice(0, 20)} · ${ctx.lang} · ${ctx.sends} lượt dùng${p.model ? ` · mô hình ${p.model}` : ''}`;
  const icon = p.thumb === 'down' ? '👎' : '👍';
  switch (p.kind) {
    case 'thumb':
      return { message: `${icon} ${p.thumb === 'down' ? 'Câu trả lời chưa tốt' : 'Câu trả lời tốt'} (tiện ích ${where})`, page };
    case 'detail': {
      const what = [p.reason ? REASON_VI[p.reason] : '', p.comment ?? ''].filter(Boolean).join(' — ');
      return { message: `${icon} Góp ý thêm (tiện ích ${where}): ${what}`.slice(0, 3500), page };
    }
    case 'comment':
      return { message: `Nhận xét kèm đánh giá ${p.stars}★ (tiện ích ${where}): ${p.comment ?? ''}`.slice(0, 3500), rating: p.stars, page };
    default:
      return { message: `Đánh giá tiện ích ${where}: ${p.stars}★`, rating: p.stars, page };
  }
}
