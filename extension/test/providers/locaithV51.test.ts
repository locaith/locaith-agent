/**
 * (0.7.33 / CLI 0.4.14) Locaith-v5.1-flash và Locaith-v5.1-SI (16/12/2026).
 *
 * Cổng vẫn phục vụ hai id v5 (bản cũ của ứng dụng gọi đúng tên) và GET /models liệt kê cả bốn: v5.1 trước (`created` mới hơn), mục v5 có
 * `superseded_by`. Bản này: v5.1 mặc định; mục v5 không hiện để chọn; lựa chọn đã lưu chuyển sang bản thay thế CÙNG BẬC — người dùng
 * SI không bao giờ bị đẩy xuống flash; cổng cũ (chưa có v5.1) thì giữ nguyên lựa chọn, không nhảy sang model khác.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ModelCatalog, successorIn, visibleModels } from '../../src/core/providers/catalog';
import { resetParamMemory } from '../../src/core/providers/http';
import { LOCAITH_LEGACY_MODELS, LOCAITH_MODEL_FLASH, LOCAITH_MODEL_SI } from '../../src/core/providers/locaithGateway';
import { presetById } from '../../src/core/providers/presets';
import { ProviderRegistry, type AccountProviderHooks, type ProviderRegistryOptions } from '../../src/core/providers/registry';
import { ProviderService } from '../../src/core/providers/service';
import type { LLMProvider, ModelInfo } from '../../src/core/types';
import {
  LOCAITH_NEWS_UNTIL,
  LOCAITH_V51_RELEASED_AT,
  NEW_MODEL_DAYS,
  isNewLocaithModel,
  locaithNewsActive,
  upgradeLocaithModel,
} from '../../src/shared/locaithModels';
import { MockServer } from '../helpers/mockServer';

const DAY = 86_400_000;

describe('hằng số và nhãn «Mới»', () => {
  it('thế hệ hiện tại là v5.1; bảng thế hệ trước giữ đúng bậc', () => {
    expect([LOCAITH_MODEL_FLASH, LOCAITH_MODEL_SI]).toEqual(['locaith-v5.1-flash', 'locaith-v5.1-si']);
    expect(LOCAITH_LEGACY_MODELS).toEqual({ 'locaith-v5-flash': 'locaith-v5.1-flash', 'locaith-v5-si': 'locaith-v5.1-si' });
    expect(upgradeLocaithModel('locaith-v5-si')).toBe('locaith-v5.1-si');
    expect(upgradeLocaithModel('claude-opus-5-5')).toBe('claude-opus-5-5');
    // 00:00 ngày 16/12/2026 giờ Việt Nam
    expect(new Date(LOCAITH_V51_RELEASED_AT + 7 * 3_600_000).toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  it('«Mới» chỉ cho model Locaith có ngày ra mắt, trong ~45 ngày; không biết ngày thì không gắn', () => {
    const m = { id: 'locaith-v5.1-flash', createdAt: LOCAITH_V51_RELEASED_AT };
    expect(isNewLocaithModel(m, LOCAITH_V51_RELEASED_AT + DAY)).toBe(true);
    expect(isNewLocaithModel(m, LOCAITH_V51_RELEASED_AT - 3_600_000)).toBe(true); // đồng hồ máy lệch vài giờ
    expect(isNewLocaithModel(m, LOCAITH_V51_RELEASED_AT + (NEW_MODEL_DAYS - 1) * DAY)).toBe(true);
    expect(isNewLocaithModel(m, LOCAITH_V51_RELEASED_AT + (NEW_MODEL_DAYS + 1) * DAY)).toBe(false);
    expect(isNewLocaithModel({ id: 'locaith-v5.1-flash' }, LOCAITH_V51_RELEASED_AT)).toBe(false);
    expect(isNewLocaithModel({ id: 'gpt-6', createdAt: LOCAITH_V51_RELEASED_AT }, LOCAITH_V51_RELEASED_AT)).toBe(false);
    expect(isNewLocaithModel({ id: 'locaith-v6-flash', createdAt: LOCAITH_V51_RELEASED_AT + 400 * DAY }, LOCAITH_V51_RELEASED_AT)).toBe(false);
  });

  it('lời thông báo model mới hiện tới hết 31/01/2027 giờ Việt Nam', () => {
    expect(locaithNewsActive(LOCAITH_V51_RELEASED_AT)).toBe(true);
    expect(locaithNewsActive(LOCAITH_NEWS_UNTIL - 1)).toBe(true);
    expect(locaithNewsActive(LOCAITH_NEWS_UNTIL)).toBe(false);
    expect(new Date(LOCAITH_NEWS_UNTIL + 7 * 3_600_000).toISOString()).toBe('2027-02-01T00:00:00.000Z');
  });
});

describe('visibleModels / successorIn (thuần)', () => {
  const list: ModelInfo[] = [
    { id: 'a2', label: 'A2' },
    { id: 'b2', label: 'B2' },
    { id: 'a1', label: 'A1', supersededBy: 'a2' },
    { id: 'b1', label: 'B1', supersededBy: 'b2' },
    { id: 'c1', label: 'C1', supersededBy: 'c2' }, // bản thay thế vắng mặt → vẫn hiện
  ];

  it('ẩn model đã có bản thay thế CÓ MẶT; bản thay thế vắng thì giữ (không bao giờ làm mất lựa chọn)', () => {
    expect(visibleModels(list).map((m) => m.id)).toEqual(['a2', 'b2', 'c1']);
    expect(visibleModels([])).toEqual([]);
  });

  it('đi theo chuỗi thay thế, dừng ở bản có mặt, không lặp vô hạn', () => {
    expect(successorIn(list, 'a1')).toBe('a2');
    expect(successorIn(list, 'b1')).toBe('b2');
    expect(successorIn(list, 'c1')).toBe('c1');
    expect(successorIn(list, 'zzz')).toBe('zzz');
    expect(successorIn([{ id: 'x', supersededBy: 'y' }, { id: 'y', supersededBy: 'z' }, { id: 'z' }], 'x')).toBe('z');
    expect(successorIn([{ id: 'p', supersededBy: 'q' }, { id: 'q', supersededBy: 'p' }], 'p')).toMatch(/^[pq]$/);
  });
});

describe('ModelCatalog: danh sách để chọn và model sẽ gọi', () => {
  const preset = presetById('locaith')!;
  const fakeProvider = (models: ModelInfo[] | Error): LLMProvider =>
    ({
      id: 'locaith',
      fetchModels: async () => {
        if (models instanceof Error) throw models;
        return models;
      },
    }) as unknown as LLMProvider;
  const catalog = (models: ModelInfo[] | Error, key: string | undefined = 'lat_test') => {
    const c = new ModelCatalog();
    c.register({ provider: fakeProvider(models), getApiKey: async () => key, requiresKey: true, fallback: preset.fallbackModels });
    return c;
  };
  const NEW_GATEWAY: ModelInfo[] = [
    { id: 'locaith-v5.1-flash', label: 'Locaith-v5.1-flash', createdAt: LOCAITH_V51_RELEASED_AT, contextWindow: 1_000_000 },
    { id: 'locaith-v5.1-si', label: 'Locaith-v5.1-SI', createdAt: LOCAITH_V51_RELEASED_AT, contextWindow: 1_000_000 },
    { id: 'locaith-v5-flash', label: 'Locaith-v5-flash', supersededBy: 'locaith-v5.1-flash', contextWindow: 1_000_000 },
    { id: 'locaith-v5-si', label: 'Locaith-v5-SI', supersededBy: 'locaith-v5.1-si', contextWindow: 1_000_000 },
  ];
  const OLD_GATEWAY: ModelInfo[] = [
    { id: 'locaith-v5-flash', label: 'Locaith-v5-flash', contextWindow: 1_000_000 },
    { id: 'locaith-v5-si', label: 'Locaith-v5-SI', contextWindow: 1_000_000 },
  ];

  it('cổng mới: chỉ hiện v5.1 (đúng thứ tự, đủ bậc từ danh sách dựng sẵn); lựa chọn v5 cũ → v5.1 CÙNG bậc', async () => {
    const c = catalog(NEW_GATEWAY);
    const res = await c.list('locaith');
    expect(res.source).toBe('live');
    expect(res.models.map((m) => [m.id, m.tier])).toEqual([
      ['locaith-v5.1-flash', 'fast'],
      ['locaith-v5.1-si', 'top'],
    ]);
    expect(await c.resolveModel('locaith', 'locaith-v5-si', { preferred: LOCAITH_MODEL_FLASH })).toBe('locaith-v5.1-si');
    expect(await c.resolveModel('locaith', 'locaith-v5-flash', { preferred: LOCAITH_MODEL_FLASH })).toBe('locaith-v5.1-flash');
    expect(await c.resolveModel('locaith', 'locaith-v5.1-si', { preferred: LOCAITH_MODEL_FLASH })).toBe('locaith-v5.1-si');
    expect(c.successor('locaith', 'locaith-v5-si')).toBe('locaith-v5.1-si');
  });

  it('cổng cũ (chưa có v5.1): giữ nguyên lựa chọn v5 — không bao giờ nhảy sang model khác bậc', async () => {
    const c = catalog(OLD_GATEWAY);
    const res = await c.list('locaith');
    expect(res.models.map((m) => m.id)).toEqual(['locaith-v5-flash', 'locaith-v5-si']);
    expect(await c.resolveModel('locaith', 'locaith-v5-si', { preferred: LOCAITH_MODEL_FLASH })).toBe('locaith-v5-si');
    expect(c.successor('locaith', 'locaith-v5-si')).toBe('locaith-v5-si');
  });

  it('chưa đăng nhập / chưa hỏi được cổng: danh sách dựng sẵn chỉ hiện v5.1; lựa chọn cũ vẫn chuyển cùng bậc', async () => {
    const c = catalog(NEW_GATEWAY, undefined);
    expect((await c.list('locaith')).models.map((m) => m.id)).toEqual(['locaith-v5.1-flash', 'locaith-v5.1-si']);
    expect(c.successor('locaith', 'locaith-v5-si')).toBe('locaith-v5.1-si');
    expect(await c.resolveModel('locaith', 'locaith-v5-si')).toBe('locaith-v5.1-si');
    // thông số của id cũ vẫn tra được
    expect(c.fallbackOf('locaith').find((m) => m.id === 'locaith-v5-si')?.contextWindow).toBe(1_000_000);
  });

  it('hỏi cổng lỗi, chưa từng có danh sách thật: theo danh sách dựng sẵn', async () => {
    const c = catalog(new Error('mất mạng'));
    const res = await c.list('locaith');
    expect(res.models.map((m) => m.id)).toEqual(['locaith-v5.1-flash', 'locaith-v5.1-si']);
    expect(c.successor('locaith', 'locaith-v5-flash')).toBe('locaith-v5.1-flash');
  });

  it('nhà cung cấp khác và model lạ: không đổi gì', () => {
    const c = catalog(NEW_GATEWAY);
    expect(c.successor('locaith', 'model-tu-go')).toBe('model-tu-go');
    expect(c.successor('khong-co', 'x')).toBe('x');
    expect(c.successor('locaith', '')).toBe('');
  });
});

describe('cổng thật (máy chủ giả): GET /models của cổng 16/12/2026', () => {
  let server: MockServer;
  beforeAll(async () => {
    server = await MockServer.start();
  });
  afterAll(async () => {
    await server.close();
  });
  beforeEach(() => resetParamMemory());
  afterEach(() => server.reset());

  const TOKEN = `lat_${'Qq1Ww2Ee3R'.repeat(5).slice(0, 43)}`;
  const hooks = (): AccountProviderHooks => ({ token: () => TOKEN, headers: () => ({ 'x-locaith-client': 'vscode/test' }) });
  const regOpts = (): ProviderRegistryOptions => ({
    resolveApiKey: async () => undefined,
    env: {},
    baseUrlOverrides: { locaith: `${server.url}/api/llm/v1` },
    defaultOptions: { retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 } },
    account: hooks(),
  });
  // Đúng hình dạng cổng trả (backend/app/locaith_llm/gateway.py models_payload): `created` giây, `superseded_by` ở mục v5.
  const GATEWAY_JSON = {
    object: 'list',
    data: [
      { id: 'locaith-v5-flash', object: 'model', created: 1_793_725_200, owned_by: 'locaith', name: 'Locaith-v5-flash', context_length: 1_000_000, max_output_tokens: 393_216, reasoning: false, tier: 'fast', superseded_by: 'locaith-v5.1-flash' },
      { id: 'locaith-v5.1-si', object: 'model', created: 1_797_354_000, owned_by: 'locaith', name: 'Locaith-v5.1-SI', context_length: 1_000_000, max_output_tokens: 393_216, reasoning: true, tier: 'top' },
      { id: 'locaith-v5-si', object: 'model', created: 1_793_725_200, owned_by: 'locaith', name: 'Locaith-v5-SI', context_length: 1_000_000, max_output_tokens: 393_216, reasoning: true, tier: 'top', superseded_by: 'locaith-v5.1-si' },
      { id: 'locaith-v5.1-flash', object: 'model', created: 1_797_354_000, owned_by: 'locaith', name: 'Locaith-v5.1-flash', context_length: 1_000_000, max_output_tokens: 393_216, reasoning: false, tier: 'fast' },
    ],
    capacity: { limit: 100, active: 1, waiting: 0 },
  };

  it('đọc `superseded_by` và `created`: danh sách chọn = v5.1-flash, v5.1-SI (mới nhất trước), có ngày ra mắt cho nhãn «Mới»', async () => {
    server.reply({ json: GATEWAY_JSON });
    const r = new ProviderRegistry(regOpts());
    const res = await r.catalog.list('locaith');
    expect(res.models.map((m) => [m.id, m.label, m.contextWindow, m.maxOutputTokens])).toEqual([
      ['locaith-v5.1-flash', 'Locaith-v5.1-flash', 1_000_000, 393_216],
      ['locaith-v5.1-si', 'Locaith-v5.1-SI', 1_000_000, 393_216],
    ]);
    expect(res.models.every((m) => m.createdAt === 1_797_354_000_000 && isNewLocaithModel(m, LOCAITH_V51_RELEASED_AT + DAY))).toBe(true);
    expect(await r.catalog.resolveModel('locaith', 'locaith-v5-si', { preferred: LOCAITH_MODEL_FLASH })).toBe('locaith-v5.1-si');
  });

  it('ProviderService: canonicalModel không gọi mạng; summaries cho giao diện chỉ có v5.1; mặc định v5.1-flash', async () => {
    server.reply({ json: GATEWAY_JSON });
    const s = new ProviderService({
      baseUrls: () => ({ locaith: `${server.url}/api/llm/v1` }),
      customProviders: () => [],
      eagerInput: () => false,
      summarizerModel: () => 'auto',
      resolveKey: async () => undefined,
      log: () => undefined,
      env: {},
      account: hooks(),
    });
    expect(s.defaultModel('locaith')).toBe('locaith-v5.1-flash');
    // chưa hỏi cổng: theo danh sách dựng sẵn
    expect(s.canonicalModel('locaith', 'locaith-v5-si')).toBe('locaith-v5.1-si');
    expect(s.canonicalModel('locaith', 'locaith-v5.1-flash')).toBe('locaith-v5.1-flash');
    expect(s.canonicalModel('anthropic', 'claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(s.canonicalModel('khong-co', 'x')).toBe('x');
    const before = (await s.summaries()).find((p) => p.id === 'locaith')!;
    expect(before.models.map((m) => m.id)).toEqual(['locaith-v5.1-flash', 'locaith-v5.1-si']);
    await s.refresh(['locaith']);
    const after = (await s.summaries()).find((p) => p.id === 'locaith')!;
    expect(after.models.map((m) => m.id)).toEqual(['locaith-v5.1-flash', 'locaith-v5.1-si']);
    expect(await s.resolveModel('locaith', 'locaith-v5-flash')).toBe('locaith-v5.1-flash');
    expect(s.contextWindow('locaith', 'locaith-v5-si')).toBe(1_000_000);
  });
});
