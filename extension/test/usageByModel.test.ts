import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeMeter } from '../src/core/remote/sanitize';
import { buildMeter, modelUsageOf } from '../src/shared/sessionMeter';
import { usageByModelOf } from '../src/shared/sessionMigrate';
import { compactTokens, modelUsageInlineText, usdShort } from '../src/shared/modelUsageFormat';
import { forkSession } from '../src/shared/sessionFork';
import { newSession } from '../src/core/engine/types';
import { makeHarness } from './helpers/harness';
import { textTurn } from './helpers/fakeProvider';

const PRICE = { inputPerM: 15, outputPerM: 75 };
const words = (k: string, v?: Record<string, string | number>): string => (k === 'usage.model.in' ? `${v?.n} vào` : k === 'usage.model.out' ? `${v?.n} ra` : 'chưa dùng trong phiên này');

describe('compactTokens — số token gọn', () => {
  it('dưới 1000 giữ nguyên; k, M; bỏ ",0" thừa; vi dùng dấu phẩy, en dùng dấu chấm', () => {
    expect(compactTokens(0, 'vi')).toBe('0');
    expect(compactTokens(842, 'vi')).toBe('842');
    expect(compactTokens(1000, 'vi')).toBe('1k');
    expect(compactTokens(18_432, 'vi')).toBe('18,4k');
    expect(compactTokens(18_432, 'en')).toBe('18.4k');
    expect(compactTokens(999_999, 'vi')).toBe('1000k'); // biên: làm tròn lên 1000k (chấp nhận được, không nhảy sang «1M» sớm)
    expect(compactTokens(1_250_000, 'vi')).toBe('1,3M');
    expect(compactTokens(2_000_000, 'en')).toBe('2M');
    // đầu vào xấu không sinh NaN
    expect(compactTokens(Number.NaN, 'vi')).toBe('0');
    expect(compactTokens(-5, 'vi')).toBe('0');
  });
});

describe('usdShort', () => {
  it('hai chữ số thập phân; nhỏ hơn 1 xu ghi «<$0,01»; không âm/NaN thì rỗng', () => {
    expect(usdShort(0.0912, 'vi')).toBe('$0,09');
    expect(usdShort(1.244, 'en')).toBe('$1.24');
    expect(usdShort(0.004, 'vi')).toBe('<$0,01');
    expect(usdShort(0.004, 'en')).toBe('<$0.01');
    expect(usdShort(0, 'vi')).toBe('$0,00');
    expect(usdShort(-1, 'vi')).toBe('');
    expect(usdShort(Number.NaN, 'vi')).toBe('');
  });
});

describe('modelUsageInlineText — một dòng, không bịa số', () => {
  const base = { model: 'claude-opus-5-5', label: 'Claude Opus 5.5' };
  it('có dùng + có giá → «tên · N vào · N ra · ≈$»', () => {
    expect(modelUsageInlineText({ ...base, inputTokens: 18_432, outputTokens: 2_100, costUsd: 0.4338 }, words, 'vi')).toBe('Claude Opus 5.5 · 18,4k vào · 2,1k ra · ≈$0,43');
  });
  it('không có giá trong danh mục → KHÔNG hiện tiền (không đoán)', () => {
    const s = modelUsageInlineText({ ...base, inputTokens: 5_000, outputTokens: 700 }, words, 'vi');
    expect(s).toBe('Claude Opus 5.5 · 5k vào · 700 ra');
    expect(s).not.toContain('$');
  });
  it('chưa dùng lần nào → «chưa dùng trong phiên này», không in "0 vào · 0 ra"', () => {
    expect(modelUsageInlineText({ ...base, inputTokens: 0, outputTokens: 0, costUsd: 0 }, words, 'vi')).toBe('Claude Opus 5.5 · chưa dùng trong phiên này');
  });
  it('thiếu nhãn thì dùng id model', () => {
    expect(modelUsageInlineText({ model: 'gpt-6.2-astra', inputTokens: 1, outputTokens: 1 }, words, 'en')).toMatch(/^gpt-6\.2-astra · 1 vào · 1 ra$/);
  });
});

describe('modelUsageOf — số của ĐÚNG model đang chọn', () => {
  const sess = (over: Record<string, unknown> = {}) => ({ provider: 'anthropic', model: 'claude-opus-5-5', usageTotals: { input: 30_000, output: 4_000 }, ...over });

  it('có sổ cái theo model → lấy đúng dòng của model đó, KHÔNG phải tổng', () => {
    const u = modelUsageOf(
      sess({ usageByModel: { 'anthropic/claude-opus-5-5': { input: 20_000, output: 3_000 }, 'openai/gpt-6.2-astra': { input: 10_000, output: 1_000 } } }),
      PRICE,
    )!;
    expect(u).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5-5', inputTokens: 20_000, outputTokens: 3_000 });
    // 20.000 × 15/1M + 3.000 × 75/1M = 0,30 + 0,225
    expect(u.costUsd).toBeCloseTo(0.525, 6);
  });

  it('đổi sang model khác trong cùng phiên → số đổi theo; model chưa dùng lần nào = 0/0 (số thật, không phải "không biết")', () => {
    const by = { 'anthropic/claude-opus-5-5': { input: 20_000, output: 3_000 } };
    const gpt = modelUsageOf(sess({ provider: 'openai', model: 'gpt-6.2-astra', usageByModel: by }), undefined)!;
    expect(gpt).toMatchObject({ provider: 'openai', model: 'gpt-6.2-astra', inputTokens: 0, outputTokens: 0 });
    expect(gpt.costUsd).toBeUndefined(); // không có giá → không có tiền
  });

  it('phiên CŨ chưa có sổ cái: không đoán — trả undefined (giao diện nói «chưa có số liệu theo model»), trừ khi tổng bằng 0', () => {
    expect(modelUsageOf(sess(), PRICE)).toBeUndefined();
    expect(modelUsageOf(sess({ usageTotals: { input: 0, output: 0 } }), PRICE)).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });

  it('buildMeter gắn meter.model nhưng KHÔNG làm đổi các trường cũ (tổng phiên vẫn cộng mọi model)', () => {
    const m = buildMeter(
      sess({ usageByModel: { 'anthropic/claude-opus-5-5': { input: 20_000, output: 3_000 }, 'openai/gpt-6.2-astra': { input: 10_000, output: 1_000 } } }),
      [],
      PRICE,
    );
    expect(m.inputTokens).toBe(30_000);
    expect(m.outputTokens).toBe(4_000);
    expect(m.model).toMatchObject({ inputTokens: 20_000, outputTokens: 3_000 });
  });

  it('buildMeter với session cũ không có provider/model (đường gọi cũ) vẫn chạy, không có meter.model', () => {
    const m = buildMeter({ usageTotals: { input: 5, output: 6 } }, [], undefined);
    expect(m.inputTokens).toBe(5);
    expect(m.model).toBeUndefined();
  });
});

describe('usageByModelOf — làm sạch dữ liệu đọc từ đĩa', () => {
  it('giữ dòng hợp lệ, bỏ dòng hỏng; số âm/thập phân/NaN được chuẩn hoá; không còn dòng nào thì không có trường', () => {
    const r = usageByModelOf({
      'anthropic/claude-opus-5-5': { input: 100.9, output: -5 },
      'khong-co-gach-cheo': { input: 1, output: 1 },
      'openai/gpt': 'không phải đối tượng',
      'gemini/neon': { input: 'x', output: 'y' },
      'a/b': { input: 7 },
    });
    expect(r.usageByModel).toEqual({ 'anthropic/claude-opus-5-5': { input: 100, output: 0 }, 'a/b': { input: 7, output: 0 } });
    expect(usageByModelOf(undefined)).toEqual({});
    expect(usageByModelOf('rác')).toEqual({});
    expect(usageByModelOf({ x: 1 })).toEqual({});
  });

  it('giới hạn 64 khoá và độ dài khoá (chặn tệp phiên bị nhồi)', () => {
    const big: Record<string, { input: number; output: number }> = {};
    for (let i = 0; i < 200; i++) big[`p/m${i}`] = { input: 1, output: 1 };
    big[`p/${'x'.repeat(300)}`] = { input: 1, output: 1 };
    expect(Object.keys(usageByModelOf(big).usageByModel!).length).toBeLessThanOrEqual(64);
  });
});

describe('Remote: meter.model qua sanitize — số hữu hạn không âm, chuỗi bị cắt, không bịa', () => {
  const base = { inputTokens: 1, outputTokens: 1, compactions: 0, clearedResults: 0 };

  it('model hợp lệ được giữ nguyên (cắt độ dài id), tiền chỉ giữ khi hữu hạn không âm', () => {
    const m = sanitizeMeter({ ...base, model: { provider: 'anthropic', model: 'claude-opus-5-5', inputTokens: 18_432, outputTokens: 2_100, costUsd: 0.43 } });
    expect(m.model).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5', inputTokens: 18_432, outputTokens: 2_100, costUsd: 0.43 });
    const bad = sanitizeMeter({ ...base, model: { provider: 'p'.repeat(200), model: 'm'.repeat(500), inputTokens: -9, outputTokens: 7.8, costUsd: -1 } });
    expect(bad.model!.provider).toHaveLength(64);
    expect(bad.model!.model).toHaveLength(120);
    expect(bad.model).toMatchObject({ inputTokens: 0, outputTokens: 7 });
    expect('costUsd' in bad.model!).toBe(false);
  });

  it('model thiếu hoặc sai kiểu → không có trường (Remote hiện «chưa có số liệu», không bịa số 0)', () => {
    expect('model' in sanitizeMeter({ ...base })).toBe(false);
    expect('model' in sanitizeMeter({ ...base, model: 'rác' as never })).toBe(false);
    expect('model' in sanitizeMeter({ ...base, model: { provider: 1, model: 2 } as never })).toBe(false);
  });
});

describe('nhánh (fork) của phiên không thừa hưởng sổ cái của phiên gốc', () => {
  it('forkSession đặt usageTotals = 0 và bỏ usageByModel (nếu giữ thì số bị nhân đôi)', () => {
    const src = newSession({ id: 's1', provider: 'anthropic', model: 'claude-opus-5-5' });
    src.usageTotals = { input: 100, output: 50 };
    src.usageByModel = { 'anthropic/claude-opus-5-5': { input: 100, output: 50 } };
    const f = forkSession(src, [], { newId: 'f1', now: Date.now(), lang: 'vi', repair: () => undefined });
    expect(f.session.usageTotals).toEqual({ input: 0, output: 0 });
    expect(f.session.usageByModel).toBeUndefined();
    // phiên gốc không bị đụng tới (clone, không phải tham chiếu chung)
    expect(src.usageByModel).toEqual({ 'anthropic/claude-opus-5-5': { input: 100, output: 50 } });
  });
});

describe('engine thật — mỗi lượt gọi cộng token vào ĐÚNG model, đổi model giữa chừng thì tách', () => {
  it('lượt 1 ở model A, đổi sang model B, lượt 2 → hai dòng riêng; tổng phiên vẫn là tổng', async () => {
    const h = makeHarness([() => textTurn('một', { inputTokens: 1000, outputTokens: 200 }), () => textTurn('hai', { inputTokens: 500, outputTokens: 80 })], { sessionProvider: 'anthropic' });
    await h.run('lượt một');
    const a = `${h.session.provider}/${h.session.model}`;
    expect(h.session.usageByModel?.[a]).toEqual({ input: 1000, output: 200 });

    h.session.provider = 'openai';
    h.session.model = 'gpt-6.2-astra';
    await h.run('lượt hai');
    expect(h.session.usageByModel?.[a]).toEqual({ input: 1000, output: 200 }); // model cũ không bị cộng thêm
    expect(h.session.usageByModel?.['openai/gpt-6.2-astra']).toEqual({ input: 500, output: 80 });
    expect(h.session.usageTotals).toEqual({ input: 1500, output: 280 });
  });
});

describe('mã thật — dải trong ô nhập đổi theo model (chốt chặn cho lỗi «luôn hiện usage Locaith»)', () => {
  const root = path.resolve(__dirname, '..');
  const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

  it('Composer chỉ vẽ dải hạn mức tài khoản khi model ĐANG CHỌN là Locaith, còn lại vẽ dải theo model', () => {
    const src = read('webview/src/components/composer/Composer.tsx');
    expect(src).toMatch(/function showAccountAllowance\(view: ViewState\): boolean \{\s*return view\.provider === LOCAITH_PROVIDER_ID && !!view\.locaith\?\.usage;/);
    expect(src).toContain('showAccountAllowance(view)');
    expect(src).toMatch(/view\.provider !== LOCAITH_PROVIDER_ID && view\.meter && view\.model/);
    expect(src).toContain('<ModelUsageInline');
    // đối chứng: điều kiện cũ (chỉ nhìn view.locaith?.usage) không còn
    expect(src).not.toMatch(/\{view\.locaith\?\.usage && \(\s*<div class="composer-usageline">/);
  });

  it('id nhà cung cấp Locaith trong webview khớp với core (nếu core đổi tên mà webview không đổi thì dải hỏng âm thầm)', () => {
    const core = read('src/core/providers/locaithGateway.ts');
    const id = /export const LOCAITH_PROVIDER_ID\s*=\s*'([^']+)'/.exec(core)?.[1];
    const web = /const LOCAITH_PROVIDER_ID = '([^']+)'/.exec(read('webview/src/components/composer/Composer.tsx'))?.[1];
    expect(id).toBeDefined();
    expect(web).toBe(id);
  });

  it('setModel dựng lại `meter` cùng lúc đổi model (nếu không, dải hiện số của model CŨ dưới nhãn model MỚI)', () => {
    const ctl = read('src/host/chatController.ts');
    const i = ctl.indexOf('async setModel(provider: string, model: string): Promise<void> {');
    expect(i).toBeGreaterThan(0);
    const block = ctl.slice(i, i + 1800);
    // `meterPatch()` nằm TRONG cùng lời gọi patch đã mang `provider, model` → hai thứ tới webview trong một lần, không có khoảng hở
    expect(block).toMatch(/this\.patch\(\{ provider, model,[^}]*\.\.\.this\.meterPatch\(\)/s);
  });

  it('/usage rẽ nhánh theo model: Locaith → hạn mức tài khoản (await đọc mới); model khác → token + chi phí ước tính + bảng các model đã dùng', () => {
    const ctl = read('src/host/chatController.ts');
    const i = ctl.indexOf("case 'usage': {");
    const block = ctl.slice(i, i + 6000);
    expect(block).toContain('this.session.provider === LOCAITH_PROVIDER_ID');
    expect(block).toMatch(/await this\.requestUsage\(/);
    expect(block).toContain('modelUsageInlineText');
    expect(block).toContain('usageByModel');
    expect(block).toMatch(/ước tính theo giá niêm yết/);
  });
});
