/**
 * Zalo cá nhân qua Zalo Web (từ 0.7.28). Tiện ích đưa Zalo Web mà CHÍNH người dùng đăng nhập (quét mã QR trên trang của Zalo) vào hộp thư Zalo
 * trong ERP của công ty họ (Locaith Solo, vanhanh.locaith.com), và điền câu trả lời họ đã duyệt vào ô nhắn của Zalo Web. Họ bấm Enter mới đi.
 *
 * Ba chặng:
 *  • trang ERP → dịch vụ nền: `externally_connectable` (chỉ ERP_ORIGINS), tin `locaith.ping` / `locaith.zalo.link` / `locaith.zalo.fill`;
 *  • dịch vụ nền → ERP: fetch tới `<api>/zalo/personal/…` bằng token ERP cấp (ERP trả CORS cho origin của tiện ích; không thêm quyền máy chủ);
 *  • trang Zalo Web (zalo-content.js, chỉ đăng ký sau khi người dùng cho phép chat.zalo.me) ↔ dịch vụ nền: tin `lc-zalo-*`.
 *
 * (0.7.30) Như đồng bộ từ Zalo sang: danh sách cuộc trò chuyện Zalo Web đang hiện (cả nhóm: tên, ảnh, dòng xem trước, nhãn giờ, số chưa đọc,
 * thứ tự), tin mới của cả nhóm (kèm tên người viết), và các tin chữ của cuộc người dùng mở (`history`). «Trả lời tự động»: CHỈ khi người dùng bật
 * trong ERP (mặc định tắt), câu ERP đánh dấu `auto` được tự gửi, qua các chốt của `autoGate` (không bao giờ vào nhóm, giãn AUTO.gapMs, tối đa
 * AUTO.perHour tin một giờ, chỉ lúc Zalo Web không có ai dùng) và các chốt trong content.ts (chờ AUTO.holdMs rồi hỏi lại ERP, không với tài khoản
 * chính thức / chính mình, chỉ trả lời người vừa nhắn, mỗi câu một lần Enter).
 *
 * Không bao giờ: tự gửi khi chưa bật «Trả lời tự động», gửi hàng loạt, nhắn người chưa nhắn cho mình, gửi vào nhóm, kết bạn, tìm số điện thoại,
 * đăng nhập hộ, tự mở cuộc trò chuyện chỉ để đọc (mở là báo «Đã xem» cho người kia).
 */

/** Trang ERP được gửi tin cho tiện ích (khớp `externally_connectable` trong esbuild.browser.mjs). */
export const ERP_ORIGINS: readonly string[] = ['https://vanhanh.locaith.com'];
export const ZALO_ORIGIN = 'https://chat.zalo.me';
export const ZALO_MATCH = 'https://chat.zalo.me/*';
export const ZALO_SCRIPT_ID = 'lc-zalo';
export const ZALO_SCRIPT_FILE = 'zalo-content.js';
export const ZALO_CONNECT_PAGE = 'zalo-connect.html';

/** chrome.storage.local: liên kết với ERP (token là bí mật; nằm trong storage của tiện ích, không mã hoá — trang kết nối nói thật điều này). */
export const ZALO_KEY = 'lc.zalo';
/** chrome.storage.local: dòng xem trước cuối cùng đã đọc của từng cuộc trò chuyện (mở lại Zalo Web không gửi lặp). */
export const ZALO_SEEN = 'lc.zalo.seen';
/** chrome.storage.local: Zalo Web đọc được tới đâu (trang ERP hiện cho người dùng). */
export const ZALO_HEALTH = 'lc.zalo.health';
/** chrome.storage.local: sổ «Trả lời tự động» (lúc đã tự gửi, câu nào đã xử lý) — nạp lại trang hay cập nhật tiện ích không làm mất giới hạn. */
export const ZALO_AUTO = 'lc.zalo.auto';
/** Bản đồng ý ở trang xin phép. 2 (0.7.30): đọc cả danh sách nhóm, tin của cuộc đang mở, và «Trả lời tự động» — người đồng ý bản 1 phải đồng ý lại. */
export const ZALO_CONSENT_V = 2;

export interface ZaloLink {
  token: string;
  /** https://vanhanh.locaith.com/api/v1 */
  api: string;
  /** trang ERP đã nối */
  origin: string;
  company: string;
  at: number;
  account?: { id: number; name: string } | null;
  /** lỗi gần nhất ERP trả cho tiện ích (vd Zalo này đã nối với người khác trong công ty) */
  error?: string | null;
}

export interface ZaloHealth {
  at: number;
  /** login: chưa đăng nhập Zalo Web; reading: đang đọc; changed: đã đăng nhập mà không đọc được danh sách (Zalo đổi giao diện) */
  state: 'login' | 'reading' | 'changed';
  list: boolean;
  input: boolean;
  /** cách nhận ra tài khoản Zalo của chính người dùng: mã tài khoản, hay tên (dự phòng) */
  me: 'uid' | 'name' | null;
  /** (0.7.31) danh sách cuộc trò chuyện về ERP tới đâu — trang ERP hiện «Chưa đồng bộ danh sách vì …» */
  sync?: ZaloSync | null;
  /** (0.7.32) mẫu CẤU TRÚC (thẻ, tên lớp, data-component — không chữ, không đường dẫn) của chỗ tiện ích chưa đọc được, để sửa bộ chọn */
  dom?: ZaloDomSample | null;
}

/** (0.7.32) Mẫu cấu trúc: `bubbles` — tin không đọc ra chữ hay ảnh; `reaction` — vùng thả cảm xúc (hay một dòng tin khi không thấy vùng đó);
 *  `row` — một dòng của danh sách cuộc trò chuyện. Mỗi mẫu là chuỗi kiểu `div.chat-message[dc=photo]{img.zimg,…}`. */
export interface ZaloDomSample {
  bubbles?: string[];
  reaction?: string;
  row?: string;
}

/** (0.7.31) Trạng thái gửi danh sách cuộc trò chuyện. Chỉ số đếm, không có nội dung. */
export interface ZaloSync {
  /** ok: lần gửi gần nhất thành công; waiting: đang chờ (lý do ở `reason`); error: ERP trả lỗi */
  state: 'ok' | 'waiting' | 'error';
  /** search: ô tìm của Zalo Web có chữ; scroll: danh sách đang cuộn xuống; empty: không đọc được dòng nào; missing: ERP chưa có đường;
   *  http: ERP trả lỗi (mã ở `status`); account: ERP không nhận tài khoản này */
  reason?: 'search' | 'scroll' | 'empty' | 'missing' | 'http' | 'account';
  /** số dòng đọc được / đã gửi; vị trí cuộn (px) của khung danh sách; mã HTTP */
  rows?: number;
  top?: number;
  status?: number;
  at?: number;
}
export const SYNC_REASONS: readonly string[] = ['search', 'scroll', 'empty', 'missing', 'http', 'account'];

/** Một tin tiện ích đọc được (khớp `personal_inbound` của ERP). */
export interface ZaloItem {
  id: string;
  peer_id: string;
  peer_name: string;
  peer_avatar?: string | null;
  text: string;
  mine?: boolean;
  /** (0.7.30) tin đã có từ trước, đọc khi người dùng mở cuộc trò chuyện: ERP giữ lại, không tính chưa đọc, không tự trả lời */
  history?: boolean;
  /** giờ của tin (ISO 8601) nếu đọc được */
  at?: string;
  /** (0.7.30) tin trong nhóm (`peer_id` là mã nhóm `g…`); `sender`: tên người viết (tin của mình thì không có) */
  group?: boolean;
  sender?: string;
  /** (0.7.30) cuộc với tài khoản chính thức / hệ thống (OA có dấu xác thực, «Zalo Official Account», «Game Center»…): ERP không soạn, không tự trả lời */
  official?: boolean;
  /** (0.7.30) cuộc với chính mình («Cloud của tôi» / «My Documents») */
  self?: boolean;
  /** (0.7.32) ảnh / sticker của tin (đường dẫn https trên máy chủ Zalo); tin chỉ có ảnh thì `text` rỗng */
  attachments?: ZaloAttachment[];
  /** (0.7.32) lượt thả cảm xúc ĐỦ danh sách hiện tại ([] = không còn); không có trường này = không đọc được */
  reactions?: ZaloReaction[];
}

/** (0.7.32) Ảnh, sticker… của một tin. Chỉ đường dẫn https trên máy chủ Zalo; `blob:` / `data:` (ảnh vừa gửi, chưa lên máy chủ) thì chưa gửi. */
export interface ZaloAttachment {
  kind: 'image' | 'sticker' | 'file' | 'video';
  url: string;
  w?: number;
  h?: number;
  name?: string;
}
/** (0.7.32) Một loại cảm xúc thả vào tin: emoji thật hay mã của Zalo («/-heart»); `mine`: chính chủ có thả. */
export interface ZaloReaction {
  emoji: string;
  count: number;
  mine: boolean;
}
export const MAX_ATTACH = 12;
/** Máy chủ của Zalo (ảnh, sticker, tệp). */
export const zaloUrl = (u: unknown): string | null => {
  if (typeof u !== 'string' || u.length > 1000) return null;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)(zdn\.vn|zadn\.vn|zalo\.me|zaloapp\.com|zalo\.vn)$/i.test(x.hostname) ? x.href : null;
  } catch {
    return null;
  }
};
/** Mã cảm xúc của Zalo («/-heart», «/-strong», «:>», «:o», «:-((», «:-h») hay emoji thật. */
export const reactionCode = (s: unknown): string | null => {
  if (typeof s !== 'string') return null;
  const v = s.trim();
  if (!v || v.length > 16) return null;
  if (/^\/-[a-z]{1,12}$/i.test(v) || /^[:;][^\s]{1,4}$/.test(v)) return v;
  return /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u{1f3fb}-\u{1f3ff}])+$/u.test(v) ? v : null;
};

/** (0.7.30) Một dòng của danh sách cuộc trò chuyện Zalo Web đang hiện (khớp `POST /zalo/personal/{id}/conversations` của ERP). */
export interface ZaloConv {
  peer_id: string;
  name: string;
  /** ảnh đại diện https (nhóm ảnh ghép: ảnh đầu), không có thì null */
  avatar: string | null;
  /** dòng xem trước, đã bỏ «Bạn:» */
  preview: string;
  /** dòng xem trước là tin của chính mình */
  mine: boolean;
  /** số tin chưa đọc (có dấu chưa đọc mà không có số: 1) */
  unread: number;
  /** nhãn giờ như Zalo hiện: «5 phút», «Hôm qua», «14/12» */
  time: string | null;
  group: boolean;
  /** tài khoản chính thức / hệ thống; cuộc với chính mình */
  official: boolean;
  self: boolean;
  /** vị trí trong danh sách, 0 là trên cùng */
  order: number;
}

/** (0.7.30) Câu trả lời ERP đã duyệt mà Zalo Web chưa thấy gửi (`GET /zalo/personal/{id}/waiting`). `auto`: ERP tự gửi vì người dùng bật «Trả lời tự động». */
export interface ZaloWaiting {
  id: number;
  peer_id: string;
  peer_name: string;
  text: string;
  auto: boolean;
  group: boolean;
  /** (0.7.31) người dùng bấm «Gửi» trong ERP: tiện ích gửi ngay qua Zalo Web (người dùng đã chọn chữ và người nhận) */
  send: boolean;
  /** lúc câu vào hàng chờ (ISO), nếu ERP cho: câu «Gửi» quá cũ thì không gửi nữa */
  at?: string;
}

export const TOKEN_RE = /^erpv1\.[A-Za-z0-9_-]{8,1500}\.[A-Za-z0-9_-]{16,200}$/;
export const MAX_TEXT = 4000;
/** số dòng danh sách gửi mỗi lần, và số tin chữ đưa làm lịch sử khi mở một cuộc */
export const MAX_CONVS = 100;
export const MAX_HISTORY = 50;

/** Mã cuộc trò chuyện của Zalo Web: người là mã toàn số, nhóm là một chữ cái rồi số (`g…`). Mã khác (hộp người lạ, lời mời kết bạn…) bỏ qua. */
export const isPersonId = (peer: string): boolean => /^\d{4,24}$/.test(peer);
export const isGroupId = (peer: string): boolean => /^[a-z]\d{4,24}$/i.test(peer);

/**
 * (0.7.30) «Trả lời tự động». holdMs: câu `auto` phải chờ chừng này (người dùng xem / huỷ trong ERP) rồi tiện ích hỏi lại ERP ngay trước khi gửi;
 * gapMs: hai lần tự gửi cách nhau ít nhất; perHour: tối đa mỗi giờ; idleMs: Zalo Web không phím / chuột chừng này (hoặc tab đang ẩn) mới gửi;
 * pollMs: hỏi ERP có câu nào chờ; fillMs: người dùng vừa nhờ «Điền» từ ERP thì chưa tự gửi gì trong chừng này (đừng đổi cuộc họ đang đọc).
 */
export const AUTO = { holdMs: 30_000, gapMs: 30_000, perHour: 20, idleMs: 60_000, pollMs: 20_000, fillMs: 180_000 } as const;
export type AutoLimits = { readonly [K in keyof typeof AUTO]: number };

/**
 * (0.7.31) Câu người dùng bấm «Gửi» trong ERP (`send`): gửi ngay, trong tab Zalo Web ở nền (không đưa tab lên). gapMs: hai câu cách nhau ít nhất;
 * perHour: chặn vòng lặp lỗi (người thật hiếm khi gửi quá chừng này một giờ); quietMs: tab đang hiện và người dùng vừa gõ / bấm thì chờ họ ngừng
 * chừng này; retryMs: dừng giữa chừng (ô nhắn có chữ soạn dở, không mở được cuộc…) thì thử lại sau chừng này; staleMs: câu vào hàng chờ quá lâu
 * (ERP cho `at`) thì không gửi nữa — người dùng bấm lại.
 */
export const SEND = { gapMs: 3000, perHour: 120, quietMs: 4000, retryMs: 20_000, staleMs: 30 * 60_000 } as const;
export type SendLimits = { readonly [K in keyof typeof SEND]: number };

/** Sổ «Trả lời tự động» (chrome.storage.local `lc.zalo.auto`). */
export interface AutoLedger {
  /** lúc đã bấm Enter cho một câu tự gửi (giữ một giờ) */
  sent: number[];
  /** mã câu của ERP → kết quả cuối (`auto:sent`, `auto:stuck`, `auto:answered`…): câu đã có kết quả không bao giờ xử lý lại (giữ hai ngày) */
  done: Record<string, { at: number; r: string }>;
  /** mã câu → số lần thử dừng TRƯỚC khi bấm Enter (không mở được cuộc, ô nhắn đang có chữ…): ba lần thì thôi */
  tries: Record<string, { at: number; n: number }>;
  /** (0.7.31) lúc đã bấm Enter cho một câu người dùng bấm «Gửi» trong ERP (giữ một giờ) */
  sends: number[];
}

const HOUR = 3_600_000;
export const emptyLedger = (): AutoLedger => ({ sent: [], done: {}, tries: {}, sends: [] });

/** Sổ đọc từ bộ nhớ (có thể hỏng / của bản cũ) thành sổ dùng được, bỏ những gì quá hạn. */
export function tidyLedger(raw: unknown, now: number): AutoLedger {
  const l = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoLedger>;
  const hour = (v: unknown): number[] => (Array.isArray(v) ? v : []).filter((t): t is number => typeof t === 'number' && now - t < HOUR && t <= now + 60_000).slice(-200);
  const sent = hour(l.sent);
  const keep = <T extends { at: number }>(o: unknown, ms: number): Record<string, T> =>
    Object.fromEntries(
      Object.entries(o && typeof o === 'object' ? (o as Record<string, T>) : {})
        .filter(([, v]) => v && typeof v.at === 'number' && now - v.at < ms)
        .slice(-500),
    );
  return { sent, done: keep(l.done, 2 * 24 * HOUR), tries: keep(l.tries, 24 * HOUR), sends: hour(l.sends) };
}

/**
 * Câu `auto` này có được tự gửi BÂY GIỜ không: `ok`, hay lý do chưa / không. Không bao giờ vào nhóm hay mã lạ; tối đa perHour lần bấm Enter
 * trong một giờ; cách lần trước ít nhất gapMs; Zalo Web không có ai dùng.
 */
export function autoGate(
  l: AutoLedger,
  now: number,
  item: { peer_id: string; group?: boolean },
  idle: boolean,
  lim: AutoLimits = AUTO,
): 'ok' | 'auto:group' | 'auto:hour' | 'auto:gap' | 'auto:idle' {
  if (item.group || !isPersonId(item.peer_id)) return 'auto:group';
  const recent = l.sent.filter((t) => now - t < HOUR);
  if (recent.length >= lim.perHour) return 'auto:hour';
  if (recent.length && now - Math.max(...recent) < lim.gapMs) return 'auto:gap';
  if (!idle) return 'auto:idle';
  return 'ok';
}

/** Tài khoản hệ thống của Zalo (không phải người): nhận ra theo tên khi Zalo Web không có dấu xác thực. */
const SYSTEM_NAMES = /^(?:zalo(?: official account| oa notification| notification| pay| video| sticker| shop| connect| ads| cloud)?|game center|zalopay|zing mp3|báo mới|media box|thông báo zalo|tin tức zalo)$/i;
export const isSystemName = (name: string): boolean => SYSTEM_NAMES.test(name.trim());
/** Cuộc với chính mình trên Zalo Web. */
const SELF_NAMES = /^(?:cloud của tôi|my cloud|my documents|truyền file|file transfer)$/i;
export const isSelfName = (name: string): boolean => SELF_NAMES.test(name.trim());

/**
 * Nhãn ngày / giờ của Zalo Web («10:25 Hôm nay», «Hôm qua», «14/12», «14/12/2026», «Thứ Hai», «10:25») → ngày (nửa đêm, giờ máy) và giờ:phút nếu có.
 * Không nhận ra thì null. Ngày không ghi năm mà rơi vào tương lai thì là năm trước.
 */
export function readDayLabel(label: string, now: Date): { day: Date; clock: { h: number; m: number } | null } | null {
  const s = label.toLowerCase();
  const t = /(?:^|\D)(\d{1,2}):(\d{2})(?!\d)/.exec(s);
  const clock = t && +t[1] < 24 && +t[2] < 60 ? { h: +t[1], m: +t[2] } : null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const shift = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  let day: Date | null = null;
  const d = /(?:^|\D)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)/.exec(s);
  if (/hôm nay|today/.test(s)) day = today;
  else if (/hôm qua|yesterday/.test(s)) day = shift(1);
  else if (d && +d[1] >= 1 && +d[1] <= 31 && +d[2] >= 1 && +d[2] <= 12) {
    day = new Date(d[3] ? +d[3] : today.getFullYear(), +d[2] - 1, +d[1]);
    if (!d[3] && day > today) day = new Date(today.getFullYear() - 1, +d[2] - 1, +d[1]);
    if (day.getDate() !== +d[1]) day = null; // ngày không có thật (31/02)
  } else {
    // thứ trong tuần (0 = Chủ nhật): «Thứ Hai», «Thứ 2», «Monday», «Chủ nhật» / «CN»
    const names = ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'];
    const en = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const num = /thứ\s*([2-7])(?!\d)/.exec(s);
    let w = names.findIndex((n) => s.includes(n));
    if (w < 0) w = en.findIndex((n) => s.includes(n));
    if (w < 0 && num) w = +num[1] - 1;
    if (w < 0 && /(?:^|\s)cn(?:$|\s|,)/.test(s)) w = 0;
    if (w >= 0) day = shift(((today.getDay() - w + 7) % 7) || 7);
    else if (clock && /^\s*\d{1,2}:\d{2}\s*$/.test(s)) day = today; // chỉ có giờ: hôm nay
  }
  return day ? { day, clock } : null;
}

/**
 * (0.7.31) Câu «Gửi» (người dùng tự bấm trong ERP) có được gửi BÂY GIỜ không: tối đa perHour lần một giờ (chặn vòng lặp lỗi), cách lần trước
 * ít nhất gapMs, và — khi tab Zalo Web đang hiện — người dùng đã ngừng gõ / bấm quietMs. Nhóm, tài khoản chính thức, chính mình: gửi được.
 */
export function sendGate(l: AutoLedger, now: number, quiet: boolean, lim: SendLimits = SEND): 'ok' | 'send:hour' | 'send:gap' | 'send:busy' {
  const recent = l.sends.filter((t) => now - t < HOUR);
  if (recent.length >= lim.perHour) return 'send:hour';
  if (recent.length && now - Math.max(...recent) < lim.gapMs) return 'send:gap';
  if (!quiet) return 'send:busy';
  return 'ok';
}

/** Số tin chưa đọc từ chữ trên huy hiệu của Zalo Web («3», «5+», «99+»); có dấu chưa đọc mà không có số thì 1. */
export function unreadCount(badge: string | null | undefined, marked: boolean): number {
  const n = /(\d{1,3})/.exec(badge ?? '')?.[1];
  if (n) return Math.max(1, Math.min(999, parseInt(n, 10)));
  return badge != null || marked ? 1 : 0;
}

/** Trang nào được gửi tin Zalo cho tiện ích. Bản --test thêm http://127.0.0.1 | localhost (ERP giả của e2e). */
export function erpOriginOk(origin: string | undefined, testBuild: boolean): boolean {
  if (!origin) return false;
  if (ERP_ORIGINS.includes(origin)) return true;
  return testBuild && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(origin);
}

/** Địa chỉ API phải thuộc CHÍNH trang ERP vừa gửi tin (một trang không trỏ được token sang máy chủ khác). */
export function apiFor(api: unknown, origin: string): string | null {
  if (typeof api !== 'string' || api.length > 300) return null;
  let u: URL;
  try {
    u = new URL(api);
  } catch {
    return null;
  }
  if (u.origin !== origin || !u.pathname.startsWith('/api/') || u.search || u.hash) return null;
  return u.origin + u.pathname.replace(/\/+$/, '');
}

/** Mã liên kết và mã công ty ghi trong token (phần giữa, base64url JSON — không cần khoá để đọc). Trang ERP so với danh sách liên kết
    còn hiệu lực của người dùng để biết tiện ích có đang giữ đúng liên kết của công ty này không (token không bao giờ đưa cho trang). */
export function tokenIds(token: string): { id: number; wid: number | null } | null {
  try {
    const part = token.split('.')[1] ?? '';
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4))) as { lid?: unknown; wid?: unknown };
    if (typeof json.lid !== 'number') return null;
    return { id: json.lid, wid: typeof json.wid === 'number' ? json.wid : null };
  } catch {
    return null;
  }
}

/** Chữ trong tin: khoảng trắng gộp lại, cắt theo giới hạn ERP. */
export const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
