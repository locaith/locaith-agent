import { describe, expect, it } from 'vitest';
import { compactIfNeeded } from '../src/core/engine/compaction';
import { AUTO_CAP_TOKENS, DEFAULT_COMPACT_TUNING, TRIM_MIN_FREED_RATIO } from '../src/core/engine/compactTuning';
import { estimateMessagesTokens } from '../src/core/engine/tokens';
import { clearOldToolResults, isClearedResult } from '../src/core/engine/toolResultClearing';
import { newSession } from '../src/core/engine/types';
import type { ChatMessage, ContentBlock, ToolResultBlock, ToolUseBlock } from '../src/core/types';
import { FakeProvider } from './helpers/fakeProvider';

/**
 * (0.7.26) Không lược «lắt nhắt». Phiên thật 07–08/12/2026 (Claude Sonnet 5.5 qua khoá API, cửa sổ 1M, trần nén 400k):
 *  - 718/763 kết quả công cụ đã bị lược; ngữ cảnh chủ yếu là LỆNH GỌI công cụ (nội dung write_file…) — thứ bước lược không đụng tới;
 *  - số token THẬT ~400k nhưng ước lượng tin nhắn chỉ ~275k (system + công cụ, và ước lượng hụt với mã);
 *  - mỗi lần gọi: chạm ngưỡng → lược 1–3 kết quả vừa cũ đi (giải phóng 223–1.765 token) → bậc 2 so ƯỚC LƯỢNG 275k với ngưỡng THẬT 400k → «đã dưới ngưỡng»
 *    → không tóm tắt. Lịch sử đổi ở mỗi lần gọi → cả ~400k token ghi lại vào bộ nhớ đệm mỗi lần (giá ghi gấp 25 lần giá đọc): ~93% chi phí của phiên.
 * Ở đây: đợt lược tự động chỉ được áp khi nó giải phóng ≥ 15% ngữ cảnh hiện tại, không thì (khi đã chạm ngưỡng nén) tóm tắt MỘT lần; mọi so sánh cùng một thước.
 */
const WINDOW = 1_000_000;
const REAL_PER_EST = 1.2; // ước lượng hụt với mã / JSON
const REAL_FIXED = 60_000; // system + định nghĩa công cụ (không nằm trong ước lượng tin nhắn)

let seq = 0;
const use = (name: string, input: Record<string, unknown>): ToolUseBlock => ({ type: 'tool_use', id: `n${++seq}`, name, input });
const res = (u: ToolUseBlock, content: string): ToolResultBlock => ({ type: 'tool_result', toolUseId: u.id, name: u.name, content });
const asst = (...content: ContentBlock[]): ChatMessage => ({ role: 'assistant', content });
const results = (...rs: ToolResultBlock[]): ChatMessage => ({ role: 'user', content: rs });

/** Ghi tệp: lệnh gọi NẶNG (nội dung tệp nằm trong tool_use, không bao giờ bị lược), kết quả rất ngắn. */
const writeRound = (i: number): ChatMessage[] => {
  const u = use('write_file', { path: `src/f${i}.ts`, content: `// tệp ${i}\n` + 'w'.repeat(6000) });
  return [asst({ type: 'text', text: `Ghi f${i}.ts` }, u), results(res(u, 'Đã ghi tệp.'))];
};
/** Đọc tệp: kết quả cỡ vừa — thứ bước lược xử lý được. */
const readRound = (i: number, size = 4000): ChatMessage[] => {
  const u = use('read_file', { path: `src/r${i}.ts` });
  return [asst(u), results(res(u, `// r${i}\n` + 'r'.repeat(size)))];
};

const realOf = (s: ReturnType<typeof newSession>): number => Math.round((estimateMessagesTokens(s.messages) + 3000) * REAL_PER_EST + REAL_FIXED);
const resultsOf = (s: ReturnType<typeof newSession>): ToolResultBlock[] => s.messages.flatMap((m) => m.content).filter((b): b is ToolResultBlock => b.type === 'tool_result');

/** Phiên «nặng lệnh ghi»: các kết quả đọc cũ đã bị lược từ trước, chỉ còn vài kết quả đọc gần đây. */
function writeHeavySession(realTarget: number) {
  const s = newSession({ id: 's', provider: 'anthropic', model: 'claude-sonnet-5-5' });
  s.messages = [{ role: 'user', content: [{ type: 'text', text: 'Sửa extension theo bản đánh giá' }] }];
  let i = 0;
  while (realOf(s) < realTarget) {
    s.messages.push(...writeRound(i));
    if (i % 3 === 2) s.messages.push(...readRound(i));
    i++;
  }
  // kết quả đọc cũ đã được lược ở các đợt trước (đúng như phiên thật: 718/763), rồi làm việc tiếp tới đúng cỡ cần
  clearOldToolResults(s, { contextWindow: WINDOW, clearAtPercent: 10, targetPercent: 0, targetTokens: 0, keepRecentResults: 8, lang: 'vi', force: true });
  while (realOf(s) < realTarget) s.messages.push(...writeRound(i++));
  s.historyEdited = false;
  s.contextStats = { clearedResults: 0, compactions: 0 };
  s.lastContextTokens = realOf(s);
  return { s, next: i };
}

const run = (s: ReturnType<typeof newSession>, extra: Record<string, unknown> = {}) =>
  compactIfNeeded({ session: s, provider: new FakeProvider([]), model: 'm', language: 'vi', signal: new AbortController().signal, contextWindow: WINDOW, ...extra });

describe('chạm ngưỡng mà lược không tạo được khoảng trống → TÓM TẮT một lần, không lược lắt nhắt', () => {
  it('ngữ cảnh chủ yếu là lệnh ghi tệp: không lược gì, tóm tắt luôn và giải phóng phần lớn ngữ cảnh', async () => {
    const { s } = writeHeavySession(AUTO_CAP_TOKENS + 10_000);
    expect(s.lastContextTokens).toBeGreaterThanOrEqual(AUTO_CAP_TOKENS);
    // ước lượng tin nhắn thấp hơn hẳn số thật (đúng thế khiến bậc 2 cũ tưởng «đã dưới ngưỡng»)
    expect(estimateMessagesTokens(s.messages) + 3000).toBeLessThan(AUTO_CAP_TOKENS);
    const r = await run(s);
    expect(r.summarizedMessages).toBeGreaterThan(0);
    expect(r.pruned).toBe(0);
    expect(s.contextStats?.compactions).toBe(1);
    expect(s.contextStats?.clearedResults).toBe(0);
    expect(r.tokensFreed).toBeGreaterThan(0.5 * r.tokensBefore);
    // ngữ cảnh thật sau nén còn xa ngưỡng: lần gọi sau không nén / lược nữa
    expect(realOf(s)).toBeLessThan(AUTO_CAP_TOKENS * 0.6);
    s.lastContextTokens = realOf(s);
    const again = await run(s);
    expect(again.pruned + again.summarizedMessages).toBe(0);
  });

  it('chuỗi 150 lần gọi kiểu phiên thật: mỗi lần sửa lịch sử giải phóng ≥ 15% ngữ cảnh, số lần sửa rất ít (trước: gần như MỌI lần gọi)', async () => {
    const { s, next } = writeHeavySession(AUTO_CAP_TOKENS - 20_000);
    const edits: Array<{ pruned: number; summarized: number; before: number; freed: number }> = [];
    let peak = 0;
    for (let t = 0; t < 150; t++) {
      s.messages.push(...writeRound(next + t));
      if (t % 3 === 2) s.messages.push(...readRound(next + t));
      s.lastContextTokens = realOf(s); // số token thật nhà cung cấp báo sau lần gọi
      peak = Math.max(peak, s.lastContextTokens);
      const r = await run(s);
      if (r.pruned > 0 || r.summarizedMessages > 0) {
        edits.push({ pruned: r.pruned, summarized: r.summarizedMessages, before: r.tokensBefore, freed: r.tokensFreed });
        s.lastContextTokens = 0;
      }
    }
    expect(edits.length).toBeGreaterThan(0);
    expect(edits.length).toBeLessThanOrEqual(3);
    for (const e of edits) expect(e.freed).toBeGreaterThanOrEqual(TRIM_MIN_FREED_RATIO * e.before);
    expect(peak).toBeLessThan(AUTO_CAP_TOKENS + 10_000);
  });
});

describe('đợt lược vẫn được làm khi nó tạo đủ khoảng trống (hành vi 0.7.22 giữ nguyên)', () => {
  it('nhiều kết quả đọc lớn còn nguyên văn: lược một đợt xuống ~78% ngưỡng, không tóm tắt', async () => {
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'đọc hết' }] }];
    let i = 0;
    while (realOf(s) < AUTO_CAP_TOKENS + 4000) s.messages.push(...readRound(i++, 8000));
    s.lastContextTokens = realOf(s);
    const r = await run(s);
    expect(r.pruned).toBeGreaterThan(0);
    expect(r.summarizedMessages).toBe(0);
    expect(r.tokensFreed).toBeGreaterThanOrEqual(TRIM_MIN_FREED_RATIO * r.tokensBefore);
    expect(realOf(s)).toBeLessThanOrEqual(AUTO_CAP_TOKENS * 0.85); // ~78% ngưỡng (đích 0.7.22), chừa khoảng trống lớn
  });

  it('cửa sổ 200k, ngữ cảnh nặng phần không lược được (tệp tải lên): kết quả cũ đi từng cái một không bị lược lẻ — dồn đủ ≥ 15% mới lược một đợt', async () => {
    const W = 200_000;
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    // ~70k token tài liệu người dùng dán vào: bước lược không đụng tới → sau đợt lược đầu, ngữ cảnh vẫn trên ngưỡng lược 40% (80k)
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'Tài liệu:\n' + 'd'.repeat(266_000) }] }];
    let i = 0;
    while (estimateMessagesTokens(s.messages) + 3000 < 0.5 * W) s.messages.push(...readRound(i++, 8000));
    const opts = { provider: new FakeProvider([]), model: 'm', language: 'vi' as const, signal: new AbortController().signal, contextWindow: W, compactAt: 0.8 };
    let small = 0;
    let edits = 0;
    for (let t = 0; t < 60; t++) {
      s.messages.push(...readRound(i++, 8000));
      s.lastContextTokens = estimateMessagesTokens(s.messages) + 3000;
      const r = await compactIfNeeded({ session: s, ...opts });
      if (r.pruned > 0 || r.summarizedMessages > 0) edits++;
      if (r.pruned > 0 && r.summarizedMessages === 0 && r.tokensFreed < TRIM_MIN_FREED_RATIO * r.tokensBefore) small++;
    }
    expect(small).toBe(0);
    // trước 0.7.26: lược 1 kết quả ở MỖI lần gọi (≈ 60 lần sửa lịch sử = 60 lần ghi lại cả bộ nhớ đệm)
    expect(edits).toBeLessThanOrEqual(10);
  });
});

describe('dưới ngưỡng nén (cửa sổ 200k): đợt lược nhỏ không đáng thì không lược', () => {
  const W = 200_000;
  it('vượt ngưỡng lược 40% nhưng chỉ lược được vài kết quả → lịch sử y nguyên, không bật historyEdited', async () => {
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'làm tiếp' }] }];
    let i = 0;
    while (estimateMessagesTokens(s.messages) + 3000 < 0.45 * W) {
      s.messages.push(...writeRound(i));
      if (i % 4 === 3) s.messages.push(...readRound(i));
      i++;
    }
    s.lastContextTokens = estimateMessagesTokens(s.messages) + 3000;
    const snapshot = JSON.stringify(s.messages);
    const r = await compactIfNeeded({ session: s, provider: new FakeProvider([]), model: 'm', language: 'vi', signal: new AbortController().signal, contextWindow: W, compactAt: 0.8 });
    expect(r.pruned).toBe(0);
    expect(r.summarizedMessages).toBe(0);
    expect(JSON.stringify(s.messages)).toBe(snapshot);
    expect(s.historyEdited).toBe(false);
  });
});

describe('clearOldToolResults: acceptAtMost và kết quả nhỏ', () => {
  const opts = { contextWindow: 20_000, clearAtPercent: 40, targetPercent: 20, keepRecentResults: 2, lang: 'vi' as const };

  it('không đạt acceptAtMost → không đổi gì; đạt → lược như cũ', () => {
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'đọc' }] }];
    for (let i = 0; i < 12; i++) s.messages.push(...readRound(i, 4000));
    const est = estimateMessagesTokens(s.messages) + 3000;
    const snapshot = JSON.stringify(s.messages);
    expect(clearOldToolResults(s, { ...opts, acceptAtMost: 1000 }).cleared).toBe(0);
    expect(JSON.stringify(s.messages)).toBe(snapshot);
    expect(s.historyEdited).toBe(false);
    const ok = clearOldToolResults(s, { ...opts, acceptAtMost: Math.floor(est * 0.6) });
    expect(ok.cleared).toBeGreaterThan(0);
    expect(ok.tokensAfter).toBeLessThanOrEqual(Math.floor(est * 0.6));
    expect(s.historyEdited).toBe(true);
  });

  it('kết quả ngắn hơn dòng «đã lược» không bao giờ bị thay (lược chỉ làm ngữ cảnh dài ra)', () => {
    const s = newSession({ id: 's', provider: 'p', model: 'm' });
    s.messages = [{ role: 'user', content: [{ type: 'text', text: 'ghi' }] }];
    for (let i = 0; i < 30; i++) s.messages.push(...writeRound(i));
    const r = clearOldToolResults(s, { ...opts, force: true, targetPercent: 0, targetTokens: 0 });
    expect(r.cleared).toBe(0);
    expect(resultsOf(s).every((b) => b.content === 'Đã ghi tệp.' && !isClearedResult(b))).toBe(true);
    expect(s.historyEdited).toBe(false);
  });
});

describe('/compact (force) không bị luật khoảng trống chặn', () => {
  it('nén thủ công phiên nặng lệnh ghi: vẫn tóm tắt', async () => {
    const { s } = writeHeavySession(200_000);
    const r = await run(s, { force: true, mode: 'manual', tuning: DEFAULT_COMPACT_TUNING });
    expect(r.summarizedMessages).toBeGreaterThan(0);
  });
});
