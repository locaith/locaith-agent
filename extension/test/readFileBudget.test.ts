import { describe, expect, it } from 'vitest';
import { MAX_TOOL_RESULT_CHARS, truncateForModel } from '../src/core/engine/dispatcher';
import { textTurn, toolTurn } from './helpers/fakeProvider';
import { makeHarness } from './helpers/harness';

/**
 * (0.4.13) read_file cắt theo ngân sách ký tự ở ranh giới dòng: trước đây 2.000 dòng dài vượt trần 40k của bộ điều phối và bị lược mất KHÚC GIỮA, còn gợi ý
 * «Còn N dòng… offset=» chỉ nói về phần cuối — model tưởng đã đọc đủ tệp. Đầu ra lệnh quá dài thì giữ ĐUÔI nhiều hơn (lỗi, tổng kết test nằm ở cuối).
 */
describe('read_file: không bao giờ mất khúc giữa', () => {
  it('tệp 2.000 dòng × 60 ký tự: trả phần đầu tới ngân sách, chỉ đúng offset đọc tiếp, không có dấu «lược bỏ ở giữa»', async () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `dòng ${String(i + 1).padStart(4, '0')} ` + 'x'.repeat(50));
    const h = makeHarness([() => toolTurn([{ name: 'read_file', input: { path: 'big.ts' } }]), () => textTurn('xong')], { files: { 'big.ts': lines.join('\n') } });
    await h.run('đọc big.ts');
    const res = h.provider.requests[1].messages.flatMap((m) => m.content).find((b) => b.type === 'tool_result');
    const content = res && res.type === 'tool_result' ? res.content : '';
    expect(content.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
    expect(content).not.toContain('ở giữa');
    const shown = Number(/hiển thị 1–(\d+)/.exec(content)?.[1]);
    expect(shown).toBeGreaterThan(300);
    expect(shown).toBeLessThan(2000);
    expect(content).toContain(`offset=${shown + 1}`);
    // dòng cuối được hiện là trọn vẹn (cắt ở ranh giới dòng)
    expect(content).toContain(`dòng ${String(shown).padStart(4, '0')} `);
  });
});

describe('truncateForModel', () => {
  const text = 'ĐẦU\n' + 'a'.repeat(100_000) + '\nCUỐI: 3 failed, 120 passed';
  it('mặc định giữ đầu nhiều hơn; đầu ra lệnh (bias tail) giữ đuôi nhiều hơn, vẫn có đầu', () => {
    const head = truncateForModel(text, 10_000);
    const tail = truncateForModel(text, 10_000, 'tail');
    expect(head.startsWith('ĐẦU')).toBe(true);
    expect(tail.startsWith('ĐẦU')).toBe(true);
    expect(tail.endsWith('CUỐI: 3 failed, 120 passed')).toBe(true);
    const tailPart = (s: string) => s.slice(s.lastIndexOf('…]') + 2).length;
    expect(tailPart(tail)).toBeGreaterThan(tailPart(head) * 2);
  });
});
