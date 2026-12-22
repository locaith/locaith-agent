import { describe, expect, it } from 'vitest';
import type { WsLike } from '../src/core/remote/phoenix';
import { audioMessage, END_MESSAGE, LiveTranscriber, liveUrl, setupMessage, tokensOf, TRANSCRIBE_MODEL } from '../src/core/voice/live';

/** (0.7.44) Gemini Live chép lời: đúng địa chỉ, đúng tin mở phiên / âm thanh / kết thúc như SDK @google/genai; chữ về dần; token cộng dồn. */
type Listener = (ev: { data?: unknown; code?: number; reason?: string; message?: string }) => void;

class FakeSocket implements WsLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private ls: Record<string, Listener[]> = {};
  constructor(readonly url: string) {}
  addEventListener(type: string, cb: Listener): void {
    (this.ls[type] ??= []).push(cb);
  }
  emit(type: string, ev: Parameters<Listener>[0] = {}): void {
    for (const cb of this.ls[type] ?? []) cb(ev);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  server(msg: unknown): void {
    this.emit('message', { data: JSON.stringify(msg) });
  }
}

function harness(cred: Parameters<typeof liveUrl>[0] = { kind: 'token', token: 'auth_tokens/abc' }) {
  let sock!: FakeSocket;
  const texts: string[] = [];
  const errors: Error[] = [];
  const tr = new LiveTranscriber({
    credential: cred,
    createSocket: (url) => (sock = new FakeSocket(url)),
    onText: (t) => texts.push(t),
    onError: (e) => errors.push(e),
    openTimeoutMs: 2000,
  });
  return { tr, texts, errors, sock: () => sock };
}

describe('Gemini Live — địa chỉ và tin nhắn', () => {
  it('mã phiên ngắn hạn → v1alpha Constrained ?access_token=; khoá riêng → v1beta ?key=', () => {
    expect(liveUrl({ kind: 'token', token: 'auth_tokens/x1' })).toBe('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=auth_tokens/x1');
    expect(liveUrl({ kind: 'key', key: 'AIzaX' })).toBe('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=AIzaX');
  });

  it('tin mở phiên: mô hình chép lời, đầu ra chữ, bật chép lời đầu vào', () => {
    expect(setupMessage()).toEqual({ setup: { model: `models/${TRANSCRIBE_MODEL}`, generationConfig: { responseModalities: ['TEXT'] }, inputAudioTranscription: {} } });
    expect((setupMessage('models/x') as { setup: { model: string } }).setup.model).toBe('models/x');
  });

  it('âm thanh: base64 PCM 16 kHz; kết thúc: audioStreamEnd', () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    expect(audioMessage(pcm)).toEqual({ realtimeInput: { audio: { data: 'AQIDBA==', mimeType: 'audio/pcm;rate=16000' } } });
    expect(END_MESSAGE).toEqual({ realtimeInput: { audioStreamEnd: true } });
  });

  it('token theo loại từ usageMetadata (âm thanh vào tách khỏi chữ vào)', () => {
    expect(tokensOf({ promptTokenCount: 120, promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 100 }, { modality: 'TEXT', tokenCount: 20 }], responseTokenCount: 15 })).toEqual({
      inText: 20,
      inAudio: 100,
      inOther: 0,
      cached: 0,
      outText: 15,
      outAudio: 0,
    });
    expect(tokensOf(undefined)).toEqual({ inText: 0, inAudio: 0, inOther: 0, cached: 0, outText: 0, outAudio: 0 });
  });
});

describe('LiveTranscriber', () => {
  it('mở phiên: gửi setup khi kết nối, xong khi có setupComplete; chữ về dần; âm thanh chỉ gửi sau khi mở', async () => {
    const h = harness();
    const opening = h.tr.open();
    h.tr.send(new Uint8Array([9, 9])); // chưa mở → bỏ qua
    h.sock().emit('open');
    expect(h.sock().sent[0]).toMatchObject({ setup: { model: `models/${TRANSCRIBE_MODEL}` } });
    h.sock().server({ setupComplete: {} });
    await opening;
    h.tr.send(new Uint8Array([1, 0, 2, 0]));
    expect(h.sock().sent).toHaveLength(2);
    expect(h.sock().sent[1]).toMatchObject({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000' } } });
    h.sock().server({ serverContent: { inputTranscription: { text: 'Xin chào' } } });
    h.sock().server({ serverContent: { inputTranscription: { text: ' các bạn' } }, usageMetadata: { promptTokenCount: 40, promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 40 }] } });
    expect(h.texts.join('')).toBe('Xin chào các bạn');
    expect(h.tr.tokens.inAudio).toBe(40);
  });

  it('finish(): gửi audioStreamEnd, chờ turnComplete rồi đóng', async () => {
    const h = harness({ kind: 'key', key: 'K' });
    const opening = h.tr.open();
    h.sock().emit('open');
    h.sock().server({ setupComplete: {} });
    await opening;
    h.tr.send(new Uint8Array([1, 0]));
    const fin = h.tr.finish({ quietMs: 5000, maxWaitMs: 5000 });
    expect(h.sock().sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
    h.sock().server({ serverContent: { inputTranscription: { text: 'cuối' } } });
    h.sock().server({ serverContent: { turnComplete: true } });
    await fin;
    expect(h.texts).toEqual(['cuối']);
    expect(h.sock().closed?.code).toBe(1000);
  });

  it('máy chủ đóng trước khi mở xong (1008 = mã phiên sai) → open() báo lỗi dễ hiểu; lỗi kết nối cũng vậy', async () => {
    const h = harness();
    const opening = h.tr.open();
    h.sock().emit('close', { code: 1008, reason: 'invalid token' });
    await expect(opening).rejects.toThrow(/từ chối phiên.*invalid token/);
    const h2 = harness();
    const o2 = h2.tr.open();
    h2.sock().emit('error', { message: 'ECONNREFUSED' });
    await expect(o2).rejects.toThrow(/Không kết nối được máy chủ giọng nói: ECONNREFUSED/);
  });

  it('đóng giữa chừng sau khi đã mở → onError; tin rác bị bỏ qua', async () => {
    const h = harness();
    const opening = h.tr.open();
    h.sock().emit('open');
    h.sock().emit('message', { data: 'không phải JSON' });
    h.sock().server({ setupComplete: {} });
    await opening;
    h.sock().emit('close', { code: 1011, reason: 'internal' });
    expect(h.errors[0]?.message).toMatch(/đóng kết nối \(1011\): internal/);
  });

  it('nhận được tin dạng nhị phân (ArrayBuffer / Buffer) như chữ', async () => {
    const h = harness();
    const opening = h.tr.open();
    h.sock().emit('open');
    h.sock().emit('message', { data: new TextEncoder().encode(JSON.stringify({ setupComplete: {} })).buffer });
    await opening;
    h.sock().emit('message', { data: Buffer.from(JSON.stringify({ serverContent: { inputTranscription: { text: 'a' } } })) });
    expect(h.texts).toEqual(['a']);
  });
});
