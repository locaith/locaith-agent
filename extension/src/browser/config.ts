/**
 * Cấu hình của bản trình duyệt. Một đối tượng JSON duy nhất trong chrome.storage.local (`nd.config`), được làm sạch khi đọc
 * (dữ liệu có thể do phiên bản cũ ghi hoặc bị sửa tay): kiểu sai/ngoài khoảng → dùng mặc định.
 */

import { DEFAULT_ENGINE_SETTINGS, type EngineSettings } from '../core/engine/types';
import type { CustomProviderConfig } from '../core/providers/registry';
import { EMPTY_RATING, addDetail, countRatingSend, giveThumb, markSent, sanitizeRating, type RatingPending, type RatingState } from './rating';
import { isAllowedBaseUrl } from '../shared/baseUrl';
import { addPrompt, sanitizeHistory } from '../shared/promptHistory';
import {
  DEFAULT_BROWSER_SETTINGS,
  DEFAULT_UI_SETTINGS,
  PERMISSION_MODES,
  type BrowserSettings,
  type CustomProviderInput,
  type PermissionMode,
  type UiSettings,
} from '../shared/protocol';
import type { KeyValueStore } from './kv';

const KEY = 'nd.config';
/** Trạng thái góp ý 👍/👎 (và hàng chờ gửi) — khoá riêng, xem BrowserConfig.rating(). Tên khoá giữ từ thời dải chấm sao (≤ 0.7.23). */
const RATING_KEY = 'nd.rating';
/** (0.7.4) Lịch sử các tin đã gõ (↑/↓ ở ô nhập) — khoá riêng, xem BrowserConfig.promptHistory(). */
const HISTORY_KEY = 'nd.promptHistory';

interface Stored {
  ui: UiSettings;
  browser: BrowserSettings;
  baseUrls: Record<string, string>;
  customProviders: CustomProviderConfig[];
  lastModel?: { provider: string; model: string };
}

const clamp = (n: unknown, lo: number, hi: number, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d);

const FONTS = ['be-vietnam-pro', 'manrope', 'inter', 'system'] as const;
const CODE_FONTS = ['jetbrains-mono', 'editor'] as const;
const PROVIDER_KINDS = ['openai-chat', 'openai-responses', 'anthropic', 'gemini'] as const;

/** Id của API tuỳ chỉnh: a-z, 0-9, gạch ngang. */
export function slugifyId(label: string): string {
  const s = label
    .normalize('NFD')
    .replace(new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g'), '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || 'custom';
}

export function sanitizeConfig(raw: unknown): Stored {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const ui = (r.ui && typeof r.ui === 'object' ? r.ui : {}) as Record<string, unknown>;
  const br = (r.browser && typeof r.browser === 'object' ? r.browser : {}) as Record<string, unknown>;
  const dU = DEFAULT_UI_SETTINGS;
  const dB = DEFAULT_BROWSER_SETTINGS;

  const baseUrls: Record<string, string> = {};
  if (r.baseUrls && typeof r.baseUrls === 'object' && !Array.isArray(r.baseUrls)) {
    for (const [id, url] of Object.entries(r.baseUrls as Record<string, unknown>)) if (typeof url === 'string' && isAllowedBaseUrl(url)) baseUrls[id] = url.trim();
  }

  const customProviders: CustomProviderConfig[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.customProviders)) {
    for (const c of r.customProviders as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || typeof c.baseUrl !== 'string' || !/^[a-z0-9-]{1,40}$/.test(c.id) || seen.has(c.id) || !isAllowedBaseUrl(c.baseUrl)) continue;
      seen.add(c.id);
      customProviders.push({
        id: c.id,
        label: typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 60) : c.id,
        kind: oneOf(c.kind, PROVIDER_KINDS, 'openai-chat'),
        baseUrl: c.baseUrl.trim(),
        models: Array.isArray(c.models) ? (c.models as unknown[]).filter((m): m is string => typeof m === 'string' && m.trim().length > 0 && m.length < 200).map((m) => m.trim()).slice(0, 50) : [],
        requiresKey: bool(c.requiresKey, false),
        keyUrl: typeof c.keyUrl === 'string' ? c.keyUrl : undefined,
      });
    }
  }

  const lm = r.lastModel as { provider?: unknown; model?: unknown } | undefined;
  return {
    ui: {
      language: oneOf(ui.language, ['vi', 'en'] as const, dU.language),
      fontFamily: oneOf(ui.fontFamily, FONTS, dU.fontFamily),
      fontSize: clamp(ui.fontSize, 12, 20, dU.fontSize),
      lineHeight: clamp(ui.lineHeight, 1.3, 2.2, dU.lineHeight),
      codeFont: oneOf(ui.codeFont, CODE_FONTS, dU.codeFont),
      showThinking: bool(ui.showThinking, dU.showThinking),
      workingCharacters: bool(ui.workingCharacters, dU.workingCharacters),
      htmlOpenIn: oneOf(ui.htmlOpenIn, ['browser', 'vscode'] as const, dU.htmlOpenIn),
      liteMode: bool(ui.liteMode, dU.liteMode),
    },
    browser: {
      defaultMode: oneOf(br.defaultMode, PERMISSION_MODES, dB.defaultMode),
      allowBypass: bool(br.allowBypass, dB.allowBypass),
      summarizer: bool(br.summarizer, dB.summarizer),
      autoCompact: bool(br.autoCompact, dB.autoCompact),
      attachTabContext: bool(br.attachTabContext, dB.attachTabContext),
      presence: bool(br.presence, dB.presence),
      focusTabs: bool(br.focusTabs, dB.focusTabs),
      pinTab: bool(br.pinTab, dB.pinTab),
      customInstructions: typeof br.customInstructions === 'string' ? br.customInstructions.slice(0, 8000) : dB.customInstructions,
    },
    baseUrls,
    customProviders,
    lastModel: lm && typeof lm.provider === 'string' && typeof lm.model === 'string' ? { provider: lm.provider, model: lm.model } : undefined,
  };
}

export class BrowserConfig {
  private data: Stored = sanitizeConfig(undefined);
  private readonly listeners = new Set<() => void>();

  constructor(private readonly kv: KeyValueStore) {
    kv.onChanged((keys) => {
      if (keys.includes(KEY)) void this.load().then(() => this.emit());
    });
  }

  async load(): Promise<void> {
    this.data = sanitizeConfig(await this.kv.get(KEY));
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  onDidChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private async save(): Promise<void> {
    await this.kv.set(KEY, this.data);
    this.emit();
  }

  language(): 'vi' | 'en' {
    return this.data.ui.language;
  }

  ui(): UiSettings {
    return { ...this.data.ui };
  }

  /** Khoá và kiểu giá trị đến từ giao diện nên được kiểm tra lại: sanitize xử lý mọi giá trị sai. */
  async setUi<K extends keyof UiSettings>(key: K, value: UiSettings[K]): Promise<void> {
    if (!(key in DEFAULT_UI_SETTINGS) || typeof value !== typeof DEFAULT_UI_SETTINGS[key]) return;
    this.data = sanitizeConfig({ ...this.data, ui: { ...this.data.ui, [key]: value } });
    await this.save();
  }

  browser(): BrowserSettings {
    return { ...this.data.browser };
  }

  async setBrowser<K extends keyof BrowserSettings>(key: K, value: BrowserSettings[K]): Promise<void> {
    if (!(key in DEFAULT_BROWSER_SETTINGS) || typeof value !== typeof DEFAULT_BROWSER_SETTINGS[key]) return;
    this.data = sanitizeConfig({ ...this.data, browser: { ...this.data.browser, [key]: value } });
    await this.save();
  }

  engine(): EngineSettings {
    const b = this.data.browser;
    // (0.7.4) Không còn thanh «số vòng tối đa»: như Claude Code, không có trần vòng (mặc định của engine); người dùng bấm Dừng khi cần.
    return { ...DEFAULT_ENGINE_SETTINGS, language: this.language(), autoCompact: b.autoCompact, instructionFiles: [] };
  }

  defaultMode(): PermissionMode {
    const b = this.data.browser;
    return b.defaultMode === 'bypass' && !b.allowBypass ? 'default' : b.defaultMode;
  }

  allowBypass(): boolean {
    return this.data.browser.allowBypass;
  }

  summarizerEnabled(): boolean {
    return this.data.browser.summarizer;
  }

  summarizerModel(): string {
    return 'auto';
  }

  eagerInput(): boolean {
    return true;
  }

  baseUrls(): Record<string, string> {
    return { ...this.data.baseUrls };
  }

  async setBaseUrl(providerId: string, url: string): Promise<void> {
    const next = { ...this.data.baseUrls };
    if (url.trim()) next[providerId] = url.trim();
    else delete next[providerId];
    this.data = sanitizeConfig({ ...this.data, baseUrls: next });
    await this.save();
  }

  customProviders(): CustomProviderConfig[] {
    return this.data.customProviders.map((c) => ({ ...c }));
  }

  async setCustomProviders(list: CustomProviderConfig[]): Promise<void> {
    this.data = sanitizeConfig({ ...this.data, customProviders: list });
    await this.save();
  }

  /** Thêm API tuỳ chỉnh từ biểu mẫu trong giao diện. Trả id, hoặc lỗi (tiếng Việt) nếu dữ liệu không hợp lệ. */
  async addCustomProvider(input: CustomProviderInput, builtinIds: ReadonlySet<string>): Promise<{ id: string } | { error: string }> {
    const label = (input.label ?? '').trim();
    const baseUrl = (input.baseUrl ?? '').trim();
    if (!label) return { error: 'Hãy đặt tên cho API.' };
    if (!isAllowedBaseUrl(baseUrl)) return { error: 'URL không hợp lệ: cần https (http chỉ cho localhost / mạng nội bộ), không kèm tên đăng nhập.' };
    const taken = new Set([...builtinIds, ...this.data.customProviders.map((c) => c.id)]);
    let id = slugifyId(label);
    for (let n = 2; taken.has(id); n++) id = `${slugifyId(label)}-${n}`.slice(0, 40);
    const models = (input.models ?? '')
      .split(/[\n,;]+/)
      .map((m) => m.trim())
      .filter(Boolean);
    await this.setCustomProviders([
      ...this.data.customProviders,
      { id, label, kind: oneOf(input.kind, PROVIDER_KINDS, 'openai-chat'), baseUrl, models, requiresKey: input.requiresKey ?? !!input.apiKey },
    ]);
    return { id };
  }

  lastModel(): { provider: string; model: string } | undefined {
    return this.data.lastModel ? { ...this.data.lastModel } : undefined;
  }

  async setLastModel(provider: string, model: string): Promise<void> {
    this.data = { ...this.data, lastModel: { provider, model } };
    await this.save();
  }

  // ── Góp ý cho Locaith: 👍/👎 dưới mỗi câu trả lời (0.7.24) ──────────────────────
  // Khoá riêng, KHÔNG nằm trong `nd.config`: đổi cấu hình (hoặc cấu hình hỏng) không được làm mất góp ý đang chờ gửi
  // hay trạng thái các nút đã chấm. Ghi TUẦN TỰ: hai lần chấm liền tay (hai câu trả lời khác nhau) không được ghi đè nhau.

  private ratingCache: RatingState = { ...EMPTY_RATING };
  private ratingLoaded = false;
  private ratingChain: Promise<unknown> = Promise.resolve();

  async rating(): Promise<RatingState> {
    await this.ratingChain; // đọc SAU các lần ghi đang chạy (chuỗi này không bao giờ bị từ chối)
    return { ...(await this.loadRating()) };
  }

  private async loadRating(): Promise<RatingState> {
    if (!this.ratingLoaded) {
      this.ratingCache = sanitizeRating(await this.kv.get(RATING_KEY));
      this.ratingLoaded = true;
    }
    return this.ratingCache;
  }

  /** Đổi trạng thái theo hàm thuần `fn`, lần lượt sau các lần đổi khác; không đổi gì thì không ghi. Trả về trạng thái mới. */
  private updateRating(fn: (s: RatingState) => RatingState): Promise<RatingState> {
    const run = this.ratingChain.then(async () => {
      const cur = await this.loadRating();
      const next = fn(cur);
      if (next !== cur) {
        this.ratingCache = next;
        await this.kv.set(RATING_KEY, next);
      }
      return { ...next };
    });
    this.ratingChain = run.catch(() => undefined);
    return run;
  }

  /** Ghi nhận một tin người dùng gửi (chỉ tin thật) — số này đi kèm góp ý. */
  async countSend(): Promise<RatingState> {
    return this.updateRating(countRatingSend);
  }

  /** Người dùng chạm 👍/👎 dưới câu trả lời `id`: nhớ ngay và xếp hàng gửi về Locaith (chạm lại đúng nút cũ thì không đổi gì). */
  async giveThumb(id: string, thumb: 'up' | 'down', model?: string): Promise<RatingState> {
    return this.updateRating((s) => giveThumb(s, id, thumb, model));
  }

  /** Góp ý chi tiết (tuỳ chọn) cho câu trả lời đã chấm: lý do sau 👎 và/hoặc vài chữ. */
  async addFeedbackDetail(id: string, detail: { reason?: unknown; text?: unknown }, model?: string): Promise<RatingState> {
    return this.updateRating((s) => addDetail(s, id, detail, model));
  }

  /** Đã gửi xong (hoặc máy chủ từ chối hẳn) mục `item` của hàng chờ. */
  async markRatingSent(item: Pick<RatingPending, 'kind' | 'at'>): Promise<RatingState> {
    return this.updateRating((s) => markSent(s, item));
  }

  // ── (0.7.4) Lịch sử các tin đã gõ — phím ↑/↓ ở ô nhập ─────────────────────────
  // Khoá riêng (như đánh giá): đổi/hỏng cấu hình không làm mất lịch sử. Ghi tuần tự để hai tin gửi sát nhau không ghi đè nhau.

  private historyChain: Promise<void> = Promise.resolve();

  async promptHistory(): Promise<readonly string[]> {
    await this.historyChain; // chờ các lần ghi đang chạy (chuỗi này không bao giờ bị từ chối)
    return sanitizeHistory(await this.kv.get(HISTORY_KEY));
  }

  /** Ghi nhớ một tin vừa gửi (kể cả lệnh gạch chéo). Tin rỗng/quá dài/trùng tin mới nhất thì thôi. Không bao giờ ném lỗi. */
  addPromptHistory(text: unknown): Promise<void> {
    if (typeof text !== 'string') return this.historyChain;
    this.historyChain = this.historyChain
      .then(async () => {
        const cur = sanitizeHistory(await this.kv.get(HISTORY_KEY));
        const next = addPrompt(cur, text);
        if (next !== cur) await this.kv.set(HISTORY_KEY, [...next]);
      })
      .catch(() => undefined);
    return this.historyChain;
  }
}
