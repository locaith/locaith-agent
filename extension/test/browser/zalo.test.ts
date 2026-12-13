/**
 * Dịch vụ nền «Zalo cá nhân qua Zalo Web» (src/browser/zalo/zaloSw.ts) với `chrome.*` giả và ERP giả:
 * chỉ trang ERP gửi tin được; token / địa chỉ API lạ bị từ chối; chưa đồng ý ở trang xin phép thì không đọc Zalo Web (kể cả khi đã có quyền mọi trang);
 * chỉ trang xin phép ghi được sự đồng ý; tin từ trang khác chat.zalo.me bị bỏ qua; ERP gỡ kết nối (401) thì ngừng ngay; điền thì không bao giờ gửi.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installZalo, ZALO_CONSENT } from '../../src/browser/zalo/zaloSw';
import { apiFor, erpOriginOk, MAX_TEXT, ZALO_KEY } from '../../src/browser/zalo/protocol';

const EXT = 'z'.repeat(32);
const ERP = 'https://vanhanh.locaith.com';
// phần giữa như token thật của ERP: base64url của {"lid":5,"n":"…","typ":"erp_zalo","wid":2}
const TOKEN = `erpv1.${btoa(JSON.stringify({ lid: 5, n: 'x1y2z3', typ: 'erp_zalo', wid: 2 })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${'b'.repeat(43)}`;
type Listener = (m: unknown, sender: Record<string, unknown>, reply: (r: unknown) => void) => boolean | void;

function area() {
  const m = new Map<string, unknown>();
  const keys = (k?: string | string[] | null) => (k == null ? [...m.keys()] : Array.isArray(k) ? k : [k]);
  return {
    m,
    get: async (k?: string | string[]) => Object.fromEntries(keys(k).filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))])),
    set: async (o: Record<string, unknown>) => void Object.entries(o).forEach(([k, v]) => m.set(k, structuredClone(v))),
    remove: async (k: string | string[]) => void keys(k).forEach((x) => m.delete(x)),
  };
}

function setup(opts: { granted?: boolean } = {}) {
  const local = area();
  const ext: Listener[] = [];
  const internal: Listener[] = [];
  let granted = opts.granted ?? true;
  const removed: (() => void)[] = [];
  const installed: ((d: { reason: string }) => void)[] = [];
  /** lần trả lời 'lc-zalo-alive' kế tiếp (null = trong trang chưa có mã) */
  const aliveAnswers: (Record<string, unknown> | null)[] = [];
  let scripts: { id: string; matches: string[]; js: string[] }[] = [];
  const log = { created: [] as string[], executed: [] as number[], sent: [] as { tabId: number; m: Record<string, unknown> }[], activated: [] as number[], fetches: [] as { url: string; init: RequestInit }[] };
  let tabs: { id: number; windowId: number; url: string }[] = [];
  const answers: ((m: Record<string, unknown>) => unknown)[] = [];
  const erp: { status: number; body: unknown }[] = [];
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: EXT,
      getURL: (p: string) => `chrome-extension://${EXT}/${p}`,
      getManifest: () => ({ version: '0.7.28' }),
      onMessageExternal: { addListener: (l: Listener) => void ext.push(l) },
      onMessage: { addListener: (l: Listener) => void internal.push(l) },
      onInstalled: { addListener: (f: (d: { reason: string }) => void) => void installed.push(f) },
    },
    storage: { local },
    permissions: {
      contains: async () => granted,
      onAdded: { addListener: () => undefined },
      onRemoved: { addListener: (f: () => void) => void removed.push(f) },
    },
    scripting: {
      getRegisteredContentScripts: async () => scripts.map((s) => ({ ...s })),
      registerContentScripts: async (s: typeof scripts) => void (scripts = [...scripts, ...s]),
      unregisterContentScripts: async () => void (scripts = []),
      executeScript: async (o: { target: { tabId: number } }) => void log.executed.push(o.target.tabId),
    },
    tabs: {
      query: async (q: { url?: string }) => (q.url === 'https://chat.zalo.me/*' ? tabs.filter((t) => t.url.startsWith('https://chat.zalo.me/')) : tabs),
      create: async (o: { url: string }) => {
        log.created.push(o.url);
        const t = { id: 500 + tabs.length, windowId: 1, url: o.url };
        tabs.push(t);
        return t;
      },
      update: async (id: number) => void log.activated.push(id),
      sendMessage: async (tabId: number, m: Record<string, unknown>) => {
        log.sent.push({ tabId, m });
        if (m.type === 'lc-zalo-alive') return aliveAnswers.length ? aliveAnswers.shift() : { alive: true, ready: true };
        return answers.shift()?.(m) ?? { ok: true };
      },
    },
    windows: { update: async () => undefined },
  };
  const fetch = (async (url: string, init: RequestInit) => {
    log.fetches.push({ url, init });
    const next = erp.shift() ?? { status: 200, body: { id: 7, name: 'Bạn Thử' } };
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  const sw = installZalo({ testBuild: false, fetch, aliveMs: 2000 });
  const call = (listeners: Listener[], m: unknown, sender: Record<string, unknown>) =>
    new Promise<unknown>((resolve) => {
      let async = false;
      for (const l of listeners) if (l(m, sender, resolve) === true) async = true;
      if (!async) resolve('(không ai trả lời)');
    });
  return {
    sw,
    local,
    log,
    erp,
    answers,
    get scripts() {
      return scripts;
    },
    set granted(v: boolean) {
      granted = v;
    },
    addTab: (url: string): number => {
      const id = 900 + tabs.length;
      tabs.push({ id, windowId: 2, url });
      return id;
    },
    fromErp: (m: unknown, origin = ERP) => call(ext, m, { origin, url: `${origin}/zalo` }),
    fromZalo: (m: unknown, url = 'https://chat.zalo.me/') => call(internal, m, { id: EXT, url, tab: { id: 900, url } }),
    fromConnect: (m: unknown) => call(internal, m, { id: EXT, url: `chrome-extension://${EXT}/zalo-connect.html?company=X`, tab: { id: 77 } }),
    permissionRemoved: () => removed.forEach((f) => f()),
    updated: () => installed.forEach((f) => f({ reason: 'update' })),
    aliveAnswers,
  };
}

const link = { type: 'locaith.zalo.link', token: TOKEN, api: `${ERP}/api/v1`, company: 'Công ty Thử' };

describe('Zalo cá nhân qua Zalo Web: dịch vụ nền', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('chỉ trang ERP được hỏi; bản phát hành không nhận 127.0.0.1; địa chỉ API phải thuộc chính trang ERP', async () => {
    expect(await t.fromErp({ type: 'locaith.ping' }, 'https://trang-la.example')).toBe('(không ai trả lời)');
    expect(await t.fromErp({ type: 'locaith.ping' }, 'http://127.0.0.1:8000')).toBe('(không ai trả lời)');
    expect(await t.fromErp({ type: 'locaith.ping' })).toMatchObject({ version: '0.7.28', zalo: { linked: false, permission: false } });
    expect(erpOriginOk('http://127.0.0.1:8000', true)).toBe(true);
    expect(apiFor('https://vanhanh.locaith.com/api/v1/', ERP)).toBe('https://vanhanh.locaith.com/api/v1');
    expect(apiFor('https://khac.example/api/v1', ERP)).toBeNull();
    expect(apiFor('https://vanhanh.locaith.com/khong-phai-api', ERP)).toBeNull();
  });

  it('token lạ, API của máy chủ khác: từ chối, không lưu gì', async () => {
    expect(await t.fromErp({ ...link, token: 'erpv1.ngan.qua' })).toMatchObject({ ok: false });
    expect(await t.fromErp({ ...link, api: 'https://khac.example/api/v1' })).toMatchObject({ ok: false });
    expect(t.local.m.has(ZALO_KEY)).toBe(false);
  });

  it('nối khi chưa đồng ý: lưu token, mở trang xin phép, CHƯA đọc Zalo Web — dù Chrome đã cấp quyền mọi trang cho việc khác', async () => {
    expect(await t.fromErp(link)).toEqual({ ok: true, permission: false });
    expect(t.log.created).toEqual([`chrome-extension://${EXT}/zalo-connect.html?company=C%C3%B4ng%20ty%20Th%E1%BB%AD`]);
    expect(t.scripts).toEqual([]);
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { linked: true, permission: false, company: 'Công ty Thử', link: { id: 5, wid: 2 } } });
  });

  it('chỉ trang xin phép ghi được sự đồng ý; đồng ý thì đăng ký mã cho chat.zalo.me và nạp ngay vào Zalo Web đang mở', async () => {
    await t.fromErp(link);
    const zaloTab = t.addTab('https://chat.zalo.me/');
    expect(await t.fromZalo({ type: 'lc-zalo-granted' })).toBe('(không ai trả lời)');
    expect(t.local.m.has(ZALO_CONSENT)).toBe(false);
    expect(await t.fromConnect({ type: 'lc-zalo-granted' })).toEqual({ ok: true });
    expect(t.scripts.map((s) => [s.id, s.matches, s.js])).toEqual([['lc-zalo', ['https://chat.zalo.me/*'], ['zalo-content.js']]]);
    expect(t.log.executed).toEqual([zaloTab]);
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { linked: true, permission: true } });
  });

  it('mã trong Zalo Web: chào ERP bằng token, rồi đưa tin; tin rỗng bị bỏ; trang khác chat.zalo.me không nói được gì', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    expect(await t.fromZalo({ type: 'lc-zalo-state' }, 'https://chat.zalo.me.evil.example/')).toBe('(không ai trả lời)');
    expect(await t.fromZalo({ type: 'lc-zalo-state' })).toEqual({ linked: true });
    expect(await t.fromZalo({ type: 'lc-zalo-inbound', items: [{ id: 'x', peer_id: '1', text: 'a' }] })).toEqual({ ok: false, error: 'account' });
    expect(await t.fromZalo({ type: 'lc-zalo-hello', me: { external_id: '6827393651837372474', name: 'Bạn Thử', avatar_url: 'https://s120-ava-talk.zadn.vn/me.jpg' } })).toEqual({ ok: true });
    const hello = t.log.fetches[0];
    expect(hello.url).toBe(`${ERP}/api/v1/zalo/personal/hello`);
    expect((hello.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(hello.init.credentials).toBe('omit');
    t.erp.push({ status: 200, body: { kept: 1 } });
    const r = await t.fromZalo({ type: 'lc-zalo-inbound', items: [
      { id: 'zp:1:1', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Mai giao được không em?' },
      { id: 'zp:1:2', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: '   ' },
      { id: 'zp:1:3', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'x'.repeat(MAX_TEXT + 50), mine: 'yes' },
    ] });
    expect(r).toEqual({ ok: true, kept: 1 });
    const sent = JSON.parse(String(t.log.fetches[1].init.body)).items;
    expect(t.log.fetches[1].url).toBe(`${ERP}/api/v1/zalo/personal/7/inbound`);
    expect(sent.map((i: { id: string }) => i.id)).toEqual(['zp:1:1', 'zp:1:3']);
    expect(sent[1].text).toHaveLength(MAX_TEXT);
    expect(sent[1].mine).toBe(false);
  });

  it('ERP gỡ kết nối (401): xoá token, gỡ mã trong trang, báo chưa nối', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    await t.fromZalo({ type: 'lc-zalo-hello', me: { external_id: '6827393651837372474' } });
    t.erp.push({ status: 401, body: { detail: 'zalo_error:Tiện ích chưa được nối, hoặc đã bị gỡ.' } });
    await t.fromZalo({ type: 'lc-zalo-inbound', items: [{ id: 'a', peer_id: '1', text: 'b' }] });
    expect(t.local.m.has(ZALO_KEY)).toBe(false);
    expect(t.scripts).toEqual([]);
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { linked: false } });
  });

  it('lỗi của ERP (vd Zalo đã nối với người khác) hiện lại cho trang ERP', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    t.erp.push({ status: 409, body: { detail: 'zalo_error:Zalo này đã nối với tài khoản của người khác trong công ty.' } });
    expect(await t.fromZalo({ type: 'lc-zalo-hello', me: { external_id: '1' } })).toMatchObject({ ok: false, error: 'Zalo này đã nối với tài khoản của người khác trong công ty.' });
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { error: 'Zalo này đã nối với tài khoản của người khác trong công ty.' } });
  });

  it('điền: chưa đồng ý thì mở trang xin phép; đã đồng ý thì mở Zalo Web, đợi trang sẵn sàng, nhờ điền — chỉ điền, không có lệnh gửi nào', async () => {
    await t.fromErp(link);
    t.log.created.length = 0;
    expect(await t.fromErp({ type: 'locaith.zalo.fill', peer_id: '1', peer_name: 'A', text: 'Chào' })).toMatchObject({ ok: false });
    expect(t.log.created[0]).toContain('zalo-connect.html');
    await t.fromConnect({ type: 'lc-zalo-granted' });
    const zaloTab = t.addTab('https://chat.zalo.me/');
    const r = await t.fromErp({ type: 'locaith.zalo.fill', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ mai em giao ạ' });
    expect(r).toEqual({ ok: true });
    expect(t.log.activated).toContain(zaloTab);
    expect(t.log.sent.every((x) => x.tabId === zaloTab)).toBe(true);
    expect(t.log.sent.map((s) => s.m.type)).toEqual(['lc-zalo-alive', 'lc-zalo-fill']);
    expect(t.log.sent[1].m).toEqual({ type: 'lc-zalo-fill', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ mai em giao ạ' });
  });

  it('điền vào Zalo Web mở từ trước khi có mã trong trang: nạp mã một lần rồi điền', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    const zaloTab = t.addTab('https://chat.zalo.me/');
    t.log.executed.length = 0;
    t.aliveAnswers.push(null);
    expect(await t.fromErp({ type: 'locaith.zalo.fill', peer_id: '1', peer_name: 'A', text: 'Chào' })).toEqual({ ok: true });
    expect(t.log.executed).toEqual([zaloTab]);
  });

  it('tiện ích vừa cập nhật: nạp lại mã vào Zalo Web đang mở (mã cũ đã mất kết nối); chưa đồng ý thì không', async () => {
    await t.fromErp(link);
    const zaloTab = t.addTab('https://chat.zalo.me/');
    t.updated();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.log.executed).toEqual([]);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    t.log.executed.length = 0;
    t.updated();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.log.executed).toEqual([zaloTab]);
  });

  it('Chrome rút quyền chat.zalo.me: gỡ mã trong trang', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    expect(t.scripts).toHaveLength(1);
    t.granted = false;
    t.permissionRemoved();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.scripts).toEqual([]);
  });

  it('không đồng ý: xoá sự đồng ý, gỡ mã trong trang', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    expect(await t.fromConnect({ type: 'lc-zalo-declined' })).toEqual({ ok: true });
    expect(t.local.m.has(ZALO_CONSENT)).toBe(false);
    expect(t.scripts).toEqual([]);
  });
});
