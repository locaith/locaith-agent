import { describe, expect, it } from 'vitest';
import { compactIfNeeded, narrativeBudgetChars } from '../src/core/engine/compaction';
import { compactTuningFrom, effectiveCompactThreshold, TRIM_MIN_BATCH_OF_THRESHOLD } from '../src/core/engine/compactTuning';
import { estimateMessagesTokens } from '../src/core/engine/tokens';
import { newSession } from '../src/core/engine/types';
import type { ChatMessage, ToolUseBlock } from '../src/core/types';
import { FakeProvider } from './helpers/fakeProvider';

/**
 * (0.4.13 / 0.7.33) «Có bị compact vụn vặt không?» — mô phỏng một phiên agent dài (600 bước đọc / tìm / chạy / sửa / ghi, kết quả cỡ ngẫu nhiên cố định) và đếm số lần
 * LỊCH SỬ BỊ SỬA (lược hoặc tóm tắt — mỗi lần là một lần ghi lại cả tiền tố vào bộ nhớ đệm prompt).
 *  - cửa sổ ≤ 400k: đợt lược SỚM (trước ngưỡng nén) phải giải phóng ≥ 25% ngưỡng nén → ít đợt hơn, mỗi đợt lớn hơn (128k: 81 → ~59 đợt; 200k: 50 → ~36);
 *  - cửa sổ 1M: không đổi — chỉ lược đúng lúc chạm trần 400k, mỗi lần ~75k token, không tóm tắt.
 */

const SYSTEM_REAL = 18_000;
const REAL_PER_EST = 1.15;

async function simulate(window: number, steps = 600) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const s = newSession({ id: 's', provider: 'p', model: 'm' });
  s.messages = [{ role: 'user', content: [{ type: 'text', text: 'Làm tính năng X cho dự án' }] }];
  const tuning = compactTuningFrom({ clearToolResultsAtPercent: 40, keepRecentMessages: 20, compactAtTokens: 0, compactAtUserSet: false });
  const provider = new FakeProvider([]);
  provider.completeImpl = async () => '## Quyết định & lý do\n- a\n## Việc còn lại\n- b';
  const freed: number[] = [];
  let summaries = 0;
  let maxReal = 0;
  for (let i = 0; i < steps; i++) {
    const kinds = ['read', 'read', 'grep', 'run', 'edit', 'write'] as const;
    const kind = kinds[Math.floor(rnd() * kinds.length)];
    const size = kind === 'read' ? 2000 + Math.floor(rnd() * 30000) : kind === 'grep' ? 500 + Math.floor(rnd() * 8000) : kind === 'run' ? 300 + Math.floor(rnd() * 12000) : 120;
    const name = { read: 'read_file', grep: 'grep', run: 'run_command', edit: 'edit_file', write: 'write_file' }[kind];
    const input: Record<string, unknown> = kind === 'write' ? { path: `f${i}.ts`, content: 'w'.repeat(1500 + Math.floor(rnd() * 6000)) } : { path: `src/f${i}.ts` };
    const u: ToolUseBlock = { type: 'tool_use', id: `t${i}`, name, input };
    s.messages.push({ role: 'assistant', content: [{ type: 'text', text: `Bước ${i}: ` + 'x'.repeat(100 + Math.floor(rnd() * 400)) }, u] } as ChatMessage);
    s.messages.push({ role: 'user', content: [{ type: 'tool_result', toolUseId: u.id, name, content: 'k'.repeat(size) }] } as ChatMessage);
    if (i % 25 === 24) s.messages.push({ role: 'user', content: [{ type: 'text', text: 'Tiếp tục, thêm phần Y' }] } as ChatMessage, { role: 'assistant', content: [{ type: 'text', text: 'Ok.' }] } as ChatMessage);
    const real = Math.round((estimateMessagesTokens(s.messages) + 3000) * REAL_PER_EST + SYSTEM_REAL);
    s.lastContextTokens = real;
    maxReal = Math.max(maxReal, real);
    const r = await compactIfNeeded({ session: s, provider, model: 'm', language: 'vi', signal: new AbortController().signal, contextWindow: window, compactAt: 0.8, tuning });
    if (r.pruned > 0 || r.summarizedMessages > 0) {
      freed.push(r.tokensFreed);
      if (r.summarizedMessages > 0) summaries++;
    }
  }
  return { edits: freed.length, summaries, avgFreed: freed.reduce((a, b) => a + b, 0) / Math.max(1, freed.length), maxReal, threshold: effectiveCompactThreshold(window, 0.8, tuning) };
}

describe('bản tóm tắt: model viết phần tường thuật được đọc nhiều hơn khi cửa sổ lớn', () => {
  it('ngân sách theo cửa sổ: 1M → 240k ký tự, 200k → 150k, 128k → 90k như cũ, model cục bộ 32k → nhỏ lại', () => {
    expect(narrativeBudgetChars(1_000_000)).toBe(240_000);
    expect(narrativeBudgetChars(200_000)).toBe(150_000);
    expect(narrativeBudgetChars(128_000)).toBe(90_000);
    expect(narrativeBudgetChars(undefined)).toBe(90_000);
    expect(narrativeBudgetChars(32_000)).toBeLessThan(60_000);
  });

  it('phiên dài ở cửa sổ 1M: bản rút gọn gửi đi giữ được khúc GIỮA phiên (trước đây chỉ còn 90k ký tự đầu + cuối)', async () => {
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'Bắt đầu' }] }];
    for (let i = 0; i < 300; i++) {
      s.messages.push({ role: 'assistant', content: [{ type: 'text', text: `Quyết định số ${i}: ` + 'q'.repeat(400) }] } as ChatMessage);
      s.messages.push({ role: 'user', content: [{ type: 'text', text: `Tiếp ${i}` }] } as ChatMessage);
    }
    const provider = new FakeProvider([]);
    provider.completeImpl = async () => '## Quyết định & lý do\n- a\n## Việc còn lại\n- b';
    s.lastContextTokens = 450_000;
    await compactIfNeeded({ session: s, provider, model: 'm', language: 'vi', signal: new AbortController().signal, contextWindow: 1_000_000, compactAt: 0.8, force: true, mode: 'manual' });
    const prompt = provider.completes[0]?.prompt ?? '';
    expect(prompt.length).toBeGreaterThan(90_000);
    expect(prompt).toContain('Quyết định số 150:');
  });
});

describe('nén ngữ cảnh: không lắt nhắt ở cửa sổ nhỏ, không đổi ở cửa sổ 1M', () => {
  it('cửa sổ 128k / 200k: số lần sửa lịch sử giảm (≥ 10 bước / lần), mỗi lần giải phóng ≥ 20k token; ngữ cảnh không vượt ngưỡng quá một vòng', async () => {
    for (const [window, minSteps, minFreed] of [
      [128_000, 9.5, 20_000],
      [200_000, 15, 32_000],
    ] as const) {
      const r = await simulate(window);
      expect(600 / r.edits, `cửa sổ ${window}`).toBeGreaterThanOrEqual(minSteps);
      expect(r.avgFreed, `cửa sổ ${window}`).toBeGreaterThanOrEqual(minFreed);
      expect(r.maxReal).toBeLessThan(r.threshold * 1.1);
    }
  }, 60_000);

  it('cửa sổ 1M: chỉ lược ở trần 400k, mỗi lần ≥ 60k token, không tóm tắt (quy tắc mới không đụng tới)', async () => {
    const r = await simulate(1_000_000);
    expect(r.threshold).toBe(400_000);
    expect(r.summaries).toBe(0);
    expect(r.edits).toBeLessThanOrEqual(16);
    expect(r.avgFreed).toBeGreaterThanOrEqual(60_000);
    expect(TRIM_MIN_BATCH_OF_THRESHOLD).toBe(0.25);
  }, 60_000);
});
