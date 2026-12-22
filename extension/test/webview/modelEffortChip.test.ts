import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * (0.7.43) Model và mức suy luận gộp thành MỘT chip như Claude Code («Opus 5.6 Max»): thanh dưới ô nhập bớt một nút,
 * mức suy luận chọn ở chân bảng chọn model (nút từng mức, hoặc ←/→ khi ô tìm trống).
 */
const root = path.join(__dirname, '../../webview/src');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('chip model · mức suy luận', () => {
  it('thanh dưới ô nhập không còn bộ chọn mức suy luận riêng', () => {
    const composer = read('components/composer/Composer.tsx');
    expect(composer).not.toContain('<ThinkingPicker');
    expect(composer).toContain('<ModelPicker');
    expect(read('components/composer/Pickers.tsx')).not.toMatch(/export function ThinkingPicker/);
  });

  it('chip model hiện mức suy luận; chân bảng có đủ các mức và gửi set_thinking; ←/→ chỉ khi ô tìm trống', () => {
    const p = read('components/composer/Pickers.tsx');
    expect(p).toContain("class={cx('picker-effort'");
    expect(p).toContain('class="effort-seg" role="radiogroup"');
    expect(p).toContain('PICKER_THINKING_LEVELS.map((l) => (');
    expect(p).toContain("post({ type: 'set_thinking', level: l })");
    expect(p).toMatch(/\(e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'\) && !filter/);
  });

  it('chuỗi mới có ở cả hai ngôn ngữ', () => {
    const i18n = read('i18n.ts');
    for (const key of ['model.chipTitle', 'model.effortHint', 'agent.chip.one']) expect(i18n.split(`'${key}':`).length - 1, key).toBe(2);
  });
});
