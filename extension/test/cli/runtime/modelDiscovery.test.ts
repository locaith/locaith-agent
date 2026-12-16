import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntime } from '../../../src/cli/runtime';
import { liveFile, readLiveSeeds, readRemoteCatalog, refreshRemoteCatalog, remoteCatalogDisabled, remoteFile, REMOTE_TTL_MS, writeLiveSeed } from '../../../src/cli/runtime/modelCache';
import { fingerprint } from '../../../src/core/providers/catalog';
import { cleanEnv, cleanupDirs, tmpDir } from './harness';

/**
 * (0.4.13) «Có cơ chế tự phát hiện model mới mà không cần cập nhật bản mới chưa?» — CLI:
 *  - lưu danh sách thật của từng hãng xuống ~/.locaith/cache/models-live.json và nạp lại khi mở (model mới có đúng cửa sổ ngữ cảnh từ lượt đầu);
 *  - danh mục từ xa locaith.ai/cli/models.json (đệm 12 giờ, ETag) bổ sung danh sách dựng sẵn;
 *  - /model nói rõ khi khoá bị hãng từ chối (trước đây im lặng hiện danh sách dựng sẵn cũ — máy anh 16/12: khoá Claude và DeepSeek đã bị thu hồi).
 */

afterEach(() => cleanupDirs());

const DS_KEY = 'sk-deepseek-test-0123456789';

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('modelCache — danh sách thật trên đĩa', () => {
  it('ghi rồi đọc lại; mục cũ quá 7 ngày, tệp hỏng, id lạ bị bỏ; giữ các nhà cung cấp khác', () => {
    const home = tmpDir('lc-mc-');
    const now = Date.now();
    writeLiveSeed(home, 'deepseek', { fp: 'ab12', fetchedAt: now, models: [{ id: 'deepseek-v9', label: 'DeepSeek V9', contextWindow: 2_000_000 }] }, now);
    writeLiveSeed(home, 'anthropic', { fp: 'cd34', fetchedAt: now - 8 * 24 * 3600_000, models: [{ id: 'claude-x', label: 'x' }] }, now);
    const seeds = readLiveSeeds(home, now);
    expect(Object.keys(seeds)).toEqual(['deepseek']);
    expect(seeds.deepseek.models[0]).toEqual({ id: 'deepseek-v9', label: 'DeepSeek V9', contextWindow: 2_000_000 });
    fs.writeFileSync(liveFile(home), '{hỏng');
    expect(readLiveSeeds(home, now)).toEqual({});
    fs.writeFileSync(liveFile(home), JSON.stringify({ v: 1, providers: { 'Bad Id': { fp: 'ab', fetchedAt: now, models: [{ id: 'x' }] }, ok: { fp: 'zz-not-hex', fetchedAt: now, models: [{ id: 'x' }] } } }));
    expect(readLiveSeeds(home, now)).toEqual({});
  });
});

describe('modelCache — danh mục từ xa', () => {
  const CAT = { version: 1, updated: '2026-12-16', providers: { anthropic: [{ id: 'claude-fable-5-3', label: 'Claude Fable 5.3', contextWindow: 1_000_000, tier: 'top' }] } };

  it('tải, đệm 12 giờ, ETag → 304 giữ bản cũ; lỗi mạng / quá lớn / sai dạng không làm mất bản cũ', async () => {
    const home = tmpDir('lc-rc-');
    const now = 5_000_000_000;
    const f1 = vi.fn(async () => jsonRes(CAT, 200, { etag: '"v1"' }));
    const got = await refreshRemoteCatalog({ home, fetchImpl: f1 as unknown as typeof fetch, now });
    expect(got?.providers.anthropic?.[0].id).toBe('claude-fable-5-3');
    expect(readRemoteCatalog(home)?.updated).toBe('2026-12-16');
    // trong hạn đệm: không hỏi lại
    const f2 = vi.fn(async () => jsonRes(CAT));
    expect(await refreshRemoteCatalog({ home, fetchImpl: f2 as unknown as typeof fetch, now: now + 60_000 })).toBeUndefined();
    expect(f2).not.toHaveBeenCalled();
    // hết hạn: gửi If-None-Match, 304 → không đổi, bản cũ còn
    const f3 = vi.fn(async (_u: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)['if-none-match']).toBe('"v1"');
      return new Response(null, { status: 304 });
    });
    expect(await refreshRemoteCatalog({ home, fetchImpl: f3 as unknown as typeof fetch, now: now + REMOTE_TTL_MS + 1 })).toBeUndefined();
    expect(f3).toHaveBeenCalledTimes(1);
    expect(readRemoteCatalog(home)?.providers.anthropic?.[0].id).toBe('claude-fable-5-3');
    // quá lớn / sai dạng / mất mạng
    const big = vi.fn(async () => new Response('x'.repeat(300 * 1024), { status: 200 }));
    expect(await refreshRemoteCatalog({ home, fetchImpl: big as unknown as typeof fetch, now: now + 3 * REMOTE_TTL_MS, force: true })).toBeUndefined();
    const bad = vi.fn(async () => jsonRes({ version: 9 }));
    expect(await refreshRemoteCatalog({ home, fetchImpl: bad as unknown as typeof fetch, now: now + 4 * REMOTE_TTL_MS, force: true })).toBeUndefined();
    const down = vi.fn(async () => Promise.reject(new Error('ECONNRESET')));
    expect(await refreshRemoteCatalog({ home, fetchImpl: down as unknown as typeof fetch, now: now + 5 * REMOTE_TTL_MS, force: true })).toBeUndefined();
    expect(readRemoteCatalog(home)?.providers.anthropic?.[0].id).toBe('claude-fable-5-3');
    expect(fs.existsSync(remoteFile(home))).toBe(true);
  });

  it('tắt được: LOCAITH_NO_REMOTE_CATALOG=1 hoặc cài đặt models.remoteCatalog=false', () => {
    expect(remoteCatalogDisabled({}, true)).toBe(false);
    expect(remoteCatalogDisabled({ LOCAITH_NO_REMOTE_CATALOG: '1' }, true)).toBe(true);
    expect(remoteCatalogDisabled({ LOCAITH_NO_REMOTE_CATALOG: '0' }, true)).toBe(false);
    expect(remoteCatalogDisabled({}, false)).toBe(true);
  });
});

describe('CLI — model mới, khoá bị từ chối', () => {
  it('danh sách đã lưu được nạp khi mở: model mới có ĐÚNG cửa sổ ngữ cảnh ngay, không cần mạng (trước đây: 128K → nén quá sớm)', async () => {
    const home = tmpDir('lc-home-');
    const now = Date.now();
    writeLiveSeed(home, 'deepseek', { fp: fingerprint(DS_KEY), fetchedAt: now, models: [{ id: 'deepseek-v9-pro', label: 'DeepSeek V9 Pro', contextWindow: 2_000_000 }] }, now);
    const fetchImpl = vi.fn(async () => jsonRes({}, 404));
    const rt = await createRuntime({ cwd: tmpDir('lc-cwd-'), home, version: '1', interactive: false, env: cleanEnv({ DEEPSEEK_API_KEY: DS_KEY }), features: [], trusted: true, fetchImpl: fetchImpl as unknown as typeof fetch, model: 'deepseek:deepseek-v9-pro' });
    expect(rt.status().context.window).toBe(2_000_000);
    // tự nén theo trần 400k của cửa sổ lớn, không phải 80% × 128K
    expect(rt.status().context.compactAt).toBe(400_000);
    await rt.dispose();
  });

  it('/model: khoá bị hãng từ chối → tiêu đề nhóm nói rõ (không im lặng hiện danh sách cũ); danh sách thật lấy được → lưu xuống đĩa', async () => {
    const home = tmpDir('lc-home-');
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.startsWith('https://api.deepseek.com')) return jsonRes({ error: { message: 'Authentication Fails', type: 'authentication_error' } }, 401);
      if (u.startsWith('https://api.x.ai')) return jsonRes({ data: [{ id: 'grok-5', created: 1_800_000_000 }] });
      return jsonRes({}, 404);
    });
    const rt = await createRuntime({
      cwd: tmpDir('lc-cwd-'),
      home,
      version: '1',
      interactive: false,
      env: cleanEnv({ DEEPSEEK_API_KEY: DS_KEY, XAI_API_KEY: 'xai-test-0123456789' }),
      features: [],
      trusted: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const outputs: string[] = [];
    rt.on((e) => {
      if (e.t === 'output') outputs.push(e.text);
    });
    await rt.submit('/model');
    await rt.idle();
    const text = outputs.join('\n');
    expect(text).toContain('DeepSeek · khoá bị từ chối');
    expect(text).toContain('xai:grok-5');
    expect(readLiveSeeds(home).xai?.models.map((x) => x.id)).toContain('grok-5');
    expect(readLiveSeeds(home).deepseek).toBeUndefined();
    await rt.dispose();
  });
});
