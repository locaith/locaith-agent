import { describe, expect, it } from 'vitest';
import { fetchLiveToken, reportVoiceUsage, VoiceGatewayError } from '../src/core/voice/gateway';

/** (0.7.44) Giọng nói trên gói Locaith: xin mã phiên ngắn hạn và báo token đã dùng — khớp máy chủ locaith_llm/voice.py. */
type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as unknown as typeof fetch;
}

const base = 'https://studio-api.locaith.com/api/llm/v1/';

describe('fetchLiveToken', () => {
  it('POST …/voice/live-token với mô hình chép lời, Bearer token thiết bị, header chẩn đoán; đọc token/model/minutes_left', async () => {
    const calls: Call[] = [];
    const t = await fetchLiveToken({ baseUrl: base, token: 'lat_x', headers: { 'x-locaith-client': 'vscode/0.7.44' }, fetch: fakeFetch(200, { token: 'auth_tokens/abc', model: 'gemini-3.5-transcribe-live', expireTime: '2026-12-23T01:00:00Z', minutes_left: 41 }, calls) });
    expect(t).toEqual({ token: 'auth_tokens/abc', model: 'gemini-3.5-transcribe-live', expireTime: '2026-12-23T01:00:00Z', minutesLeft: 41 });
    expect(calls[0].url).toBe('https://studio-api.locaith.com/api/llm/v1/voice/live-token');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ model: 'gemini-3.5-transcribe-live' });
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.authorization).toBe('Bearer lat_x');
    expect(h['x-locaith-client']).toBe('vscode/0.7.44');
  });

  it('tài khoản miễn phí: 402 locaith_quota + reason voice_needs_plan (ở gốc thân) → needsPlan', async () => {
    const err = await fetchLiveToken({ baseUrl: base, token: 't', fetch: fakeFetch(402, { error: { message: 'Giọng nói bằng tài khoản Locaith tính vào hạn mức của gói Plus/Pro…', type: 'insufficient_quota', code: 'locaith_quota' }, reason: 'voice_needs_plan' }) }).catch((e) => e);
    expect(err).toBeInstanceOf(VoiceGatewayError);
    expect((err as VoiceGatewayError).needsPlan).toBe(true);
    expect((err as VoiceGatewayError).message).toMatch(/Plus\/Pro/);
  });

  it('401 → needsSignIn; 503 (cổng tắt giọng nói) → unavailable; chưa có token → không gọi mạng', async () => {
    const e401 = (await fetchLiveToken({ baseUrl: base, token: 't', fetch: fakeFetch(401, { error: { message: 'x', code: 'locaith_unauthorized' } }) }).catch((e) => e)) as VoiceGatewayError;
    expect(e401.needsSignIn).toBe(true);
    const e503 = (await fetchLiveToken({ baseUrl: base, token: 't', fetch: fakeFetch(503, { error: { message: 'voice switched off', code: 'unavailable' } }) }).catch((e) => e)) as VoiceGatewayError;
    expect(e503.unavailable).toBe(true);
    const calls: Call[] = [];
    const e0 = (await fetchLiveToken({ baseUrl: base, token: '', fetch: fakeFetch(200, {}, calls) }).catch((e) => e)) as VoiceGatewayError;
    expect(e0.needsSignIn).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('trả 200 mà không có token → lỗi rõ ràng; mất mạng → VoiceGatewayError status 0', async () => {
    await expect(fetchLiveToken({ baseUrl: base, token: 't', fetch: fakeFetch(200, { model: 'x' }) })).rejects.toThrow(/không trả mã phiên/);
    const broken = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    const e = (await fetchLiveToken({ baseUrl: base, token: 't', fetch: broken }).catch((x) => x)) as VoiceGatewayError;
    expect(e.status).toBe(0);
    expect(e.message).toMatch(/ECONNRESET/);
  });
});

describe('reportVoiceUsage', () => {
  it('POST …/voice/usage với đúng tên trường của báo cáo phút (camelCase), số nguyên; lỗi không ném ra', async () => {
    const calls: Call[] = [];
    const ok = await reportVoiceUsage({ baseUrl: base, token: 't', fetch: fakeFetch(200, { allowance: {} }, calls) }, { inText: 10.4, inAudio: 320.6, inOther: 0, cached: 0, outText: 22, outAudio: 0 }, 12.7);
    expect(ok).toBe(true);
    expect(calls[0].url).toBe('https://studio-api.locaith.com/api/llm/v1/voice/usage');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ inText: 10, inAudio: 321, inOther: 0, cached: 0, outText: 22, outAudio: 0, seconds: 13, turns: 1 });
    expect(await reportVoiceUsage({ baseUrl: base, token: 't', fetch: fakeFetch(429, { error: { message: 'slow down' } }) }, { inText: 0, inAudio: 0, inOther: 0, cached: 0, outText: 0, outAudio: 0 }, 1)).toBe(false);
  });
});
