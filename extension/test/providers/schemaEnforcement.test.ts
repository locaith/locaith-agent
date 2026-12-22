import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AnthropicProvider } from '../../src/core/providers/anthropic';
import { resetParamMemory } from '../../src/core/providers/http';
import { eventsOf, makeHarness } from '../helpers/harness';
import { MockServer, type SseEvent } from '../helpers/mockServer';
import { runtimeConfig } from './util';

/**
 * (0.7.41) Claude Opus 5.6 / Sonnet 5.6: khi đầu ra không khớp lược đồ (structured outputs, công cụ `strict`), API trả HTTP 200 với
 * stop_reason `schema_enforcement_failed`. Theo Anthropic: bỏ phản hồi đó và KHÔNG chạy lệnh gọi công cụ nào trong đó — kể cả lệnh có JSON đối số đầy đủ.
 * Trước 0.7.41 stop_reason lạ rơi về 'end_turn' và engine vẫn chạy công cụ. Test chạy ENGINE THẬT + adapter Anthropic THẬT trên máy chủ giả cục bộ.
 */

let server: MockServer;
beforeAll(async () => {
  server = await MockServer.start();
});
afterAll(async () => {
  await server.close();
});
beforeEach(() => resetParamMemory());
afterEach(() => server.reset());

const ev = (type: string, data: Record<string, unknown>): SseEvent => ({ event: type, data: { type, ...data } });
const start = (): SseEvent =>
  ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage: { input_tokens: 20, output_tokens: 1 } } });
const end = (stop: string): SseEvent[] => [ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } }), ev('message_stop', {})];
const text = (i: number, t: string): SseEvent[] => [
  ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } }),
  ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: t } }),
  ev('content_block_stop', { index: i }),
];
const tool = (i: number, id: string, name: string, input: Record<string, unknown>): SseEvent[] => [
  ev('content_block_start', { index: i, content_block: { type: 'tool_use', id, name, input: {} } }),
  ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }),
  ev('content_block_stop', { index: i }),
];

describe('(0.7.41) schema_enforcement_failed — engine thật + adapter Anthropic thật', () => {
  it('lệnh gọi công cụ đầy đủ trong phản hồi bị từ chối lược đồ KHÔNG chạy; phản hồi không vào lịch sử; lượt kết thúc bằng lỗi rõ', async () => {
    const provider = new AnthropicProvider(runtimeConfig(server, { id: 'anthropic', label: 'Claude (Anthropic)', kind: 'anthropic', flavor: 'anthropic' }));
    const h = makeHarness([], { engineDeps: { provider }, sessionProvider: 'anthropic' });
    h.session.model = 'claude-opus-5-6';
    server.reply({ sse: [start(), ...text(0, 'Tôi sẽ ghi tệp.'), ...tool(1, 'toolu_s1', 'write_file', { path: 'khong-duoc-ghi.txt', content: 'x' }), ...end('schema_enforcement_failed')] });
    // Nếu phản hồi trên lọt qua (lỗi cũ: coi như end_turn rồi chạy công cụ), engine sẽ hỏi model lần nữa: lượt đó kết thúc êm để test chỉ đúng chỗ hỏng.
    server.reply({ sse: [start(), ...text(0, 'Xong.'), ...end('end_turn')] });

    const res = await h.run('Ghi tệp khong-duoc-ghi.txt');

    expect(fs.existsSync(path.join(h.dir, 'khong-duoc-ghi.txt'))).toBe(false);
    expect(h.permissionRequests).toHaveLength(0);
    expect(res.stopReason).toBe('error');
    expect(JSON.stringify(h.session.messages)).not.toContain('toolu_s1');
    expect(server.requests).toHaveLength(1); // không tự gửi lại
    expect(server.requests[0].json.model).toBe('claude-opus-5-6');
    expect(eventsOf(h.events, 'notice').some((n) => n.level === 'error' && n.text.includes('schema_enforcement_failed'))).toBe(true);
  });
});
