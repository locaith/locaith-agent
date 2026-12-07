/**
 * (0.7.25) Chữ cho dải MỨC DÙNG của model KHÔNG phải Locaith: token + chi phí ƯỚC TÍNH của đúng model đang chọn trong cuộc.
 * Dùng chung cho host (`/usage`), webview (dải trong ô nhập) — thuần tuý, không import `vscode`.
 *
 * Vì sao là tệp RIÊNG, không nằm trong `usageFormat.ts`: `usageFormat.ts` là chữ cho HẠN MỨC TÀI KHOẢN Locaith và có luật cứng
 * «chỉ phần trăm, không bao giờ số tiền» (test/webview/chatStrips.test.ts quét cả tệp). Model Claude / GPT / Gemini tính theo khoá API của
 * người dùng nên không có hạn mức 5 giờ / tuần — thứ đáng xem là token và chi phí ước tính, nên cần định dạng tiền ở đây.
 */

import type { UsageLang } from './usageFormat';

/** Rút gọn số token: 842 · 18,4k · 1,2M (vi dùng dấu phẩy thập phân, en dùng dấu chấm). Làm tròn một chữ số thập phân, bỏ «,0». */
export function compactTokens(n: number, lang: UsageLang): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  const dec = (x: number): string => {
    const s = (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, '');
    return lang === 'vi' ? s.replace('.', ',') : s;
  };
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${dec(v / 1000)}k`;
  return `${dec(v / 1_000_000)}M`;
}

/** Một model đã dùng trong cuộc, đủ để vẽ dải mà không phụ thuộc kiểu view của giao diện nào. */
export interface ModelUsageShape {
  /** Tên hiển thị của model (ví dụ «Claude Opus 5.5»); thiếu thì dùng id. */
  label?: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** ƯỚC TÍNH (USD) theo giá niêm yết; thiếu = không có giá → không hiện tiền. */
  costUsd?: number;
}

/** Tiền USD ngắn cho dải: `$0,09` · `$1,24` · `<$0,01` (vi dấu phẩy, en dấu chấm). */
export function usdShort(v: number, lang: UsageLang): string {
  if (!Number.isFinite(v) || v < 0) return '';
  if (v > 0 && v < 0.01) return '<$0' + (lang === 'vi' ? ',01' : '.01');
  const s = v.toFixed(2);
  return `$${lang === 'vi' ? s.replace('.', ',') : s}`;
}

/**
 * Dải mức dùng của model đang chọn, MỘT dòng: `Claude Opus 5.5 · 18,4k vào · 2,1k ra · ≈$0,09`.
 * Quy tắc không bịa số: chưa dùng lần nào thì ghi «chưa dùng trong cuộc này»; chi phí chỉ hiện khi có giá thật, luôn kèm «≈» (là ước tính).
 */
export function modelUsageInlineText(
  u: ModelUsageShape,
  tr: (key: 'usage.model.in' | 'usage.model.out' | 'usage.model.unused', vars?: Record<string, string | number>) => string,
  lang: UsageLang,
): string {
  const name = (u.label ?? '').trim() || u.model;
  if (u.inputTokens <= 0 && u.outputTokens <= 0) return `${name} · ${tr('usage.model.unused')}`;
  const parts = [name, tr('usage.model.in', { n: compactTokens(u.inputTokens, lang) }), tr('usage.model.out', { n: compactTokens(u.outputTokens, lang) })];
  if (u.costUsd !== undefined) {
    const c = usdShort(u.costUsd, lang);
    if (c) parts.push(`≈${c}`);
  }
  return parts.join(' · ');
}
