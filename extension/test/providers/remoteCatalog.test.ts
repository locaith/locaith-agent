import { describe, expect, it, vi } from 'vitest';
import { ModelCatalog, fingerprint } from '../../src/core/providers/catalog';
import { knownContextWindow } from '../../src/core/providers/presets';
import { ProviderRegistry } from '../../src/core/providers/registry';
import { mergeRemoteModels, parseRemoteCatalog } from '../../src/core/providers/remoteCatalog';
import { ProviderError, type LLMProvider, type ModelInfo } from '../../src/core/types';

/**
 * (0.4.13) Model mới tự hiện ra mà không cần bản phát hành mới:
 *  - danh mục từ xa (locaith.ai/cli/models.json) bổ sung danh sách dựng sẵn — kiểm chặt từng trường, không bao giờ là mã;
 *  - danh sách thật lưu xuống đĩa được nạp lại (seed) — lần mở sau dùng ngay;
 *  - không hỏi được hãng thì nói rõ VÌ SAO (khoá bị từ chối…), không im lặng hiện danh sách cũ.
 */

const m = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ id, label: id, ...extra });

function fakeProvider(fetchModels: (signal?: AbortSignal) => Promise<ModelInfo[]>, id = 'p'): LLMProvider {
  return {
    id,
    label: id,
    kind: 'openai-chat',
    flavor: 'generic',
    capabilities: { reasoning: 'none', parallelTools: true, vision: false, toolArgStreaming: 'incremental' },
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error('không dùng');
    },
    complete: async () => '',
    fetchModels,
    ping: async () => undefined,
  };
}

describe('parseRemoteCatalog — chỉ là dữ liệu, kiểm chặt', () => {
  it('nhận đúng dạng, bỏ mục sai riêng lẻ, bỏ nhà cung cấp lạ', () => {
    const cat = parseRemoteCatalog({
      version: 1,
      updated: '2026-12-16',
      providers: {
        anthropic: [
          { id: 'claude-fable-5-3', label: 'Claude Fable 5.3', tier: 'top', contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: true, vision: true },
          { id: 'bad id with spaces' },
          { id: 'claude-x', contextWindow: 'lớn', tier: 'siêu', label: 'a'.repeat(200) },
          { id: 'claude-fable-5-3' }, // trùng
          { id: 'claude-old', hidden: true },
        ],
        'evil-provider': [{ id: 'x' }],
        openai: 'không phải mảng',
      },
    });
    expect(cat).not.toBeNull();
    expect(Object.keys(cat!.providers)).toEqual(['anthropic']);
    expect(cat!.providers.anthropic!.map((x) => x.id)).toEqual(['claude-fable-5-3', 'claude-x', 'claude-old']);
    expect(cat!.providers.anthropic![1]).toEqual({ id: 'claude-x' }); // trường sai bị bỏ, id còn
    expect(cat!.updated).toBe('2026-12-16');
  });

  it('sai phiên bản / sai dạng → null; ký tự điều khiển, khoảng số vô lý bị loại', () => {
    expect(parseRemoteCatalog(null)).toBeNull();
    expect(parseRemoteCatalog({ version: 2, providers: {} })).toBeNull();
    expect(parseRemoteCatalog({ version: 1 })).toBeNull();
    const cat = parseRemoteCatalog({ version: 1, providers: { gemini: [{ id: 'gemini-9', label: 'x\u0007y', contextWindow: 10, maxOutputTokens: 1e12 }] } });
    expect(cat!.providers.gemini).toEqual([{ id: 'gemini-9' }]);
  });
});

describe('mergeRemoteModels', () => {
  const builtin = [m('claude-fable-5-2', { label: 'Claude Fable 5.2', tier: 'top', contextWindow: 1_000_000 }), m('claude-opus-5-5', { label: 'Claude Opus 5.5' }), m('claude-old')];
  it('mục từ xa đứng trước (mới nhất trước), thông số từ xa thắng, `hidden` bị bỏ, phần dựng sẵn còn lại giữ sau', () => {
    const out = mergeRemoteModels(builtin, [
      { id: 'claude-fable-5-3', label: 'Claude Fable 5.3', contextWindow: 2_000_000 },
      { id: 'claude-opus-5-5', maxOutputTokens: 200_000 },
      { id: 'claude-old', hidden: true },
    ]);
    expect(out.map((x) => x.id)).toEqual(['claude-fable-5-3', 'claude-opus-5-5', 'claude-fable-5-2']);
    expect(out[0]).toMatchObject({ label: 'Claude Fable 5.3', contextWindow: 2_000_000 });
    expect(out[1]).toMatchObject({ label: 'Claude Opus 5.5', maxOutputTokens: 200_000 });
  });
  it('không có danh mục từ xa → y nguyên danh sách dựng sẵn', () => {
    expect(mergeRemoteModels(builtin, undefined)).toEqual(builtin);
  });
});

describe('ProviderRegistry.applyRemoteCatalog', () => {
  it('model mới của hãng có nhãn + cửa sổ ngữ cảnh ngay trong danh sách dự phòng; giữ qua reconfigure; null → về dựng sẵn', () => {
    const reg = new ProviderRegistry({ resolveApiKey: async () => undefined, env: {} });
    reg.applyRemoteCatalog(parseRemoteCatalog({ version: 1, providers: { openai: [{ id: 'gpt-7-nova', label: 'GPT-7 Nova', contextWindow: 2_000_000, tier: 'top' }] } }));
    const fb = reg.catalog.fallbackOf('openai');
    expect(fb[0]).toMatchObject({ id: 'gpt-7-nova', label: 'GPT-7 Nova', contextWindow: 2_000_000 });
    reg.reconfigure({});
    expect(reg.catalog.fallbackOf('openai')[0].id).toBe('gpt-7-nova');
    reg.applyRemoteCatalog(null);
    expect(reg.catalog.fallbackOf('openai').some((x) => x.id === 'gpt-7-nova')).toBe(false);
  });
});

describe('ModelCatalog — nạp lại từ đĩa, lý do lỗi, cập nhật dự phòng', () => {
  it('seed: dùng ngay danh sách đã lưu (peek), list() trong hạn TTL không gọi mạng; khoá khác → bỏ bản lưu, hỏi lại', async () => {
    let now = 10_000_000;
    const fetchModels = vi.fn(async () => [m('live-new')]);
    const catalog = new ModelCatalog({ now: () => now });
    const state = { key: 'k1' };
    catalog.register({ provider: fakeProvider(fetchModels), getApiKey: async () => state.key, fallback: [m('fb')] });
    expect(catalog.seed('p', { fp: fingerprint('k1'), fetchedAt: now - 60_000, models: [m('saved-1', { contextWindow: 1_000_000 })] })).toBe(true);
    expect(catalog.peek('p')?.models.map((x) => x.id)).toEqual(['saved-1']);
    expect((await catalog.list('p')).models.map((x) => x.id)).toEqual(['saved-1']);
    expect(fetchModels).not.toHaveBeenCalled();
    state.key = 'k2';
    expect((await catalog.list('p')).models.map((x) => x.id)).toEqual(['live-new']);
    expect(fetchModels).toHaveBeenCalledTimes(1);
    // đã có danh sách trong bộ nhớ thì không seed đè
    expect(catalog.seed('p', { fp: 'x', fetchedAt: now, models: [m('z')] })).toBe(false);
    now += 1;
  });

  it('onLive nhận danh sách THÔ + dấu vân khoá (không phải khoá) sau mỗi lần lấy thật thành công', async () => {
    const onLive = vi.fn();
    const catalog = new ModelCatalog({ onLive });
    catalog.register({ provider: fakeProvider(async () => [m('a', { contextWindow: 5000 })]), getApiKey: async () => 'secret-key-123', fallback: [] });
    await catalog.list('p');
    expect(onLive).toHaveBeenCalledTimes(1);
    const [id, rec] = onLive.mock.calls[0];
    expect(id).toBe('p');
    expect(rec.fp).toBe(fingerprint('secret-key-123'));
    expect(JSON.stringify(rec)).not.toContain('secret-key-123');
    expect(rec.models).toEqual([m('a', { contextWindow: 5000 })]);
  });

  it('khoá bị từ chối → errorKind "auth" (giao diện nói rõ, không im lặng); mất mạng → "network"', async () => {
    const auth = new ModelCatalog();
    auth.register({ provider: fakeProvider(async () => Promise.reject(new ProviderError('Khóa API không hợp lệ', { kind: 'auth', status: 401, providerId: 'p' }))), getApiKey: async () => 'k', fallback: [m('fb')] });
    const r = await auth.list('p');
    expect(r).toMatchObject({ source: 'fallback', errorKind: 'auth' });
    expect(auth.peek('p')?.errorKind).toBe('auth');
    const net = new ModelCatalog();
    net.register({ provider: fakeProvider(async () => Promise.reject(new ProviderError('mất mạng', { kind: 'network', providerId: 'p' }))), getApiKey: async () => 'k', fallback: [m('fb')] });
    expect((await net.list('p')).errorKind).toBe('network');
  });

  it('setFallback: danh sách thật đã đệm được bổ sung thông số mới ngay lần đọc kế, không gọi mạng lại', async () => {
    const fetchModels = vi.fn(async () => [m('gpt-7-nova')]);
    const catalog = new ModelCatalog();
    catalog.register({ provider: fakeProvider(fetchModels), getApiKey: async () => 'k', fallback: [] });
    expect((await catalog.list('p')).models[0].contextWindow).toBeUndefined();
    catalog.setFallback('p', [m('gpt-7-nova', { label: 'GPT-7 Nova', contextWindow: 2_000_000 })]);
    expect((await catalog.list('p')).models[0]).toMatchObject({ label: 'GPT-7 Nova', contextWindow: 2_000_000 });
    expect(fetchModels).toHaveBeenCalledTimes(1);
  });
});

describe('knownContextWindow — họ model mới không bị coi là 128K', () => {
  it('Claude 5+, GPT-6+, Gemini 3+ → cửa sổ lớn; họ cũ / lạ → không đoán', () => {
    expect(knownContextWindow('claude-fable-5-3')).toBe(1_000_000);
    expect(knownContextWindow('claude-sonnet-6')).toBe(1_000_000);
    expect(knownContextWindow('gpt-6.2-sol')).toBe(1_050_000);
    expect(knownContextWindow('gemini-4.1-flash')).toBe(1_000_000);
    expect(knownContextWindow('locaith-v5-si')).toBe(1_000_000);
    expect(knownContextWindow('claude-3-5-sonnet-20241022')).toBeUndefined();
    expect(knownContextWindow('gpt-4o')).toBeUndefined();
    expect(knownContextWindow('qwen3-coder')).toBeUndefined();
  });
});
