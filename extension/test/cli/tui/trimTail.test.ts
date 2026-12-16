import { describe, expect, it } from 'vitest';
import { Conversation } from '../../../src/cli/tui/conversation';
import { MarkdownStream } from '../../../src/cli/tui/markdown';
import { detectCaps, makeTheme } from '../../../src/cli/tui/theme';
import { stripAnsi } from '../../../src/cli/tui/width';
import type { UiEvent } from '../../../src/shared/protocol';

/**
 * (0.4.13) Engine lùi câu bị cắt (`trimTail`, khi chạm trần đầu ra rồi viết tiếp, hoặc khi bỏ phần dở sau lúc model treo) trong CÙNG sự kiện với chữ mới.
 * Trước đây giao diện chỉ kẹp độ dài: phần bị lùi vẫn trên màn hình và phần mới bị dán dính — «…giữa chừngCâu hai đầy đủ…» — dù bản lưu đúng.
 */
const theme = makeTheme(detectCaps({ env: { NO_COLOR: '1', LANG: 'en_US.UTF-8' } as NodeJS.ProcessEnv }));

function make() {
  const printed: string[] = [];
  const conv = new Conversation({ theme, width: () => 80, cwd: () => '/work', expanded: () => false, lang: () => 'vi', print: (lines) => printed.push(...lines) });
  const feed = (...evs: UiEvent[]) => evs.forEach((e) => conv.ui(e));
  const out = () => printed.map(stripAnsi).join('\n');
  return { feed, out };
}

const ID = 'a1';
const start: UiEvent = { t: 'assistant_start', id: ID, provider: 'locaith', model: 'locaith-v5-si', ts: 1 };
const end: UiEvent = { t: 'assistant_end', id: ID, stopReason: 'end_turn' };

describe('trimTail trên màn hình', () => {
  it('phần bị lùi CHƯA in ra: gỡ khỏi dòng dở, chữ mới nối đúng chỗ', () => {
    const { feed, out } = make();
    feed(start, { t: 'text', id: ID, delta: 'Câu một xong. Câu hai đang viết dở giữa chừng' });
    feed({ t: 'text', id: ID, delta: '\n\n[tiếp phần 2]\n\n', trimTail: ' Câu hai đang viết dở giữa chừng'.length });
    feed({ t: 'text', id: ID, delta: 'Câu hai đầy đủ.' }, end);
    const o = out();
    expect(o).toContain('Câu một xong.');
    expect(o).not.toContain('giữa chừng');
    expect(o).toContain('[tiếp phần 2]');
    expect(o).toContain('Câu hai đầy đủ.');
    expect(o).not.toMatch(/chừngCâu|dở\[tiếp/);
  });

  it('bỏ hết phần dở (model treo, thử lại): chữ cũ biến mất, câu trả lời mới hiện sạch', () => {
    const { feed, out } = make();
    feed(start, { t: 'text', id: ID, delta: 'Bản nháp bị treo' }, { t: 'text', id: ID, delta: '', trimTail: 'Bản nháp bị treo'.length });
    feed({ t: 'text', id: ID, delta: 'Câu trả lời hoàn chỉnh.' }, end);
    const o = out();
    expect(o).not.toContain('Bản nháp');
    expect(o).toContain('Câu trả lời hoàn chỉnh.');
  });
});

describe('MarkdownStream.rewind', () => {
  it('chỉ gỡ được phần chưa in; phần đã in thì báo false', () => {
    const s = new MarkdownStream({ width: 30, theme });
    s.push('ngắn');
    expect(s.rewind(2)).toBe(true);
    expect(s.partial().map(stripAnsi).join('')).toContain('ng');
    expect(s.rewind(99)).toBe(false);
    // dòng dài: các hàng đầu đã được cam kết (in ra) → lùi sâu vào đó thì không được
    const long = new MarkdownStream({ width: 30, theme });
    const printed = long.push('một hai ba bốn năm sáu bảy tám chín mười mười một mười hai mười ba mười bốn');
    expect(printed.length).toBeGreaterThan(0);
    expect(long.rewind(60)).toBe(false);
    expect(long.rewind(3)).toBe(true);
  });
});
