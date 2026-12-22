/**
 * (0.7.44) Chèn chữ «nói để nhập» vào ô nhập — thuần tuý, test được. Chữ nghe được đến từng đoạn; mỗi đoạn chèn tại «mỏ neo» (chỗ con trỏ
 * lúc bắt đầu nói), mỏ neo dời theo sau mỗi đoạn để lời nói nối liền nhau dù người dùng vẫn để con trỏ giữa câu.
 */

/** Dấu không cần khoảng trắng đứng trước (dấu câu, ngoặc đóng, nháy đóng). */
const NO_SPACE_BEFORE = /^[\s.,!?;:…)\]}»”’"'%]/;

/** Đoạn sắp chèn sau `before`: thêm một khoảng trắng nếu dính chữ; bỏ khoảng trắng đầu nếu trước đó đã có khoảng trắng / đầu dòng. */
export function joinVoice(before: string, delta: string): string {
  if (!delta) return '';
  const prev = before.slice(-1);
  if (!prev || /\s/.test(prev)) return delta.replace(/^[ \t]+/, '');
  return NO_SPACE_BEFORE.test(delta) ? delta : ` ${delta}`;
}

/** Chèn `delta` tại `anchor` (kẹp vào trong chuỗi); trả chuỗi mới và mỏ neo mới (ngay sau đoạn vừa chèn). */
export function applyVoiceText(value: string, anchor: number, delta: string): { value: string; anchor: number } {
  const a = Math.max(0, Math.min(Number.isFinite(anchor) ? anchor : value.length, value.length));
  const ins = joinVoice(value.slice(0, a), delta);
  return { value: value.slice(0, a) + ins + value.slice(a), anchor: a + ins.length };
}

/** «0:07», «1:05» — đồng hồ của lần nói. */
export function voiceClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
