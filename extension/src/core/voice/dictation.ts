/**
 * (0.7.44) Một lần «nói để nhập»: chọn cách nghe, chạy, dừng — dùng chung cho extension VS Code và CLI.
 *
 *  1. Thu âm ngay trên máy (Windows: PowerShell + waveIn; Linux: arecord/parecord) và chép lời bằng Gemini Live — bằng khoá Gemini riêng của
 *     người dùng nếu có, không thì bằng tài khoản Locaith (mã phiên ngắn hạn của cổng, tính vào hạn mức gói trả phí). Chữ hiện dần khi đang nói.
 *  2. Không được (macOS, tài khoản miễn phí, cổng từ chối, mất mạng tới Google…): trang nhận giọng nói của Chrome/Edge trên máy (miễn phí).
 */

import { BrowserDictation } from './browserBridge';
import { fetchLiveToken, reportVoiceUsage, VoiceGatewayError, type VoiceGatewayDeps } from './gateway';
import { LiveTranscriber, TRANSCRIBE_MODEL, type LiveCredential } from './live';
import { createMicRecorder, nativeMicAvailable, pcmLevel, type MicOptions, type MicRecorder } from './mic';
import type { WsLike } from '../remote/phoenix';

export type DictationMethod = 'native' | 'browser';

export interface DictationState {
  state: 'idle' | 'starting' | 'listening' | 'stopping' | 'error';
  method?: DictationMethod;
  /** Lúc bắt đầu nghe (ms). */
  since?: number;
  /** Độ to hiện tại 0–1 (cách 1). */
  level?: number;
  /** Lỗi (state = error) — câu dùng thẳng cho người dùng. */
  message?: string;
  /** Ghi chú kèm (vì sao dùng trình duyệt, micro im lặng…). */
  note?: string;
  /** Cách 2: địa chỉ trang (để người dùng tự mở nếu trình duyệt không bật lên). */
  url?: string;
}

export interface DictationDeps {
  platform: NodeJS.Platform;
  lang: 'vi' | 'en';
  /** Thư mục ghi tệp thu âm .ps1 (Windows). */
  scriptDir: string;
  geminiKey?: () => Promise<string | undefined> | string | undefined;
  /** Tài khoản Locaith đã đăng nhập → cổng; chưa đăng nhập → undefined. */
  gateway?: () => VoiceGatewayDeps | undefined;
  /** Mở địa chỉ bằng trình duyệt mặc định (vắng = không có cách 2). */
  openBrowser?: (url: string) => Promise<boolean>;
  createSocket: (url: string) => WsLike;
  createMic?: (o: MicOptions & { scriptDir: string; platform?: NodeJS.Platform; lang?: 'vi' | 'en' }) => MicRecorder;
  micAvailable?: boolean;
  maxSeconds?: number;
  log?: (level: 'info' | 'warn' | 'error', msg: string) => void;
}

export interface DictationHandlers {
  onText(delta: string): void;
  onState(s: DictationState): void;
}

const QUIET_LEVEL = 0.002;

function noteText(lang: 'vi' | 'en', key: 'plan' | 'signin' | 'nomic' | 'gateway' | 'silent' | 'browserWait', extra = ''): string {
  const vi = {
    plan: 'Đang dùng nhận giọng nói của trình duyệt (miễn phí). Nói thẳng trong VS Code cần gói Plus/Pro hoặc khoá Gemini riêng.',
    signin: 'Đang dùng nhận giọng nói của trình duyệt (miễn phí). Nói thẳng trong VS Code cần đăng nhập gói Plus/Pro hoặc khoá Gemini riêng.',
    nomic: 'Máy này chưa thu âm trực tiếp được từ extension — đang dùng nhận giọng nói của trình duyệt.',
    gateway: `Đang dùng nhận giọng nói của trình duyệt${extra ? ` (${extra})` : ''}.`,
    silent: 'Micro chưa thu được tiếng — kiểm tra micro mặc định trong Cài đặt Windows → Hệ thống → Âm thanh → Đầu vào.',
    browserWait: 'Đang chờ trang nhận giọng nói mở trong trình duyệt…',
  };
  const en = {
    plan: 'Using the browser’s speech recognition (free). Dictating right inside VS Code needs the Plus or Pro plan, or your own Gemini key.',
    signin: 'Using the browser’s speech recognition (free). Dictating right inside VS Code needs a signed-in Plus or Pro plan, or your own Gemini key.',
    nomic: 'This system cannot record from the extension directly — using the browser’s speech recognition.',
    gateway: `Using the browser’s speech recognition${extra ? ` (${extra})` : ''}.`,
    silent: 'The microphone is not picking up any sound — check the default input device in Windows Settings → System → Sound → Input.',
    browserWait: 'Waiting for the dictation page to open in your browser…',
  };
  return (lang === 'en' ? en : vi)[key];
}

/** Cách nghe trực tiếp có khoá gì: khoá Gemini riêng → dùng luôn; không thì xin mã phiên của cổng Locaith. */
type CredResult = { ok: true; cred: LiveCredential; gateway?: VoiceGatewayDeps } | { ok: false; why: 'plan' | 'signin' | 'gateway'; detail?: string };

export class Dictation {
  private s: DictationState = { state: 'idle' };
  private mic: MicRecorder | null = null;
  private live: LiveTranscriber | null = null;
  private bridge: BrowserDictation | null = null;
  private gw: VoiceGatewayDeps | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private lastLevelAt = 0;
  private loudest = 0;
  private stopping = false;

  constructor(
    private readonly d: DictationDeps,
    private readonly h: DictationHandlers,
  ) {}

  get state(): DictationState {
    return this.s;
  }

  private set(p: DictationState): void {
    this.s = p;
    try {
      this.h.onState(p);
    } catch {
      /* phía giao diện lỗi không làm hỏng phiên */
    }
  }

  async start(): Promise<void> {
    if (this.s.state === 'starting' || this.s.state === 'listening' || this.s.state === 'stopping') return;
    this.stopping = false;
    this.set({ state: 'starting' });
    const canNative = this.d.micAvailable ?? nativeMicAvailable(this.d.platform);
    if (!canNative) return this.startBrowser(noteText(this.d.lang, 'nomic'));
    const c = await this.credential();
    if (!c.ok) {
      const note = c.why === 'plan' ? noteText(this.d.lang, 'plan') : c.why === 'signin' ? noteText(this.d.lang, 'signin') : noteText(this.d.lang, 'gateway', c.detail);
      return this.startBrowser(note, c.why === 'gateway' ? c.detail : undefined);
    }
    this.gw = c.gateway;
    try {
      await this.startNative(c.cred);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.cleanupNative();
      // Micro hỏng thì trình duyệt cũng không cứu được (cùng micro) → báo lỗi. Google/mạng hỏng → thử trình duyệt.
      if (/micro|PowerShell|thu âm|microphone|record/i.test(msg) || !this.d.openBrowser) {
        this.set({ state: 'error', method: 'native', message: msg });
        return;
      }
      this.d.log?.('warn', `Giọng nói: nghe trực tiếp không được (${msg}) → dùng trình duyệt`);
      return this.startBrowser(noteText(this.d.lang, 'gateway', msg.slice(0, 120)));
    }
  }

  private async credential(): Promise<CredResult> {
    let key: string | undefined;
    try {
      key = (await this.d.geminiKey?.())?.trim() || undefined;
    } catch {
      key = undefined;
    }
    if (key) return { ok: true, cred: { kind: 'key', key, model: TRANSCRIBE_MODEL } };
    const gw = this.d.gateway?.();
    if (!gw || !gw.token) return { ok: false, why: 'signin' };
    try {
      const t = await fetchLiveToken(gw, TRANSCRIBE_MODEL);
      return { ok: true, cred: { kind: 'token', token: t.token, model: t.model }, gateway: gw };
    } catch (err) {
      if (err instanceof VoiceGatewayError) {
        if (err.needsPlan) return { ok: false, why: 'plan' };
        if (err.needsSignIn) return { ok: false, why: 'signin' };
        return { ok: false, why: 'gateway', detail: err.message };
      }
      return { ok: false, why: 'gateway', detail: err instanceof Error ? err.message : String(err) };
    }
  }

  private async startNative(cred: LiveCredential): Promise<void> {
    const pending: Uint8Array[] = [];
    let open = false;
    const live = new LiveTranscriber({
      credential: cred,
      createSocket: this.d.createSocket,
      onText: (t) => this.h.onText(t),
      onError: (err) => void this.fail(err),
    });
    this.live = live;
    const make = this.d.createMic ?? createMicRecorder;
    const mic = make({
      scriptDir: this.d.scriptDir,
      platform: this.d.platform,
      lang: this.d.lang,
      maxSeconds: this.d.maxSeconds ?? 300,
      onChunk: (pcm) => {
        if (open) live.send(pcm);
        else if (pending.length < 100) pending.push(pcm);
        this.onLevel(pcmLevel(pcm));
      },
      onError: (err) => void this.fail(err),
    });
    this.mic = mic;
    await Promise.all([live.open(), mic.start()]);
    open = true;
    if (this.stopping) {
      // Đã bấm dừng (hoặc tệp đã hết) trong lúc đang mở: đẩy phần đã thu rồi để stop() chép nốt.
      for (const p of pending.splice(0)) live.send(p);
      return;
    }
    for (const p of pending.splice(0)) live.send(p);
    const since = Date.now();
    this.loudest = 0;
    this.set({ state: 'listening', method: 'native', since, level: 0 });
    this.timer = setTimeout(() => void this.stop(), (this.d.maxSeconds ?? 300) * 1000);
    // Micro im lặng hoàn toàn sau 4 giây: nhắc kiểm tra thiết bị (không dừng — người dùng có thể chưa nói).
    this.watch = setInterval(() => {
      if (this.s.state !== 'listening' || this.s.method !== 'native') return;
      if (Date.now() - since > 4000 && this.loudest < QUIET_LEVEL && !this.s.note) this.set({ ...this.s, note: noteText(this.d.lang, 'silent') });
    }, 1000);
  }

  private onLevel(level: number): void {
    this.loudest = Math.max(this.loudest, level);
    const now = Date.now();
    if (this.s.state !== 'listening' || now - this.lastLevelAt < 120) return;
    this.lastLevelAt = now;
    const note = this.s.note && this.loudest >= QUIET_LEVEL && this.s.note === noteText(this.d.lang, 'silent') ? undefined : this.s.note;
    this.set({ ...this.s, level: Math.min(1, level * 6), note });
  }

  private async startBrowser(note: string, detail?: string): Promise<void> {
    if (!this.d.openBrowser) {
      this.set({ state: 'error', message: detail ?? note });
      return;
    }
    const bridge = new BrowserDictation({
      lang: this.d.lang,
      onText: (t) => this.h.onText(t),
      onEnd: () => {
        if (!this.stopping) void this.stop();
      },
    });
    this.bridge = bridge;
    let url: string;
    try {
      url = await bridge.start();
    } catch (err) {
      this.bridge = null;
      this.set({ state: 'error', method: 'browser', message: err instanceof Error ? err.message : String(err) });
      return;
    }
    const opened = await this.d.openBrowser(url).catch(() => false);
    this.set({ state: 'listening', method: 'browser', since: Date.now(), note: opened ? note : noteText(this.d.lang, 'browserWait'), url });
    this.timer = setTimeout(() => void this.stop(), (this.d.maxSeconds ?? 300) * 1000);
  }

  /** Dừng nghe: chữ còn lại vẫn được đưa vào trước khi xong. */
  async stop(): Promise<void> {
    if (this.stopping || (this.s.state !== 'listening' && this.s.state !== 'starting')) return;
    this.stopping = true;
    const method = this.s.method;
    const since = this.s.since ?? Date.now();
    this.set({ ...this.s, state: 'stopping' });
    this.clearTimers();
    if (this.bridge) {
      const b = this.bridge;
      this.bridge = null;
      await b.stop().catch(() => undefined);
      b.close();
    }
    const mic = this.mic;
    const live = this.live;
    this.mic = null;
    if (mic) await mic.stop().catch(() => undefined);
    if (live) {
      await live.finish().catch(() => undefined);
      this.live = null;
      const gw = this.gw;
      this.gw = undefined;
      if (gw) void reportVoiceUsage(gw, live.tokens, (Date.now() - since) / 1000);
    }
    this.set({ state: 'idle', method });
  }

  /** Huỷ ngay (đóng khung chat, tắt extension). */
  cancel(): void {
    this.stopping = true;
    this.clearTimers();
    this.bridge?.close();
    this.bridge = null;
    this.cleanupNative();
    if (this.s.state !== 'idle') this.set({ state: 'idle', method: this.s.method });
  }

  private async fail(err: Error): Promise<void> {
    if (this.stopping || this.s.state === 'idle' || this.s.state === 'error') return;
    this.d.log?.('warn', `Giọng nói: ${err.message}`);
    this.stopping = true;
    this.clearTimers();
    const method = this.s.method;
    const mic = this.mic;
    this.mic = null;
    await mic?.stop().catch(() => undefined);
    this.live?.shut();
    this.live = null;
    this.set({ state: 'error', method, message: err.message });
  }

  private cleanupNative(): void {
    this.mic?.kill();
    this.mic = null;
    this.live?.shut();
    this.live = null;
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.watch) clearInterval(this.watch);
    this.timer = null;
    this.watch = null;
  }
}
