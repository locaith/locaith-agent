/**
 * (CLI 0.4.14) Model Locaith mới (16/12/2026): Locaith-v5.1-flash / Locaith-v5.1-SI.
 * Lựa chọn đã lưu (cài đặt, phiên cũ, cờ --model) chạy model v5 → chạy bằng bản thay thế CÙNG BẬC; cài đặt cấp người dùng được ghi lại
 * và chỉ báo một lần; cài đặt của dự án (đi theo kho mã) không bị CLI tự sửa.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRuntime } from '../../../src/cli/runtime';
import type { RuntimeEvent } from '../../../src/cli/runtime/contract';
import { cleanEnv, cleanupDirs, tmpDir } from './harness';

afterEach(() => cleanupDirs());

const KEY = { LOCAITH_API_KEY: 'lat_' + 'v'.repeat(43) };
// Không gọi mạng thật: mọi lần hỏi cổng (danh sách model, tài khoản) đều 404 → CLI dựa vào danh sách dựng sẵn.
const offline = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

async function start(o: { home?: string; cwd?: string; userSettings?: unknown; projectSettings?: unknown; model?: string; resume?: string; interactive?: boolean } = {}) {
  const home = o.home ?? tmpDir('lc-home-');
  const cwd = o.cwd ?? tmpDir('lc-cwd-');
  if (o.userSettings) writeJson(path.join(home, '.locaith', 'settings.json'), o.userSettings);
  if (o.projectSettings) writeJson(path.join(cwd, '.locaith', 'settings.json'), o.projectSettings);
  const rt = await createRuntime({
    cwd,
    home,
    version: '0.4.14-test',
    interactive: o.interactive ?? false,
    env: cleanEnv(KEY),
    features: [],
    trusted: true,
    fetchImpl: offline,
    ...(o.model ? { model: o.model } : {}),
    ...(o.resume ? { resume: o.resume } : {}),
  });
  const events: RuntimeEvent[] = [];
  rt.on((e) => events.push(e));
  await new Promise((r) => setTimeout(r, 0)); // thông báo lúc khởi động được giao cho người nghe đầu tiên (microtask)
  const toasts = () => events.filter((e): e is Extract<RuntimeEvent, { t: 'toast' }> => e.t === 'toast').map((e) => e.text);
  return { rt, home, cwd, toasts };
}

describe('CLI chuyển model Locaith-v5 đã lưu sang Locaith-v5.1', () => {
  it('chưa lưu gì: mặc định Locaith-v5.1-flash, không có thông báo chuyển', async () => {
    const s = await start();
    expect(s.rt.status().model).toBe('locaith-v5.1-flash');
    expect(s.toasts().join('\n')).not.toMatch(/Đã chuyển/);
    await s.rt.dispose();
  });

  it('cài đặt người dùng locaith:locaith-v5-si → Locaith-v5.1-SI (cùng bậc, không xuống flash), báo một lần và ghi lại', async () => {
    const s = await start({ userSettings: { defaultModel: 'locaith:locaith-v5-si' } });
    expect(s.rt.status().provider).toBe('locaith');
    expect(s.rt.status().model).toBe('locaith-v5.1-si');
    const note = s.toasts().join('\n');
    expect(note).toContain('Locaith-v5-SI');
    expect(note).toContain('Locaith-v5.1-SI');
    expect(note).toContain('/model');
    const saved = JSON.parse(fs.readFileSync(path.join(s.home, '.locaith', 'settings.json'), 'utf8'));
    expect(saved.defaultModel).toBe('locaith:locaith-v5.1-si');
    await s.rt.dispose();
    // lần mở sau: không báo lại
    const again = await start({ home: s.home, cwd: s.cwd });
    expect(again.rt.status().model).toBe('locaith-v5.1-si');
    expect(again.toasts().join('\n')).not.toContain('Locaith-v5-SI');
    await again.rt.dispose();
  });

  it('cài đặt của DỰ ÁN chạy v5: dùng v5.1 nhưng không tự sửa tệp của kho mã', async () => {
    const s = await start({ projectSettings: { model: 'locaith:locaith-v5-flash' } });
    expect(s.rt.status().model).toBe('locaith-v5.1-flash');
    const proj = JSON.parse(fs.readFileSync(path.join(s.cwd, '.locaith', 'settings.json'), 'utf8'));
    expect(proj.model).toBe('locaith:locaith-v5-flash');
    await s.rt.dispose();
  });

  it('cờ --model locaith-v5-flash (kịch bản cũ, cầu nối…) → chạy Locaith-v5.1-flash', async () => {
    const s = await start({ model: 'locaith-v5-flash' });
    expect(s.rt.status().model).toBe('locaith-v5.1-flash');
    await s.rt.dispose();
    const si = await start({ model: 'locaith:locaith-v5-si' });
    expect(si.rt.status().model).toBe('locaith-v5.1-si');
    await si.rt.dispose();
  });

  it('model của hãng khác và model v5.1 đã lưu: giữ nguyên', async () => {
    const s = await start({ userSettings: { defaultModel: 'locaith:locaith-v5.1-si' } });
    expect(s.rt.status().model).toBe('locaith-v5.1-si');
    expect(s.toasts().join('\n')).not.toMatch(/Đã chuyển/);
    await s.rt.dispose();
  });

  it('mở lại phiên cũ chạy locaith-v5-si → tiếp tục bằng Locaith-v5.1-SI', async () => {
    const home = tmpDir('lc-home-');
    const cwd = tmpDir('lc-cwd-');
    writeJson(path.join(home, '.locaith', 'sessions', 'cli_si_old.json'), {
      id: 'cli_si_old',
      title: 'Phiên SI cũ',
      model: 'locaith-v5-si',
      cwd,
      updatedAt: Date.now() - 60_000,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'chào' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'chào anh' }] },
      ],
    });
    const s = await start({ home, cwd, resume: 'cli_si_old' });
    expect(s.rt.status().sessionId).toBe('cli_si_old');
    expect(s.rt.status().provider).toBe('locaith');
    expect(s.rt.status().model).toBe('locaith-v5.1-si');
    await s.rt.dispose();
  });
});
