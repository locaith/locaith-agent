/**
 * (0.7.33) Thế hệ model Locaith đang dùng và lời thông báo «model mới» — dùng chung cho lõi (VS Code, Chrome, CLI) và webview,
 * không kéo theo mã mạng.
 *
 * Thế hệ hiện tại: Locaith-v5.1-flash, Locaith-v5.1-SI (16/12/2026). Hai id v5 vẫn được cổng phục vụ cho bản cũ của ứng dụng;
 * ở bản này chúng bị ẩn khỏi danh sách chọn và lựa chọn đã lưu tự chuyển sang v5.1 cùng bậc (cổng báo `superseded_by`,
 * danh sách dựng sẵn ghi `supersededBy` — xem core/providers/catalog.ts). Thế hệ sau chỉ cần cổng báo `superseded_by` là bản này
 * cũng tự chuyển; hằng số dưới đây chỉ là bản dựng sẵn và lời thông báo.
 */

export const LOCAITH_MODEL_FLASH = 'locaith-v5.1-flash';
export const LOCAITH_MODEL_SI = 'locaith-v5.1-si';

/** Thế hệ trước → bản thay thế cùng bậc. */
export const LOCAITH_LEGACY_MODELS: Readonly<Record<string, string>> = {
  'locaith-v5-flash': LOCAITH_MODEL_FLASH,
  'locaith-v5-si': LOCAITH_MODEL_SI,
};

/** Ngày ra mắt v5.1: 00:00 16/12/2026 giờ Việt Nam (Unix ms). */
export const LOCAITH_V51_RELEASED_AT = Date.UTC(2026, 11, 15, 17);

/** Nhãn «Mới» gắn cho model Locaith ra mắt chưa quá ngần này ngày. */
export const NEW_MODEL_DAYS = 45;

/** Lời thông báo model mới (màn chào, màn khởi động CLI) hiện tới hết ngày 31/01/2027 giờ Việt Nam. */
export const LOCAITH_NEWS_UNTIL = Date.UTC(2027, 0, 31, 17);

const DAY_MS = 86_400_000;

/** Model của họ Locaith ra mắt chưa lâu → gắn nhãn «Mới». Không biết ngày ra mắt thì không gắn. */
export function isNewLocaithModel(m: { id: string; createdAt?: number }, now: number = Date.now()): boolean {
  if (!/^locaith-/i.test(m.id)) return false;
  const at = m.createdAt;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return false;
  // Đồng hồ máy người dùng lệch vài giờ vẫn coi là mới; ngày ra mắt ở tương lai xa (dữ liệu hỏng) thì không.
  return at - now < DAY_MS && now - at < NEW_MODEL_DAYS * DAY_MS;
}

/** Còn trong thời gian thông báo model mới không. */
export function locaithNewsActive(now: number = Date.now()): boolean {
  return now < LOCAITH_NEWS_UNTIL;
}

/** Bản thay thế của một id Locaith thế hệ trước theo bảng dựng sẵn (không cần danh sách của cổng); id khác trả nguyên. */
export function upgradeLocaithModel(id: string): string {
  return LOCAITH_LEGACY_MODELS[id] ?? id;
}
