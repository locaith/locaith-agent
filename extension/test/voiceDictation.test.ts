import { afterEach, describe, expect, it } from 'vitest';
import type { WsLike } from '../src/core/remote/phoenix';
import { Dictation, type DictationDeps, type DictationState } from '../src/core/voice/dictation';
import type { MicOptions, MicRecorder } from '../src/core/voice/mic';

/**
 * (0.7.44) Một lần «nói để nhập»: khoá Gemini riêng → nghe ngay trên máy; không có khoá → mã phiên của cổng Locaith (báo token khi xong);
 * tài khoản miễn phí / chưa đăng nhập / máy không thu âm được → trang nhận giọng nói của trình duyệt; micro hỏng → báo lỗi.
 */
type Listener = (ev: { data?: unknown; code?: number; reason?: string }) => void;

class AutoSocket implements WsLike {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  private ls: Record<string, Listener[]> = {};
  constructor(
    readonly url: string,
    private readonly script: { texts: string[] },
  ) {
    setTimeout(() => this.emit('open'), 0);
  }
  addEventListener(type: string, cb: Listener): void {
    (this.ls[type] ??= []).push(cb);
  }
  emit(type: string, ev: Parameters<Listener>[0] = {}): void {
    for (const cb of this.ls[type] ?? []) cb(ev);
  }
  send(data: string): void {
    const m = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(m);
    const reply = (x: unknown) => setTimeout(() => this.emit('message', { data: JSON.stringify(x) }), 0);
    if (m.setup) reply({ setupComplete: {} });
    const ri = m.realtimeInput as { audio?: unknown; audioStreamEnd?: boolean } | undefined;
    if (ri?.audio && this.script.texts.length) reply({ serverContent: { inputTranscription: { text: this.script.texts.shift() } } });
    if (ri?.audioStreamEnd) reply({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 50, promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 50 }], responseTokenCount: 6 } });
  }
  close(): void {
    this.readyState = 3;
  }
}

function fakeMic(chunks = 3, failStart?: string): (o: MicOptions) => MicRecorder {
  return (o) => ({
    async start() {
      if (failStart) throw new Error(failStart);
      for (let i = 0; i < chunks; i++) o.onChunk(new Uint8Array([10, 0, 20, 0]));
    },
    async stop() {},
    kill() {},
  });
}

type Call = { url: string; body: unknown };
function fakeFetch(routes: Record<string, { status: number; body: unknown }>, calls: Call[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body ?? '{}')) });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    const r = key ? routes[key] : { status: 404, body: {} };
    return { ok: r.status < 300, status: r.status, json: async () => r.body } as Response;
  }) as unknown as typeof fetch;
}

let live: Dictation | null = null;
afterEach(() => live?.cancel());

function run(deps: Partial<DictationDeps>, texts: string[] = []) {
  const states: DictationState[] = [];
  const out: string[] = [];
  const sockets: AutoSocket[] = [];
  const opened: string[] = [];
  const d = new Dictation(
    {
      platform: 'win32',
      lang: 'vi',
      scriptDir: '.',
      micAvailable: true,
      createMic: fakeMic(),
      createSocket: (url) => {
        const s = new AutoSocket(url, { texts: [...texts] });
        sockets.push(s);
        return s;
      },
      openBrowser: async (url) => {
        opened.push(url);
        return true;
      },
      ...deps,
    },
    { onText: (t) => out.push(t), onState: (s) => states.push(s) },
  );
  live = d;
  return { d, states, out, sockets, opened };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Dictation', () => {
  it('khoá Gemini riêng: nghe ngay trên máy (v1beta ?key=), chữ về dần, dừng thì chép nốt — không gọi cổng Locaith', async () => {
    const calls: Call[] = [];
    const r = run({ geminiKey: () => 'AIzaKEY', gateway: () => ({ baseUrl: 'https://gw/api/llm/v1', token: 'lat', fetch: fakeFetch({}, calls) }) }, ['Mở tệp', ' index.html']);
    await r.d.start();
    expect(r.states.map((s) => s.state)).toEqual(['starting', 'listening']);
    expect(r.states[1].method).toBe('native');
    expect(r.sockets[0].url).toContain('v1beta.GenerativeService.BidiGenerateContent?key=AIzaKEY');
    await wait(20);
    await r.d.stop();
    expect(r.out.join('')).toBe('Mở tệp index.html');
    expect(r.states.at(-1)?.state).toBe('idle');
    expect(r.sockets[0].sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
    expect(calls).toHaveLength(0);
  });

  it('không có khoá riêng: xin mã phiên của cổng Locaith (v1alpha Constrained), xong thì báo token đã dùng', async () => {
    const calls: Call[] = [];
    const fetch = fakeFetch({ '/voice/live-token': { status: 200, body: { token: 'auth_tokens/t1', model: 'gemini-3.5-transcribe-live' } }, '/voice/usage': { status: 200, body: {} } }, calls);
    const r = run({ gateway: () => ({ baseUrl: 'https://gw/api/llm/v1', token: 'lat', fetch }) }, ['Chạy test']);
    await r.d.start();
    expect(r.sockets[0].url).toContain('BidiGenerateContentConstrained?access_token=auth_tokens/t1');
    await wait(20);
    await r.d.stop();
    await wait(10);
    expect(r.out.join('')).toBe('Chạy test');
    expect(calls.map((c) => c.url)).toEqual(['https://gw/api/llm/v1/voice/live-token', 'https://gw/api/llm/v1/voice/usage']);
    expect(calls[0].body).toEqual({ model: 'gemini-3.5-transcribe-live' });
    expect(calls[1].body).toMatchObject({ inAudio: 50, outText: 6, turns: 1 });
  });

  it('tài khoản miễn phí (402 voice_needs_plan) → trang nhận giọng nói của trình duyệt, kèm ghi chú vì sao', async () => {
    const calls: Call[] = [];
    const fetch = fakeFetch({ '/voice/live-token': { status: 402, body: { error: { message: 'cần gói', code: 'locaith_quota' }, reason: 'voice_needs_plan' } } }, calls);
    const r = run({ gateway: () => ({ baseUrl: 'https://gw/api/llm/v1', token: 'lat', fetch }), ports: undefined } as Partial<DictationDeps>);
    await r.d.start();
    const s = r.states.at(-1)!;
    expect(s.state).toBe('listening');
    expect(s.method).toBe('browser');
    expect(s.note).toMatch(/Plus\/Pro/);
    expect(r.opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/voice\?lang=vi-VN#/);
    expect(s.url).toBe(r.opened[0]);
    await r.d.stop();
    expect(r.states.at(-1)?.state).toBe('idle');
  });

  it('chưa đăng nhập, không khoá → trình duyệt; máy không thu âm được (macOS) → trình duyệt', async () => {
    const a = run({});
    await a.d.start();
    expect(a.states.at(-1)).toMatchObject({ state: 'listening', method: 'browser' });
    expect(a.states.at(-1)?.note).toMatch(/đăng nhập/i);
    await a.d.stop();
    const b = run({ micAvailable: false, platform: 'darwin', geminiKey: () => 'K' });
    await b.d.start();
    expect(b.states.at(-1)).toMatchObject({ state: 'listening', method: 'browser' });
    await b.d.stop();
  });

  it('micro hỏng → báo lỗi (không chuyển sang trình duyệt — cùng micro); không có cách trình duyệt → báo lỗi', async () => {
    const r = run({ geminiKey: () => 'K', createMic: fakeMic(0, 'Không thấy micro. Cắm micro…') });
    await r.d.start();
    expect(r.states.at(-1)).toMatchObject({ state: 'error', message: 'Không thấy micro. Cắm micro…' });
    const n = run({ openBrowser: undefined });
    await n.d.start();
    expect(n.states.at(-1)?.state).toBe('error');
  });

  it('bấm dừng hai lần / khi chưa chạy: không lỗi; cancel() đưa về nghỉ ngay', async () => {
    const r = run({ geminiKey: () => 'K' });
    await r.d.stop();
    await r.d.start();
    r.d.cancel();
    expect(r.states.at(-1)?.state).toBe('idle');
    await r.d.stop();
  });
});
