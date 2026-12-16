import { describe, expect, it } from 'vitest';
import { ProviderError, type ProviderEvent, type StreamRequest } from '../src/core/types';
import { FakeProvider, textTurn, type Step } from './helpers/fakeProvider';
import { eventsOf, makeHarness } from './helpers/harness';

/**
 * (0.4.13) Mất kết nối GIỮA luồng (đã nhận một phần câu trả lời): thử lại đúng một lần với cùng lịch sử — như khi model treo. Trước đây lượt kết thúc ngay với lỗi
 * «Kết nối bị ngắt giữa chừng» (lớp provider chỉ tự thử lại khi lỗi xảy ra TRƯỚC token đầu).
 */
class DroppyProvider extends FakeProvider {
  calls = 0;
  constructor(
    script: Step[],
    private readonly drops: number,
  ) {
    super(script);
  }
  async *stream(req: StreamRequest): AsyncGenerator<ProviderEvent, void, void> {
    this.calls++;
    if (this.calls <= this.drops) {
      this.requests.push({ ...req, messages: structuredClone(req.messages), tools: [...req.tools] });
      yield { type: 'text_delta', text: 'Phần đầu đang viết dở' };
      throw new ProviderError('Kết nối bị ngắt giữa chừng khi nhận dữ liệu: terminated', { kind: 'network', providerId: 'fake', retryable: true });
    }
    yield* super.stream(req);
  }
}

describe('mất mạng giữa luồng', () => {
  it('thử lại một lần: câu trả lời đầy đủ được lưu, phần dở bị gỡ, có dòng báo; không tính vào ngân sách vòng', async () => {
    const provider = new DroppyProvider([() => textTurn('Câu trả lời đầy đủ.')], 1);
    const h = makeHarness([], { provider });
    const res = await h.run('xin chào');
    expect(res.stopReason).toBe('end_turn');
    expect(provider.calls).toBe(2);
    const last = h.session.messages[h.session.messages.length - 1];
    expect(JSON.stringify(last.content)).toContain('Câu trả lời đầy đủ.');
    expect(JSON.stringify(h.session.messages)).not.toContain('Phần đầu đang viết dở');
    expect(eventsOf(h.events, 'notice').some((n) => n.text.includes('bị ngắt giữa chừng — đang thử lại một lần'))).toBe(true);
    expect(eventsOf(h.events, 'text').some((e) => e.trimTail === 'Phần đầu đang viết dở'.length)).toBe(true);
  });

  it('ngắt hai lần liền → báo lỗi như cũ (không thử lại mãi)', async () => {
    const provider = new DroppyProvider([() => textTurn('không tới đây')], 2);
    const h = makeHarness([], { provider });
    const res = await h.run('xin chào');
    expect(res.stopReason).toBe('error');
    expect(provider.calls).toBe(2);
  });
});
