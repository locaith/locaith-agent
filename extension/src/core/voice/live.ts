/**
 * (0.7.44) Nhận giọng nói thành chữ bằng Gemini Live (mô hình chép lời `gemini-3.5-transcribe-live`, cùng mô hình Locaith Orb dùng để ghi
 * biên bản cuộc họp tiếng Việt). Âm thanh PCM 16 kHz, mono, 16 bit đi thẳng từ máy người dùng tới Google qua WebSocket; chữ chép được trả
 * về dần (`serverContent.inputTranscription.text`) để ô nhập hiện chữ ngay khi đang nói.
 *
 * Hai cách vào:
 *  - mã phiên ngắn hạn do cổng Locaith cấp (`POST …/voice/live-token`, tính vào hạn mức gói) → `BidiGenerateContentConstrained?access_token=`
 *    (v1alpha — đúng như SDK @google/genai làm với `auth_tokens/…`);
 *  - khoá Gemini của chính người dùng → `BidiGenerateContent?key=` (v1beta).
 *
 * Không phụ thuộc VS Code: dùng chung cho extension và CLI. `createSocket` tiêm được (kiểm thử dùng ổ cắm giả).
 */

import type { WsLike } from '../remote/phoenix';

export const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe-live';
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage';

export type LiveCredential = { kind: 'token'; token: string; model?: string } | { kind: 'key'; key: string; model?: string };

/** Địa chỉ WebSocket theo loại khoá (khớp SDK @google/genai: mã phiên ngắn hạn chỉ chạy ở v1alpha, phương thức «Constrained»). */
export function liveUrl(cred: LiveCredential): string {
  return cred.kind === 'token'
    ? `${WS_BASE}.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${cred.token}`
    : `${WS_BASE}.v1beta.GenerativeService.BidiGenerateContent?key=${cred.key}`;
}

/** Tin mở phiên: chỉ chép lời người nói (đầu ra dạng chữ, mô hình không cần trả lời gì). */
export function setupMessage(model: string = TRANSCRIBE_MODEL): Record<string, unknown> {
  const m = model.startsWith('models/') ? model : `models/${model}`;
  return { setup: { model: m, generationConfig: { responseModalities: ['TEXT'] }, inputAudioTranscription: {} } };
}

/** Một khúc âm thanh PCM 16 kHz mono 16 bit (little-endian). */
export function audioMessage(pcm: Uint8Array): Record<string, unknown> {
  return { realtimeInput: { audio: { data: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'), mimeType: 'audio/pcm;rate=16000' } } };
}

export const END_MESSAGE = { realtimeInput: { audioStreamEnd: true } };

/** Token theo loại của MỘT lượt (usageMetadata của Google) — cùng cách Locaith Orb báo cho cổng (meter.js tokensOf). */
export interface VoiceTokens {
  inText: number;
  inAudio: number;
  inOther: number;
  cached: number;
  outText: number;
  outAudio: number;
}

export function tokensOf(u: unknown): VoiceTokens {
  const x = (u ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const sum = (details: unknown, re: RegExp): number =>
    Array.isArray(details) ? details.filter((d) => re.test(String((d as { modality?: unknown })?.modality ?? ''))).reduce((n, d) => n + num((d as { tokenCount?: unknown }).tokenCount), 0) : 0;
  const prompt = num(x.promptTokenCount);
  const inAudio = sum(x.promptTokensDetails, /AUDIO/i);
  const inOther = sum(x.promptTokensDetails, /IMAGE|VIDEO|DOCUMENT/i);
  const response = num(x.responseTokenCount);
  // Không có chi tiết thì coi phần trả lời là chữ (mô hình chép lời chỉ trả chữ).
  const outAudio = Array.isArray(x.responseTokensDetails) ? sum(x.responseTokensDetails, /AUDIO/i) : 0;
  return {
    inText: Math.max(0, prompt - inAudio - inOther) + num(x.toolUsePromptTokenCount),
    inAudio,
    inOther,
    cached: num(x.cachedContentTokenCount),
    outText: Math.max(0, response - outAudio) + num(x.thoughtsTokenCount),
    outAudio,
  };
}

export const NO_TOKENS: VoiceTokens = { inText: 0, inAudio: 0, inOther: 0, cached: 0, outText: 0, outAudio: 0 };

export function addTokens(a: VoiceTokens, b: VoiceTokens): VoiceTokens {
  return { inText: a.inText + b.inText, inAudio: a.inAudio + b.inAudio, inOther: a.inOther + b.inOther, cached: a.cached + b.cached, outText: a.outText + b.outText, outAudio: a.outAudio + b.outAudio };
}

export interface LiveTranscriberOptions {
  credential: LiveCredential;
  createSocket: (url: string) => WsLike;
  /** Từng đoạn chữ mới chép được (nối tiếp nhau). */
  onText(delta: string): void;
  /** Lỗi sau khi đã mở (mất kết nối, máy chủ đóng phiên…). */
  onError?(err: Error): void;
  /** Hết thời gian chờ mở phiên (ms). */
  openTimeoutMs?: number;
}

/** Lý do máy chủ đóng phiên → câu dễ hiểu (mã 1008 = khoá/mã phiên sai hoặc hết hạn). */
function closeError(code?: number, reason?: string): Error {
  const r = String(reason ?? '').trim();
  return new Error(code === 1008 ? `Máy chủ giọng nói từ chối phiên (${r || 'khoá hoặc mã phiên không hợp lệ / đã hết hạn'})` : `Máy chủ giọng nói đóng kết nối${code ? ` (${code})` : ''}${r ? `: ${r}` : ''}`);
}

/**
 * Một phiên chép lời. `open()` → gửi tin mở phiên, chờ `setupComplete`; `send(pcm)` nhiều lần; `finish()` báo hết âm thanh, chờ chữ cuối
 * (tới `turnComplete` hoặc một quãng yên lặng) rồi đóng. `tokens` = tổng token Google tính cho phiên (để báo cổng Locaith).
 */
export class LiveTranscriber {
  tokens: VoiceTokens = { ...NO_TOKENS };
  private ws: WsLike | null = null;
  private opened = false;
  private closed = false;
  private lastTextAt = 0;
  private turnDone: (() => void) | null = null;
  private sentAudio = false;

  constructor(private readonly o: LiveTranscriberOptions) {}

  open(): Promise<void> {
    const timeoutMs = this.o.openTimeoutMs ?? 12_000;
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) {
          if (!this.closed) this.o.onError?.(err);
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.shut();
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error('Quá thời gian mở phiên nhận giọng nói')), timeoutMs);
      let ws: WsLike;
      try {
        ws = this.o.createSocket(liveUrl(this.o.credential));
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      this.ws = ws;
      ws.addEventListener('open', () => {
        try {
          ws.send(JSON.stringify(setupMessage(this.o.credential.model ?? TRANSCRIBE_MODEL)));
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      });
      ws.addEventListener('message', (ev) => {
        const msg = parseMessage(ev.data);
        if (!msg) return;
        if (msg.setupComplete !== undefined && !this.opened) {
          this.opened = true;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        }
        this.onServerMessage(msg);
      });
      ws.addEventListener('error', (ev) => {
        const m = typeof ev.message === 'string' && ev.message ? ev.message : ev.error instanceof Error ? ev.error.message : 'lỗi kết nối';
        fail(new Error(`Không kết nối được máy chủ giọng nói: ${m}`));
      });
      ws.addEventListener('close', (ev) => {
        const wasClosing = this.closed;
        this.closed = true;
        this.turnDone?.();
        if (wasClosing) return;
        const err = closeError(ev.code, ev.reason);
        if (!settled) fail(err);
        else this.o.onError?.(err); // máy chủ tự đóng giữa chừng
      });
    });
  }

  private onServerMessage(msg: Record<string, unknown>): void {
    const sc = msg.serverContent as { inputTranscription?: { text?: unknown }; turnComplete?: unknown } | undefined;
    const text = sc?.inputTranscription?.text;
    if (typeof text === 'string' && text) {
      this.lastTextAt = Date.now();
      try {
        this.o.onText(text);
      } catch {
        /* lỗi ở phía nhận chữ không được làm đứt phiên */
      }
    }
    if (msg.usageMetadata) this.tokens = addTokens(this.tokens, tokensOf(msg.usageMetadata));
    if (sc?.turnComplete && this.sentAudio) this.turnDone?.();
    if (msg.goAway) this.o.onError?.(new Error('Máy chủ giọng nói sắp đóng phiên'));
  }

  /** Gửi một khúc âm thanh (bỏ qua khi phiên chưa mở hoặc đã đóng). */
  send(pcm: Uint8Array): void {
    if (!this.opened || this.closed || !this.ws || pcm.byteLength === 0) return;
    try {
      this.ws.send(JSON.stringify(audioMessage(pcm)));
      this.sentAudio = true;
    } catch (err) {
      this.o.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Hết âm thanh: báo máy chủ, chờ chữ cuối — tới khi có `turnComplete`, hoặc đã yên `quietMs` kể từ đoạn chữ cuối, tối đa `maxWaitMs` — rồi đóng.
   */
  async finish(o: { quietMs?: number; maxWaitMs?: number } = {}): Promise<void> {
    if (!this.ws || this.closed) return this.shut();
    const quietMs = o.quietMs ?? 1200;
    const maxWaitMs = o.maxWaitMs ?? 4000;
    try {
      this.ws.send(JSON.stringify(END_MESSAGE));
    } catch {
      return this.shut();
    }
    const started = Date.now();
    await new Promise<void>((resolve) => {
      let done = false;
      const end = () => {
        if (done) return;
        done = true;
        clearInterval(tick);
        this.turnDone = null;
        resolve();
      };
      this.turnDone = end;
      const tick = setInterval(() => {
        const now = Date.now();
        const quietFor = now - Math.max(this.lastTextAt, started);
        if (this.closed || now - started >= maxWaitMs || quietFor >= quietMs) end();
      }, 100);
    });
    this.shut();
  }

  /** Đóng ngay (huỷ), không chờ chữ cuối. */
  shut(): void {
    const ws = this.ws;
    this.closed = true;
    this.ws = null;
    if (!ws) return;
    try {
      ws.close(1000, 'done');
    } catch {
      /* đã đóng */
    }
  }
}

function parseMessage(data: unknown): Record<string, unknown> | null {
  try {
    let text: string;
    if (typeof data === 'string') text = data;
    else if (data instanceof ArrayBuffer) text = new TextDecoder().decode(new Uint8Array(data));
    else if (ArrayBuffer.isView(data)) text = new TextDecoder().decode(data as Uint8Array);
    else if (data && typeof (data as { toString?: unknown }).toString === 'function') text = String(data);
    else return null;
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
