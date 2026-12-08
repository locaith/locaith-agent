/**
 * (0.7.26) Điểm cache tường minh ở CUỐI system cho host chính thức của Anthropic: khi lịch sử bị sửa (lược / tóm tắt / bỏ suy luận cũ), phần định nghĩa công cụ +
 * system vẫn ĐỌC từ bộ nhớ đệm thay vì ghi lại từ đầu. Host khác (cổng trung gian) không nhận cache_control → system vẫn là chuỗi, không gửi cache_control nào.
 */
import { describe, expect, it } from 'vitest';
import { withBudgetNote } from '../../src/core/engine/completion';
import { AnthropicProvider } from '../../src/core/providers/anthropic';
import { userText, type ChatMessage } from '../../src/core/types';
import { req, run, searchTool, TEST_KEY } from './util';

const ok = [
  { event: 'message_start', data: { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

function capture(baseUrl: string) {
  const bodies: any[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const text = ok.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const provider = new AnthropicProvider({ id: 'anthropic', label: 'Claude', kind: 'anthropic', flavor: 'anthropic', baseUrl, getApiKey: async () => TEST_KEY, fetchImpl, options: { retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 } } });
  return { provider, bodies };
}

const history: ChatMessage[] = [
  userText('Tìm giúp tôi'),
  { role: 'assistant', provider: 'anthropic', content: [{ type: 'tool_use', id: 'call_a', name: 'web_search', input: { query: 'a' } }] },
  { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_a', name: 'web_search', content: 'kết quả A' }] },
];

const countMarks = (o: unknown): number => (JSON.stringify(o).match(/"cache_control"/g) ?? []).length;

describe('Anthropic: điểm cache ở cuối system', () => {
  it('host chính thức: system là MỘT khối chữ có cache_control, nội dung nguyên văn; tổng số điểm cache ≤ 4', async () => {
    const { provider, bodies } = capture('https://api.anthropic.com');
    await run(provider, req({ model: 'claude-sonnet-5-5', system: 'Bạn là trợ lý Locaith.', messages: withBudgetNote(history, '[vòng 2/8 · còn 6 vòng]'), tools: [searchTool] }));
    const body = bodies[0];
    expect(body.system).toEqual([{ type: 'text', text: 'Bạn là trợ lý Locaith.', cache_control: { type: 'ephemeral' } }]);
    expect(body.cache_control).toEqual({ type: 'ephemeral' }); // điểm tự động ở cấp yêu cầu vẫn còn
    expect(countMarks(body)).toBeLessThanOrEqual(4);
    expect(countMarks(body)).toBe(3); // system + trước dòng ngân sách + tự động
  });

  it('system giống nhau giữa hai lần gọi dù lịch sử đổi → phần tiền tố công cụ + system giống hệt từng byte', async () => {
    const { provider, bodies } = capture('https://api.anthropic.com');
    await run(provider, req({ model: 'claude-sonnet-5-5', messages: history, tools: [searchTool] }));
    const edited: ChatMessage[] = [history[0], history[1], { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_a', name: 'web_search', content: '[đã lược — web_search query=a · ok · 9 ký tự — gọi lại web_search query=a nếu cần]' }] }];
    await run(provider, req({ model: 'claude-sonnet-5-5', messages: edited, tools: [searchTool] }));
    expect(JSON.stringify([bodies[0].tools, bodies[0].system])).toBe(JSON.stringify([bodies[1].tools, bodies[1].system]));
    expect(JSON.stringify(bodies[0].messages)).not.toBe(JSON.stringify(bodies[1].messages));
  });

  it('host khác (cổng trung gian): system vẫn là chuỗi, không có cache_control nào', async () => {
    const { provider, bodies } = capture('https://gateway.example.com');
    await run(provider, req({ model: 'claude-sonnet-5-5', messages: withBudgetNote(history, '[vòng 2/8 · còn 6 vòng]'), tools: [searchTool] }));
    expect(bodies[0].system).toBe('Bạn là trợ lý.');
    expect(countMarks(bodies[0])).toBe(0);
  });
});
