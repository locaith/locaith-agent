/**
 * (0.7.44) Giọng nói trên gói Locaith: cổng Locaith cấp một mã phiên Gemini Live ngắn hạn (`POST …/api/llm/v1/voice/live-token`) và nhận
 * báo cáo token đã dùng (`POST …/voice/usage`) — tính vào CÙNG hạn mức 5 giờ / tuần với mô hình Locaith (máy chủ: locaith_llm/voice.py).
 * Âm thanh không đi qua máy chủ Locaith: máy người dùng nói chuyện thẳng với Google bằng mã phiên đó.
 *
 * Tài khoản miễn phí bị từ chối 402 `locaith_quota` với `reason: voice_needs_plan` → nơi gọi chuyển sang cách miễn phí (nhận giọng của trình duyệt).
 */

import { TRANSCRIBE_MODEL, type VoiceTokens } from './live';

export interface VoiceGatewayDeps {
  /** Gốc cổng Locaith, ví dụ https://studio-api.locaith.com/api/llm/v1 */
  baseUrl: string;
  /** Token thiết bị của tài khoản Locaith (không bao giờ in ra). */
  token: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface LiveToken {
  token: string;
  model: string;
  expireTime?: string;
  minutesLeft?: number | null;
}

export class VoiceGatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'VoiceGatewayError';
  }
  /** Tài khoản miễn phí (hoặc hết gói): giọng nói bằng tài khoản Locaith cần gói trả phí. */
  get needsPlan(): boolean {
    return this.reason === 'voice_needs_plan' || (this.status === 402 && this.code === 'locaith_quota' && !this.reason);
  }
  get needsSignIn(): boolean {
    return this.status === 401 || this.code === 'no_token' || this.code === 'locaith_unauthorized';
  }
  /** Cổng tắt giọng nói / không có máy chủ AI: dùng cách khác thay vì báo lỗi cứng. */
  get unavailable(): boolean {
    return this.status === 503 || this.status === 404;
  }
}

function errorOf(status: number, body: unknown): VoiceGatewayError {
  const b = (body ?? {}) as { error?: unknown; detail?: unknown };
  const e = (typeof b.error === 'object' && b.error ? b.error : typeof b.detail === 'object' && b.detail ? b.detail : {}) as Record<string, unknown>;
  const code = typeof e.code === 'string' ? e.code : typeof e.type === 'string' ? e.type : `http_${status}`;
  const message = typeof e.message === 'string' && e.message.trim() ? e.message.trim() : typeof b.detail === 'string' ? b.detail : `HTTP ${status}`;
  const reason = typeof e.reason === 'string' ? e.reason : typeof (b as { reason?: unknown }).reason === 'string' ? String((b as { reason?: unknown }).reason) : undefined;
  return new VoiceGatewayError(status, code, message.slice(0, 400), reason);
}

async function call(d: VoiceGatewayDeps, path: string, body: unknown): Promise<unknown> {
  if (!d.token) throw new VoiceGatewayError(401, 'no_token', 'Chưa đăng nhập tài khoản Locaith.');
  const f = d.fetch ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? 20_000);
  try {
    const res = await f(`${d.baseUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${d.token}`, accept: 'application/json', 'content-type': 'application/json', ...(d.headers ?? {}) },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) throw errorOf(res.status, json);
    return json;
  } catch (err) {
    if (err instanceof VoiceGatewayError) throw err;
    const aborted = (err as { name?: string })?.name === 'AbortError';
    throw new VoiceGatewayError(0, aborted ? 'timeout' : 'network', aborted ? 'Cổng Locaith không trả lời kịp.' : `Không kết nối được cổng Locaith: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Xin mã phiên Gemini Live cho mô hình chép lời (mặc định `gemini-3.5-transcribe-live`). */
export async function fetchLiveToken(d: VoiceGatewayDeps, model: string = TRANSCRIBE_MODEL): Promise<LiveToken> {
  const j = (await call(d, '/voice/live-token', { model })) as { token?: unknown; model?: unknown; expireTime?: unknown; minutes_left?: unknown } | null;
  const token = typeof j?.token === 'string' ? j.token : '';
  if (!token) throw new VoiceGatewayError(502, 'no_token_in_reply', 'Cổng Locaith không trả mã phiên giọng nói.');
  return {
    token,
    model: typeof j?.model === 'string' && j.model ? j.model : model,
    expireTime: typeof j?.expireTime === 'string' ? j.expireTime : undefined,
    minutesLeft: typeof j?.minutes_left === 'number' ? j.minutes_left : null,
  };
}

/** Báo cáo một phiên (token theo loại + số giây). Lỗi không ném ra: báo cáo hỏng không được làm hỏng việc nhập. */
export async function reportVoiceUsage(d: VoiceGatewayDeps, t: VoiceTokens, seconds: number): Promise<boolean> {
  try {
    await call(d, '/voice/usage', {
      inText: Math.round(t.inText),
      inAudio: Math.round(t.inAudio),
      inOther: Math.round(t.inOther),
      cached: Math.round(t.cached),
      outText: Math.round(t.outText),
      outAudio: Math.round(t.outAudio),
      seconds: Math.max(0, Math.round(seconds)),
      turns: 1,
    });
    return true;
  } catch {
    return false;
  }
}
