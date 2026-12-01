import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as vscode from 'vscode';
import type { ArtifactRecord } from '../src/core/engine/types';
import { ArtifactPanels } from '../src/host/artifactPanel';
import { ArtifactShareClient, ArtifactShareError } from '../src/host/artifactShare';

/**
 * (0.7.23) Link chia sẻ artifact qua locaith.ai — anh dặn: «tạo artifact và tạo link chia sẻ được cho người khác vào xem link qua locaith.ai».
 * Máy khách cổng (đúng phương thức, đúng token, đọc đúng lỗi) và luồng trong VS Code (xác nhận → tạo → chép link; đã có link → cập nhật / dừng).
 */
const BASE = 'https://studio-api.locaith.com/api/llm/v1';
const TOKEN = 'lat_' + 'a'.repeat(43);
const LINK = 'https://locaith.ai/a/AbCdEfGhIjKlMnOp';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
function fakeFetch(reply: (c: Call) => { status: number; body?: unknown }) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const c: Call = { url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = reply(c);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body } as unknown as Response;
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('ArtifactShareClient', () => {
  it('tạo link: POST …/artifact-share, Bearer token thiết bị, thân JSON {title,type,html}, trả link locaith.ai', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: { token: 'AbCdEfGhIjKlMnOp', url: LINK } }));
    const c = new ArtifactShareClient({ token: () => TOKEN, baseUrl: () => BASE + '/', fetch: f, headers: () => ({ 'X-Locaith-Client': 'vscode/0.7.23' }) });
    const r = await c.create('Bảng giá', 'html', '<!doctype html><html></html>');
    expect(r).toEqual({ token: 'AbCdEfGhIjKlMnOp', url: LINK, updated: undefined });
    expect(calls[0].url).toBe(`${BASE}/artifact-share`);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].headers['X-Locaith-Client']).toBe('vscode/0.7.23');
    expect(calls[0].body).toEqual({ title: 'Bảng giá', type: 'html', html: '<!doctype html><html></html>' });
  });

  it('cập nhật: PUT …/artifact-share/<token>; dừng chia sẻ: DELETE', async () => {
    const { f, calls } = fakeFetch((c) => (c.method === 'DELETE' ? { status: 200, body: { ok: true } } : { status: 200, body: { token: 'AbCdEfGhIjKlMnOp', url: LINK } }));
    const c = new ArtifactShareClient({ token: () => TOKEN, baseUrl: () => BASE, fetch: f });
    await c.update('AbCdEfGhIjKlMnOp', 'T', '<html>');
    await c.remove('AbCdEfGhIjKlMnOp');
    expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([`PUT ${BASE}/artifact-share/AbCdEfGhIjKlMnOp`, `DELETE ${BASE}/artifact-share/AbCdEfGhIjKlMnOp`]);
    expect(calls[0].body).toEqual({ title: 'T', html: '<html>' });
  });

  it('chưa đăng nhập → lỗi cần đăng nhập, không gọi máy chủ', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200 }));
    const e = await new ArtifactShareClient({ token: () => undefined, baseUrl: () => BASE, fetch: f }).create('t', 'html', '<html>').catch((x) => x);
    expect(e).toBeInstanceOf(ArtifactShareError);
    expect(e.needsSignIn).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('đọc lỗi của cổng (401 → cần đăng nhập) và của API (413 → đúng câu máy chủ nói)', async () => {
    const a = await new ArtifactShareClient({
      token: () => TOKEN,
      baseUrl: () => BASE,
      fetch: fakeFetch(() => ({ status: 401, body: { error: { code: 'locaith_unauthorized', message: 'Phiên đăng nhập hết hạn.' } } })).f,
    })
      .create('t', 'html', '<html>')
      .catch((x) => x);
    expect(a.needsSignIn).toBe(true);
    const b = await new ArtifactShareClient({
      token: () => TOKEN,
      baseUrl: () => BASE,
      fetch: fakeFetch(() => ({ status: 413, body: { detail: { code: 'share_too_large', message: 'Artifact quá lớn để chia sẻ.' } } })).f,
    })
      .create('t', 'html', '<html>')
      .catch((x) => x);
    expect(b.status).toBe(413);
    expect(b.code).toBe('share_too_large');
    expect(b.message).toBe('Artifact quá lớn để chia sẻ.');
    expect(b.needsSignIn).toBe(false);
  });

  it('máy chủ trả link KHÔNG phải locaith → không nhận (không chép link lạ cho người dùng)', async () => {
    const e = await new ArtifactShareClient({ token: () => TOKEN, baseUrl: () => BASE, fetch: fakeFetch(() => ({ status: 200, body: { token: 'AbCdEfGhIjKlMnOp', url: 'https://evil.example/a/AbCdEfGhIjKlMnOp' } })).f })
      .create('t', 'html', '<html>')
      .catch((x) => x);
    expect(e.code).toBe('bad_reply');
  });

  it('mất mạng → lỗi «network», không ném lỗi thô', async () => {
    const f = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const e = await new ArtifactShareClient({ token: () => TOKEN, baseUrl: () => BASE, fetch: f }).create('t', 'html', '<html>').catch((x) => x);
    expect(e).toBeInstanceOf(ArtifactShareError);
    expect(e.code).toBe('network');
  });
});

describe('ArtifactPanels.share — luồng trong VS Code', () => {
  const w = vscode.window as unknown as Record<string, unknown>;
  const env = (vscode as unknown as { env: { clipboard: { writeText: (s: string) => Promise<void> }; openExternal: (u: unknown) => Promise<boolean> } }).env;
  let copied: string[];
  let warnings: string[];
  let answers: (string | undefined)[];
  let quick: string | undefined;
  const rec = (): ArtifactRecord => ({ id: 'a1', title: 'Bảng giá quý 4', type: 'html', content: '<h1>Giá</h1>', createdAt: 1, updatedAt: 1, version: 1 });
  const fakeClient = () => {
    const calls: string[] = [];
    let lastHtml = '';
    return {
      calls,
      html: () => lastHtml,
      client: {
        create: async (title: string, type: string, html: string) => {
          calls.push(`create ${title} ${type}`);
          lastHtml = html;
          return { token: 'AbCdEfGhIjKlMnOp', url: LINK };
        },
        update: async (token: string, _t: string, html: string) => {
          calls.push(`update ${token}`);
          lastHtml = html;
          return { token, url: LINK };
        },
        remove: async (token: string) => {
          calls.push(`remove ${token}`);
        },
      },
    };
  };
  const panels = () => new ArtifactPanels(vscode.Uri.file('/ext') as unknown as vscode.Uri, { log() {} } as never);

  beforeEach(() => {
    copied = [];
    warnings = [];
    answers = [];
    quick = undefined;
    w.showWarningMessage = async (msg: string) => {
      warnings.push(msg);
      return answers.shift();
    };
    w.showInformationMessage = async () => undefined;
    w.showErrorMessage = async (msg: string) => {
      warnings.push(`ERR ${msg}`);
      return undefined;
    };
    w.withProgress = async (_o: unknown, fn: () => Promise<unknown>) => fn();
    w.showQuickPick = async (items: { id: string }[]) => items.find((i) => i.id === quick);
    env.clipboard.writeText = async (s: string) => {
      copied.push(s);
    };
  });
  afterEach(() => {
    for (const k of ['showWarningMessage', 'showInformationMessage', 'showErrorMessage', 'withProgress', 'showQuickPick']) delete w[k];
  });

  it('chưa đăng nhập: hỏi đăng nhập, bấm «Đăng nhập» thì gọi đăng nhập; không tạo link', async () => {
    const p = panels();
    const fc = fakeClient();
    let signIns = 0;
    p.attachShare({ client: fc.client, signedIn: () => false, signIn: async () => void signIns++ });
    answers = ['Đăng nhập'];
    await p.share(rec(), { lang: 'vi', onChanged: () => {} });
    expect(warnings[0]).toMatch(/Cần đăng nhập tài khoản Locaith/);
    expect(signIns).toBe(1);
    expect(fc.calls).toEqual([]);
  });

  it('tạo link: hỏi xác nhận (ai có link đều xem được) → gửi TÀI LIỆU ĐÃ DỰNG (CSP + khung sandbox) → lưu link vào artifact → chép link', async () => {
    const p = panels();
    const fc = fakeClient();
    p.attachShare({ client: fc.client, signedIn: () => true, signIn: async () => {} });
    const r = rec();
    let saved = 0;
    answers = ['Tạo link'];
    await p.share(r, { lang: 'vi', onChanged: () => void saved++ });
    expect(warnings[0]).toBe('Tạo link chia sẻ cho «Bảng giá quý 4»?');
    expect(fc.calls).toEqual(['create Bảng giá quý 4 html']);
    expect(fc.html()).toMatch(/Content-Security-Policy/);
    expect(fc.html()).toMatch(/sandbox="allow-scripts"/);
    expect(r.share).toMatchObject({ token: 'AbCdEfGhIjKlMnOp', url: LINK, version: 1 });
    expect(saved).toBe(1);
    expect(copied).toEqual([LINK]);
  });

  it('không xác nhận → không tạo gì', async () => {
    const p = panels();
    const fc = fakeClient();
    p.attachShare({ client: fc.client, signedIn: () => true, signIn: async () => {} });
    answers = [undefined];
    const r = rec();
    await p.share(r, { lang: 'vi', onChanged: () => {} });
    expect(fc.calls).toEqual([]);
    expect(r.share).toBeUndefined();
  });

  it('đã có link, artifact có bản mới: «Cập nhật» giữ nguyên link, ghi version mới', async () => {
    const p = panels();
    const fc = fakeClient();
    p.attachShare({ client: fc.client, signedIn: () => true, signIn: async () => {} });
    const r = { ...rec(), version: 3, share: { token: 'AbCdEfGhIjKlMnOp', url: LINK, at: 1, version: 1 } };
    quick = 'update';
    await p.share(r, { lang: 'en', onChanged: () => {} });
    expect(fc.calls).toEqual(['update AbCdEfGhIjKlMnOp']);
    expect(r.share?.version).toBe(3);
    expect(copied).toEqual([LINK]);
  });

  it('đã có link: «Dừng chia sẻ» hỏi lại rồi xoá trên máy chủ và quên link', async () => {
    const p = panels();
    const fc = fakeClient();
    p.attachShare({ client: fc.client, signedIn: () => true, signIn: async () => {} });
    const r: ArtifactRecord = { ...rec(), share: { token: 'AbCdEfGhIjKlMnOp', url: LINK, at: 1, version: 1 } };
    quick = 'stop';
    answers = ['Dừng chia sẻ'];
    await p.share(r, { lang: 'vi', onChanged: () => {} });
    expect(fc.calls).toEqual(['remove AbCdEfGhIjKlMnOp']);
    expect(r.share).toBeUndefined();
  });

  it('link đã bị xoá ở nơi khác (404 khi cập nhật) → quên link cũ, báo lỗi', async () => {
    const p = panels();
    const fc = fakeClient();
    fc.client.update = async () => {
      throw new ArtifactShareError(404, 'share_not_found', 'Không có link này.');
    };
    p.attachShare({ client: fc.client, signedIn: () => true, signIn: async () => {} });
    const r: ArtifactRecord = { ...rec(), share: { token: 'AbCdEfGhIjKlMnOp', url: LINK, at: 1, version: 1 } };
    quick = 'update';
    await p.share(r, { lang: 'vi', onChanged: () => {} });
    expect(r.share).toBeUndefined();
    expect(warnings.some((x) => x.startsWith('ERR Không chia sẻ được: Không có link này.'))).toBe(true);
  });
});

describe('nút «Chia sẻ link» trên thẻ artifact', () => {
  const card = fs.readFileSync(path.resolve(__dirname, '../webview/src/components/timeline/ArtifactCard.tsx'), 'utf8');
  it('có ở bản VS Code (gửi share_artifact), không có ở bản trình duyệt', () => {
    expect(card).toMatch(/\{platform !== 'browser' && \(\s*<Button variant="secondary" small icon="link" onClick=\{\(\) => post\(\{ type: 'share_artifact', artifactId: block\.artifactId \}\)\}/);
  });
});
