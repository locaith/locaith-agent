import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MemorySnapshot } from '../src/core/engine/memory';
import { textTurn, toolTurn } from './helpers/fakeProvider';
import { makeHarness } from './helpers/harness';

/**
 * (0.4.13 / 0.7.33) Ký ức + chỉ dẫn dự án trong system prompt theo ẢNH CHỤP của phiên. Trước đây đọc lại ở MỖI lần gọi model: một lần `remember` (hay phiên khác ghi
 * ký ức) đổi system prompt → cả ngữ cảnh phía sau lỡ bộ nhớ đệm prompt (cổng Locaith/DeepSeek: giá lỡ ~50 lần giá trúng). Số đo của bản kiểm toán: «SYSTEM CHANGED at
 * char 15,208» ngay lần gọi sau `remember`.
 */
describe('ảnh chụp ký ức / chỉ dẫn theo phiên', () => {
  it('ký ức đổi giữa phiên: system prompt KHÔNG đổi (bộ nhớ đệm còn nguyên) cho tới lần nén kế; chỉ dẫn dự án đổi thì áp ở lượt người dùng kế', async () => {
    const mem: { snap: MemorySnapshot } = { snap: { user: { index: '- Thích câu trả lời ngắn', topics: [], where: '~/.locaith/memory' } } };
    const h = makeHarness(
      [
        () => toolTurn([{ name: 'read_file', input: { path: 'a.txt' } }]),
        () => {
          // giữa vòng công cụ: một phiên khác (hoặc chính `remember`) ghi thêm ký ức
          mem.snap = { user: { index: '- Thích câu trả lời ngắn\n- Dự án dùng pnpm', topics: [], where: '~/.locaith/memory' } };
          return textTurn('xong 1');
        },
        () => textTurn('xong 2'),
        () => textTurn('xong 3'),
        () => textTurn('xong 4'),
      ],
      { files: { 'a.txt': 'A', 'LOCAITH.md': 'Quy ước: viết test trước.' }, engineDeps: { loadMemory: async () => mem.snap } },
    );
    await h.run('đọc a.txt');
    await h.run('tiếp');
    const sys = h.provider.requests.map((r) => r.system);
    expect(sys[0]).toContain('Thích câu trả lời ngắn');
    expect(sys[0]).toContain('Quy ước: viết test trước.');
    // cả 3 lần gọi đầu dùng CÙNG system prompt (từng byte) dù ký ức trên đĩa đã đổi
    expect(sys[1]).toBe(sys[0]);
    expect(sys[2]).toBe(sys[0]);
    expect(sys[2]).not.toContain('pnpm');

    // người dùng sửa LOCAITH.md → áp ở lượt người dùng kế (một lần lỡ đệm, đúng lúc người dùng đổi ý); ký ức vẫn theo ảnh chụp
    fs.writeFileSync(path.join(h.dir, 'LOCAITH.md'), 'Quy ước: viết test trước. Luôn chạy lint.');
    await h.run('lượt mới');
    const last = h.provider.requests[h.provider.requests.length - 1].system;
    expect(last).toContain('Luôn chạy lint.');
    expect(last).not.toContain('pnpm');

    // sau một lần nén/lược (tiền tố đằng nào cũng ghi lại) → chụp lại ký ức
    h.session.contextStats = { clearedResults: 1, compactions: 0 };
    await h.run('lượt sau khi lược');
    expect(h.provider.requests[h.provider.requests.length - 1].system).toContain('Dự án dùng pnpm');
  });
});
