import { describe, expect, it } from 'vitest';
import { compactIfNeeded, keepWithinBudget } from '../src/core/engine/compaction';
import { DEFAULT_COMPACT_TUNING, effectiveCompactThreshold, KEEP_TAIL_MIN_MESSAGES, KEEP_TAIL_RATIO } from '../src/core/engine/compactTuning';
import { estimateMessagesTokens } from '../src/core/engine/tokens';
import { clearOldToolResults } from '../src/core/engine/toolResultClearing';
import { newSession } from '../src/core/engine/types';
import type { ChatMessage, ContentBlock, ToolResultBlock, ToolUseBlock } from '../src/core/types';
import { FakeProvider } from './helpers/fakeProvider';

/**
 * (0.7.22) Giữ ngữ cảnh gọn mà KHÔNG lắt nhắt: anh báo «khi compact giải phóng token nó lắt nhắt quá … cứ thông báo giải phóng từng tí token».
 *  - lược kết quả công cụ cũ: mỗi đợt xuống 20% cửa sổ (trước 30%) → giải phóng gấp đôi, số đợt giảm một nửa;
 *  - tóm tắt: phần đuôi giữ nguyên văn không quá 30% ngưỡng nén (trước giữ cứng 20 tin dù nặng) → một lần nén giải phóng nhiều.
 */
let seq = 0;
const use = (path: string): ToolUseBlock => ({ type: 'tool_use', id: `q${++seq}`, name: 'read_file', input: { path } });
const res = (u: ToolUseBlock, content: string): ToolResultBlock => ({ type: 'tool_result', toolUseId: u.id, name: u.name, content });
const asst = (...content: ContentBlock[]): ChatMessage => ({ role: 'assistant', content });
const round = (i: number, size: number): ChatMessage[] => {
  const u = use(`f${i}.ts`);
  return [asst(u), { role: 'user', content: [res(u, `// tệp ${i}\n` + 'y'.repeat(size))] }];
};

function session(rounds: number, size: number) {
  const s = newSession({ id: 's', provider: 'p', model: 'm' });
  s.messages = [{ role: 'user', content: [{ type: 'text', text: 'đọc hết các tệp' }] }];
  for (let i = 0; i < rounds; i++) s.messages.push(...round(i, size));
  s.lastContextTokens = estimateMessagesTokens(s.messages) + 3000;
  return s;
}

describe('keepWithinBudget', () => {
  const msgs = (n: number, size: number): ChatMessage[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: 'z'.repeat(size) }] }) as ChatMessage);

  it('tin nhẹ: giữ đủ maxKeep', () => {
    expect(keepWithinBudget(msgs(40, 40), 20, 100_000)).toBe(20);
  });

  it('tin nặng: dừng khi thêm tin kế sẽ vượt ngân sách', () => {
    const m = msgs(40, 8000);
    const one = estimateMessagesTokens([m[0]]);
    const k = keepWithinBudget(m, 20, one * 7 + 1);
    expect(k).toBe(7);
  });

  it('luôn giữ ít nhất minKeep (mặc định 4) dù một tin đã vượt ngân sách; không quá số tin đang có', () => {
    expect(KEEP_TAIL_MIN_MESSAGES).toBe(4);
    expect(keepWithinBudget(msgs(40, 80_000), 20, 10)).toBe(4);
    expect(keepWithinBudget(msgs(3, 80_000), 20, 10)).toBe(3);
    expect(keepWithinBudget(msgs(40, 80_000), 2, 10, 4)).toBe(2);
  });
});

describe('lược kết quả công cụ: mỗi đợt giải phóng nhiều hơn', () => {
  it('mặc định lược từ 40% xuống 20% cửa sổ (trước: 30%)', () => {
    expect(DEFAULT_COMPACT_TUNING.clearAtPercent).toBe(40);
    expect(DEFAULT_COMPACT_TUNING.clearTargetPercent).toBe(20);
    const s = session(40, 8000); // ≈ 85k token ước lượng
    const W = 200_000;
    const r = clearOldToolResults(s, { contextWindow: W, clearAtPercent: DEFAULT_COMPACT_TUNING.clearAtPercent, targetPercent: DEFAULT_COMPACT_TUNING.clearTargetPercent, keepRecentResults: 8, lang: 'vi' });
    expect(r.tokensBefore).toBeGreaterThan(0.4 * W);
    expect(r.tokensAfter).toBeLessThanOrEqual(0.2 * W);
    expect(r.tokensBefore - r.tokensAfter).toBeGreaterThan(0.2 * W); // một đợt giải phóng > 20% cửa sổ
  });
});

describe('tóm tắt: một lần nén giải phóng nhiều, không lắt nhắt', () => {
  const W = 200_000;
  const run = (s: ReturnType<typeof newSession>) =>
    compactIfNeeded({ session: s, provider: new FakeProvider([]), model: 'm', language: 'vi', signal: new AbortController().signal, contextWindow: W, compactAt: 0.8,
      // tắt bậc lược để buộc đi thẳng tới tóm tắt (đúng ca 20 tin cuối đều nặng)
      tuning: { ...DEFAULT_COMPACT_TUNING, clearAtPercent: 0, clearTargetPercent: 0 } });

  it('20 tin cuối nặng: phần giữ nguyên văn ≤ 30% ngưỡng → sau nén còn xa ngưỡng', async () => {
    const s = session(26, 26_000); // mỗi kết quả ≈ 6,6k token → ≈ 172k ước lượng, vượt ngưỡng 160k
    const threshold = effectiveCompactThreshold(W, 0.8);
    expect(estimateMessagesTokens(s.messages)).toBeGreaterThan(threshold);
    const r = await run(s);
    expect(r.summarizedMessages).toBeGreaterThan(0);
    // phần đuôi còn lại không quá ~30% ngưỡng (+ bản tóm tắt ngắn của FakeProvider)
    expect(r.tokensAfter).toBeLessThan(threshold * KEEP_TAIL_RATIO + 12_000);
    // trước 0.7.22 (giữ cứng 20 tin ≈ 10 kết quả ≈ 66k) chỉ giải phóng ~62%; giờ > 75%
    expect(r.tokensFreed).toBeGreaterThan(0.75 * r.tokensBefore);
  });
});
