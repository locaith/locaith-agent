import { afterEach, describe, expect, it } from 'vitest';
import { textTurn } from '../../helpers/fakeProvider';
import { cleanupDirs, harness } from './harness';

/**
 * (0.4.13) «Tiết kiệm token chưa?» phải đo được: phần đầu vào hãng đọc lại từ bộ nhớ đệm prompt (rẻ ~10 lần; cổng Locaith/DeepSeek ~50 lần) được cộng dồn vào
 * phiên và hiện ở /status — trước đây bị bỏ, người dùng chỉ thấy tổng token vào/ra.
 */
afterEach(() => cleanupDirs());

describe('tỉ lệ trúng bộ nhớ đệm prompt', () => {
  it('cộng dồn đọc/ghi bộ nhớ đệm vào phiên; /status hiện tỉ lệ', async () => {
    const h = await harness({
      script: [
        textTurn('một', { inputTokens: 10_000, outputTokens: 50, cacheWriteTokens: 9_000 }),
        textTurn('hai', { inputTokens: 12_000, outputTokens: 60, cacheReadTokens: 9_000, cacheWriteTokens: 2_500 }),
      ],
    });
    await h.rt.submit('câu 1');
    await h.rt.idle();
    await h.rt.submit('câu 2');
    await h.rt.idle();
    const st = h.rt.status();
    expect(st.usage).toMatchObject({ input: 22_000, output: 110, cacheRead: 9_000, cacheWrite: 11_500 });
    await h.rt.submit('/status');
    await h.rt.idle();
    const out = h.outputs().join('\n');
    expect(out).toContain('Bộ nhớ đệm prompt: 41%');
    await h.cleanup();
  });
});
