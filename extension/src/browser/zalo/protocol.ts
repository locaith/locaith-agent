/**
 * Zalo cá nhân qua Zalo Web (từ 0.7.28). Tiện ích đưa Zalo Web mà CHÍNH người dùng đăng nhập (quét mã QR trên trang của Zalo) vào hộp thư Zalo
 * trong ERP của công ty họ (Locaith Solo, vanhanh.locaith.com), và điền câu trả lời họ đã duyệt vào ô nhắn của Zalo Web. Họ bấm Enter mới đi.
 *
 * Ba chặng:
 *  • trang ERP → dịch vụ nền: `externally_connectable` (chỉ ERP_ORIGINS), tin `locaith.ping` / `locaith.zalo.link` / `locaith.zalo.fill`;
 *  • dịch vụ nền → ERP: fetch tới `<api>/zalo/personal/…` bằng token ERP cấp (ERP trả CORS cho origin của tiện ích; không thêm quyền máy chủ);
 *  • trang Zalo Web (zalo-content.js, chỉ đăng ký sau khi người dùng cho phép chat.zalo.me) ↔ dịch vụ nền: tin `lc-zalo-*`.
 *
 * Không bao giờ: tự bấm Enter hay nút Gửi, gửi hàng loạt, kết bạn, tìm số điện thoại, đăng nhập hộ, đọc nhóm.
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
}

/** Một tin tiện ích đọc được (khớp `personal_inbound` của ERP). */
export interface ZaloItem {
  id: string;
  peer_id: string;
  peer_name: string;
  peer_avatar?: string | null;
  text: string;
  mine?: boolean;
}

export const TOKEN_RE = /^erpv1\.[A-Za-z0-9_-]{8,1500}\.[A-Za-z0-9_-]{16,200}$/;
export const MAX_TEXT = 4000;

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
