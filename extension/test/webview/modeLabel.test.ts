import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * (0.7.22) Nút chế độ quyền trong ô nhập: trước chỉ có biểu tượng (khiên / bút / danh sách / cảnh báo) — anh dặn «ghi nó rõ ra chứ nhìn hình người ta không biết
 * là cái gì, làm vẫn gọn gàng trong ô prompt». Giờ: biểu tượng + NHÃN NGẮN, kể cả khi thanh hẹp; tên đầy đủ + mô tả vẫn ở tooltip và menu.
 * Kiểm bằng phân tích mã như các test giao diện khác (không dựng DOM).
 */
const W = path.resolve(__dirname, '../../webview/src');
const pickers = fs.readFileSync(path.join(W, 'components/composer/Pickers.tsx'), 'utf8');
const extras = fs.readFileSync(path.join(W, 'styles/extras.css'), 'utf8');
const i18n = fs.readFileSync(path.join(W, 'i18n.ts'), 'utf8');
const split = i18n.indexOf('export type I18nKey');
const TABLES = { vi: i18n.slice(0, split), en: i18n.slice(split) };
const str = (lang: 'vi' | 'en', key: string): string => {
  const m = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*'([^']*)'`).exec(TABLES[lang]);
  if (!m) throw new Error(`thiếu chuỗi ${lang}:${key}`);
  return m[1]!;
};
const MODES = ['default', 'acceptEdits', 'plan', 'bypass'] as const;

describe('nút chế độ quyền có nhãn chữ', () => {
  const modePicker = pickers.slice(pickers.indexOf('export function ModePicker'), pickers.indexOf('// ── Mức suy luận'));

  it('nút hiện nhãn ngắn theo chế độ đang chọn (không còn nhãn ẩn chỉ để trong tooltip)', () => {
    expect(modePicker).toMatch(/<span class="picker-text picker-mode-label">\{t\(shortOf\(view\.mode\)\)\}<\/span>/);
    expect(modePicker).not.toMatch(/picker-text-quiet/);
    expect(modePicker).toMatch(/const shortOf = \(m: PermissionMode\) => `mode\.short\.\$\{m\}\$\{platform === 'browser' \? '\.browser' : ''\}` as I18nKey;/);
    // tên đầy đủ vẫn ở tooltip / aria-label
    expect(modePicker).toMatch(/title=\{`\$\{t\('mode\.title'\)\}: \$\{t\(mk\(view\.mode\)\)\}/);
  });

  it('đủ nhãn ngắn cho mọi chế độ, cả VS Code lẫn trình duyệt, cả hai ngôn ngữ — và đều NGẮN (≤ 12 ký tự)', () => {
    for (const lang of ['vi', 'en'] as const)
      for (const m of MODES)
        for (const sfx of ['', '.browser']) {
          const s = str(lang, `mode.short.${m}${sfx}`);
          expect(s.length).toBeGreaterThan(1);
          expect(s.length).toBeLessThanOrEqual(12);
        }
    expect(str('vi', 'mode.short.bypass')).toBe('Toàn quyền');
    expect(str('vi', 'mode.short.default')).toBe('Hỏi trước');
  });

  it('thanh hẹp vẫn giữ nhãn ngắn (các bộ chọn khác mới chỉ còn biểu tượng)', () => {
    const q = extras.indexOf('@container app (max-width: 470px)');
    expect(q).toBeGreaterThan(0);
    const block = extras.slice(q, extras.indexOf('/* ── Chip agent', q));
    expect(block).toMatch(/\.picker \.picker-btn \.picker-mode-label \{\s*display: inline-block;/);
    // chữ gọn: nhỏ hơn chút và không giãn quá dài
    expect(extras).toMatch(/\.picker \.picker-btn \.picker-mode-label \{\s*font-size: 0\.92em;\s*max-width: 8\.5em;/);
  });
});
