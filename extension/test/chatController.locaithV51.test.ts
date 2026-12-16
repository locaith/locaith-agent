/**
 * (0.7.33) VS Code: model Locaith-v5 đã lưu (lựa chọn gần nhất, cuộc trò chuyện cũ) chạy bằng Locaith-v5.1 CÙNG BẬC.
 * Lựa chọn gần nhất được ghi lại ngay và chỉ báo MỘT lần (trong khung chat, không phải thông báo hệ thống của VS Code).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { upgradeLocaithModel } from '../src/shared/locaithModels';
import { textTurn } from './helpers/fakeProvider';
import { makeControllerHarness, type ControllerHarness } from './helpers/controllerHarness';

const harnesses: ControllerHarness[] = [];
afterEach(() => {
  while (harnesses.length) harnesses.pop()!.dispose();
});
const LABELS: Record<string, string> = { 'locaith-v5.1-flash': 'Locaith-v5.1-flash', 'locaith-v5.1-si': 'Locaith-v5.1-SI' };
// Dịch vụ nhà cung cấp giả: cùng quy tắc thay thế như danh sách dựng sẵn (catalog thật được kiểm ở test/providers/locaithV51.test.ts).
const providers = {
  canonicalModel: (_p: string, m: string) => upgradeLocaithModel(m),
  modelInfo: (_p: string, m: string) => (LABELS[m] ? { id: m, label: LABELS[m] } : undefined),
};
const make = (o: Partial<Parameters<typeof makeControllerHarness>[0]> = {}): ControllerHarness => {
  const h = makeControllerHarness({ script: [], providers, ...o });
  harnesses.push(h);
  return h;
};
// Bộ khung giả luôn đặt model mặc định trong cài đặt là «fake» — coi như nhà cung cấp đó không có để lựa chọn gần nhất được dùng.
const noConfiguredDefault = { ...providers, has: (id: string) => id !== 'fake' };
const pending = (h: ControllerHarness): string[] =>
  ((h.ctl as unknown as { pendingLocal: { level: string; text: string }[] }).pendingLocal ?? []).map((n) => n.text);

describe('ChatController: chuyển lựa chọn Locaith-v5 sang v5.1', () => {
  it('lựa chọn gần nhất locaith-v5-si → phiên mới chạy locaith-v5.1-si; ghi lại lựa chọn; báo một lần trong khung chat', () => {
    const gs = new Map<string, unknown>([['locaithAgent.lastModel', { provider: 'locaith', model: 'locaith-v5-si' }]]);
    const h = make({ globalState: gs, providers: noConfiguredDefault });
    expect(h.session().provider).toBe('locaith');
    expect(h.session().model).toBe('locaith-v5.1-si');
    expect(gs.get('locaithAgent.lastModel')).toEqual({ provider: 'locaith', model: 'locaith-v5.1-si' });
    const notes = pending(h);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Locaith-v5.1-SI');
    // mở thêm một cửa sổ / lần sau: lựa chọn đã là v5.1 → không báo lại
    const h2 = make({ globalState: gs, providers: noConfiguredDefault });
    expect(h2.session().model).toBe('locaith-v5.1-si');
    expect(pending(h2)).toHaveLength(0);
  });

  it('model của hãng khác: giữ nguyên, không báo gì', () => {
    const gs = new Map<string, unknown>([['locaithAgent.lastModel', { provider: 'anthropic', model: 'claude-opus-5-5' }]]);
    const h = make({ globalState: gs, providers: noConfiguredDefault });
    expect(h.session().model).toBe('claude-opus-5-5');
    expect(pending(h)).toHaveLength(0);
    expect(gs.get('locaithAgent.lastModel')).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5' });
  });

  it('mở lại cuộc trò chuyện cũ chạy locaith-v5-flash → tiếp tục bằng locaith-v5.1-flash', async () => {
    const a = make({ script: [() => textTurn('xong')] });
    await a.send('chào');
    await a.idle();
    const saved = JSON.parse(JSON.stringify({ session: { ...a.session(), provider: 'locaith', model: 'locaith-v5-flash' }, transcript: a.view().transcript }));
    const id = saved.session.id as string;
    const b = make({ store: { load: async (x: string) => (x === id ? saved : null) } });
    await (b.ctl as unknown as { loadSession(id: string): Promise<void> }).loadSession(id);
    expect(b.session().id).toBe(id);
    expect(b.session().model).toBe('locaith-v5.1-flash');
  });
});
