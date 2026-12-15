/**
 * Dịch vụ nền «Zalo cá nhân qua Zalo Web» (src/browser/zalo/zaloSw.ts) với `chrome.*` giả và ERP giả:
 * chỉ trang ERP gửi tin được; token / địa chỉ API lạ bị từ chối; chưa đồng ý ở trang xin phép thì không đọc Zalo Web (kể cả khi đã có quyền mọi trang);
 * chỉ trang xin phép ghi được sự đồng ý; tin từ trang khác chat.zalo.me bị bỏ qua; ERP gỡ kết nối (401) thì ngừng ngay; điền thì không bao giờ gửi.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installZalo, ZALO_CONSENT } from '../../src/browser/zalo/zaloSw';
import {
  apiFor,
  AUTO,
  autoGate,
  emptyLedger,
  erpOriginOk,
  isSelfName,
  isSystemName,
  MAX_TEXT,
  reactionCode,
  readDayLabel,
  sendGate,
  tidyLedger,
  unreadCount,
  ZALO_CONSENT_V,
  ZALO_KEY,
  zaloUrl,
} from '../../src/browser/zalo/protocol';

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

  it('(0.7.30) đồng ý của bản cũ (v1: chưa nói danh sách nhóm, «Trả lời tự động») không đủ: gỡ mã trong trang, ERP thấy chưa được phép, phải đồng ý lại', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    expect(t.local.m.get(ZALO_CONSENT)).toMatchObject({ v: ZALO_CONSENT_V });
    expect(t.scripts).toHaveLength(1);
    t.local.m.set(ZALO_CONSENT, { v: 1, at: 1 }); // như người đã đồng ý ở 0.7.28 / 0.7.29
    expect(await t.sw.ensureScript()).toBe(false);
    expect(t.scripts).toEqual([]);
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { linked: true, permission: false } });
    expect(await t.fromZalo({ type: 'lc-zalo-state' })).toEqual({ linked: false });
    expect(await t.fromConnect({ type: 'lc-zalo-granted' })).toEqual({ ok: true });
    expect(t.scripts).toHaveLength(1);
  });

  async function ready(): Promise<void> {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    await t.fromZalo({ type: 'lc-zalo-hello', me: { external_id: '6827393651837372474' } });
    t.log.fetches.length = 0;
  }

  it('(0.7.30) danh sách cuộc trò chuyện → /conversations: chỉ mã người / nhóm, ảnh chỉ https, chưa đọc 0..999, thứ tự đánh lại từ 0', async () => {
    await ready();
    t.erp.push({ status: 200, body: { kept: 3 } });
    const r = await t.fromZalo({
      type: 'lc-zalo-convs',
      full: true,
      items: [
        { peer_id: '1234567890123456', name: 'Chị Lan', avatar: 'https://s120-ava-talk.zadn.vn/a.jpg', preview: 'Chào em', mine: false, unread: 2, time: '5 phút', group: false, order: 0 },
        { peer_id: '-1000', name: 'Lời mời kết bạn', avatar: null, preview: '', mine: false, unread: 0, time: null, group: false, order: 1 },
        { peer_id: 'g99887766', name: 'Nhóm Bạn Bè', avatar: 'http://khong-https.example/a.jpg', preview: 'Anh A: alo', mine: false, unread: 5000, time: 'Hôm qua', group: false, order: 2 },
        { peer_id: '2234567890123456', name: 'Anh Minh', avatar: `https://s120-ava-talk.zadn.vn/${'x'.repeat(600)}.jpg`, preview: 'Ok anh', mine: true, unread: -3, time: '14/12', order: 3 },
        { peer_id: '4234567890123456', name: 'Zalo Official Account', avatar: null, preview: 'Chào mừng', mine: false, unread: 1, time: '13/12', official: true, order: 4 },
        { peer_id: '6827393651837372474', name: 'Cloud của tôi', avatar: null, preview: 'ghi chú', mine: true, unread: 0, time: '12/12', self: true, order: 5 },
      ],
    });
    expect(r).toEqual({ ok: true, kept: 3 });
    expect(t.log.fetches[0].url).toBe(`${ERP}/api/v1/zalo/personal/7/conversations`);
    const body = JSON.parse(String(t.log.fetches[0].init.body));
    expect(body.full).toBe(true);
    const plain = { official: false, self: false };
    expect(body.items).toEqual([
      { peer_id: '1234567890123456', name: 'Chị Lan', avatar: 'https://s120-ava-talk.zadn.vn/a.jpg', preview: 'Chào em', mine: false, unread: 2, time: '5 phút', group: false, ...plain, order: 0 },
      { peer_id: 'g99887766', name: 'Nhóm Bạn Bè', avatar: null, preview: 'Anh A: alo', mine: false, unread: 999, time: 'Hôm qua', group: true, ...plain, order: 1 },
      { peer_id: '2234567890123456', name: 'Anh Minh', avatar: null, preview: 'Ok anh', mine: true, unread: 0, time: '14/12', group: false, ...plain, order: 2 },
      { peer_id: '4234567890123456', name: 'Zalo Official Account', avatar: null, preview: 'Chào mừng', mine: false, unread: 1, time: '13/12', group: false, official: true, self: false, order: 3 },
      { peer_id: '6827393651837372474', name: 'Cloud của tôi', avatar: null, preview: 'ghi chú', mine: true, unread: 0, time: '12/12', group: false, official: false, self: true, order: 4 },
    ]);
  });

  it('(0.7.30) ERP chưa có /conversations (404 không phải lỗi Zalo): báo «missing», KHÔNG quên tài khoản, KHÔNG hiện lỗi ở ERP; 404 lỗi Zalo: quên tài khoản', async () => {
    await ready();
    t.erp.push({ status: 404, body: { detail: 'Not Found' } });
    expect(await t.fromZalo({ type: 'lc-zalo-convs', items: [{ peer_id: '1234567890123456', name: 'A' }] })).toEqual({ ok: false, error: 'missing' });
    expect((await t.fromErp({ type: 'locaith.ping' })) as object).toMatchObject({ zalo: { error: null } });
    t.erp.push({ status: 404, body: { detail: 'Not Found' } });
    expect(await t.fromZalo({ type: 'lc-zalo-waiting' })).toEqual({ ok: false, error: 'missing' });
    t.erp.push({ status: 404, body: { detail: 'zalo_error:Tiện ích này không giữ Zalo đó.' } });
    expect(await t.fromZalo({ type: 'lc-zalo-convs', items: [{ peer_id: '1234567890123456', name: 'A' }] })).toEqual({ ok: false, error: 'account' });
    expect(await t.fromZalo({ type: 'lc-zalo-waiting' })).toEqual({ ok: false, error: 'account' });
  });

  it('(0.7.30) câu chờ gửi: mã trong trang CHỈ nhận câu «tự gửi» cho một người — không câu thường (người dùng tự Enter), không câu của nhóm', async () => {
    await ready();
    t.erp.push({
      status: 200,
      body: {
        items: [
          { id: 11, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ em chào chị', auto: false, group: false },
          { id: 12, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ shop còn hàng ạ', auto: true, group: false },
          { id: 13, peer_id: 'g99887766', peer_name: 'Nhóm', text: 'Chào cả nhà', auto: true, group: false },
          { id: 14, peer_id: '2234567890123456', peer_name: 'Anh Minh', text: 'Dạ', auto: true, group: true },
          { id: '15', peer_id: '2234567890123456', peer_name: 'Anh Minh', text: 'mã lạ', auto: true, group: false },
          { id: 16, peer_id: '2234567890123456', peer_name: 'Anh Minh', text: '   ', auto: true, group: false },
        ],
      },
    });
    expect(await t.fromZalo({ type: 'lc-zalo-waiting' })).toEqual({
      ok: true,
      items: [{ id: 12, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ shop còn hàng ạ', auto: true, group: false, send: false }],
    });
    expect(t.log.fetches[0].url).toBe(`${ERP}/api/v1/zalo/personal/7/waiting`);
    expect(t.log.fetches[0].init.method).toBe('GET');
  });

  it('(0.7.30) tin: `history` và giờ đi qua; nhóm mang `group` và tên người viết (tin của mình thì không); lịch sử của mã lạ bị bỏ; ảnh không https thì bỏ', async () => {
    await ready();
    t.erp.push({ status: 200, body: { kept: 5 } });
    await t.fromZalo({
      type: 'lc-zalo-inbound',
      items: [
        { id: 'zw:700000001', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Chào em', history: true, at: '2026-12-15T09:30:00+07:00', peer_avatar: 'http://a.example/x.jpg' },
        { id: 'zw:700000002', peer_id: 'g99887766', peer_name: 'Nhóm', text: 'alo', history: true, sender: 'Anh A', group: false },
        { id: 'zw:700000004', peer_id: 'g99887766', peer_name: 'Nhóm', text: 'ok cả nhà', mine: true, sender: 'Bạn' },
        { id: 'zw:700000005', peer_id: '-1000', peer_name: 'Lời mời', text: 'kết bạn nhé', history: true },
        { id: 'zw:700000003', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Mai giao nhé', history: 'yes', at: 'không phải giờ', sender: 'Chị Lan' },
        { id: 'zp:4234567890123456:1', peer_id: '4234567890123456', peer_name: 'Zalo Official Account', text: 'Chào mừng', official: true },
      ],
    });
    const sent = JSON.parse(String(t.log.fetches[0].init.body)).items;
    expect(sent).toEqual([
      { id: 'zw:700000001', peer_id: '1234567890123456', peer_name: 'Chị Lan', peer_avatar: null, text: 'Chào em', mine: false, history: true, at: '2026-12-15T09:30:00+07:00' },
      { id: 'zw:700000002', peer_id: 'g99887766', peer_name: 'Nhóm', peer_avatar: null, text: 'alo', mine: false, history: true, group: true, sender: 'Anh A' },
      { id: 'zw:700000004', peer_id: 'g99887766', peer_name: 'Nhóm', peer_avatar: null, text: 'ok cả nhà', mine: true, group: true },
      { id: 'zw:700000003', peer_id: '1234567890123456', peer_name: 'Chị Lan', peer_avatar: null, text: 'Mai giao nhé', mine: false },
      { id: 'zp:4234567890123456:1', peer_id: '4234567890123456', peer_name: 'Zalo Official Account', peer_avatar: null, text: 'Chào mừng', mine: false, official: true },
    ]);
  });

  it('(0.7.32) tin có ảnh / sticker: chỉ đường dẫn https trên máy chủ Zalo (blob:, data:, trang khác thì bỏ), tối đa 12; tin chỉ có ảnh hợp lệ thì chữ rỗng vẫn đi; không chữ, không ảnh hợp lệ thì bỏ', async () => {
    await ready();
    t.erp.push({ status: 200, body: { kept: 2 } });
    const many = Array.from({ length: 14 }, (_, i) => ({ kind: 'image', url: `https://f20-zpc.zdn.vn/a/${i}.jpg`, w: 300, h: 200 }));
    await t.fromZalo({
      type: 'lc-zalo-inbound',
      items: [
        { id: 'zw:800000001', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: '', attachments: many },
        { id: 'zw:800000002', peer_id: '1234567890123456', peer_name: 'Chị Lan', text: '', attachments: [{ kind: 'image', url: 'blob:https://chat.zalo.me/x' }, { kind: 'image', url: 'data:image/png;base64,AAA' }, { kind: 'image', url: 'https://trang-la.example/a.jpg' }] },
        { id: 'zw:800000003', peer_id: 'g99887766', peer_name: 'Nhóm', text: 'ảnh nè', sender: 'Anh A', attachments: [{ kind: 'sticker', url: 'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=1', name: 'x'.repeat(300) }, { kind: 'lạ', url: 'https://f20-zpc.zdn.vn/b.jpg' }] },
      ],
    });
    const sent = JSON.parse(String(t.log.fetches[0].init.body)).items;
    expect(sent.map((i: { id: string }) => i.id)).toEqual(['zw:800000001', 'zw:800000003']);
    expect(sent[0].attachments).toHaveLength(12);
    expect(sent[0].attachments[0]).toEqual({ kind: 'image', url: 'https://f20-zpc.zdn.vn/a/0.jpg', w: 300, h: 200 });
    expect(sent[1].attachments).toEqual([{ kind: 'sticker', url: 'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=1', name: 'x'.repeat(190) }]);
  });

  it('(0.7.32) thả cảm xúc: emoji thật hay mã của Zalo; mã lạ bỏ; số đếm ≥ 1; `[]` (không còn ai thả) vẫn gửi; không có trường thì không gửi', async () => {
    await ready();
    t.erp.push({ status: 200, body: { kept: 0 } });
    await t.fromZalo({
      type: 'lc-zalo-inbound',
      items: [
        { id: 'zw:800000011', peer_id: '1234567890123456', text: 'Chào', history: true, reactions: [{ emoji: '/-heart', count: 2, mine: true }, { emoji: '❤️', count: 0 }, { emoji: '<script>', count: 3 }, { emoji: ':>', count: 1.6 }] },
        { id: 'zw:800000012', peer_id: '1234567890123456', text: 'Ok', history: true, reactions: [] },
        { id: 'zw:800000013', peer_id: '1234567890123456', text: 'Không biết' },
      ],
    });
    const sent = JSON.parse(String(t.log.fetches[0].init.body)).items;
    expect(sent[0].reactions).toEqual([
      { emoji: '/-heart', count: 2, mine: true },
      { emoji: '❤️', count: 1, mine: false },
      { emoji: ':>', count: 2, mine: false },
    ]);
    expect(sent[1].reactions).toEqual([]);
    expect('reactions' in sent[2]).toBe(false);
  });

  it('(0.7.32) mẫu cấu trúc chỗ chưa đọc được tới trang ERP (`zalo.dom`): chỉ thẻ, tên lớp, data-component; chuỗi có chữ lạ / đường dẫn bị bỏ', async () => {
    await ready();
    await t.fromZalo({
      type: 'lc-zalo-health',
      health: {
        state: 'reading',
        list: true,
        input: true,
        me: 'uid',
        dom: { bubbles: ['div.chat-message[dc=bubble-message]{div.location-card{div.map}}', 'div{img} https://f20-zpc.zdn.vn/x.jpg', 'span Chị Lan'], reaction: 'div.chat-item{div.msg-reaction}', row: 'div{div.conv-item}', extra: 'x' },
      },
    });
    const ping = (await t.fromErp({ type: 'locaith.ping' })) as { zalo: { dom: Record<string, unknown>; features: string[] } };
    expect(ping.zalo.dom).toEqual({ bubbles: ['div.chat-message[dc=bubble-message]{div.location-card{div.map}}'], reaction: 'div.chat-item{div.msg-reaction}', row: 'div{div.conv-item}' });
    expect(ping.zalo.features).toEqual(expect.arrayContaining(['attachments', 'reactions']));
  });

  it('(0.7.31) câu «Gửi» người dùng bấm trong ERP (`send`) tới mã trong trang: cho một người hay một nhóm (kèm giờ vào hàng chờ); `send` thắng `auto`; mã lạ thì không', async () => {
    await ready();
    t.erp.push({
      status: 200,
      body: {
        items: [
          { id: 21, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ em gửi chị báo giá', auto: false, group: false, send: true, at: '2026-12-15T22:50:00+07:00' },
          { id: 22, peer_id: 'g99887766', peer_name: 'Nhóm', text: 'Chiều nay họp nhé', auto: false, group: true, send: true },
          { id: 23, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'auto và send', auto: true, group: false, send: true },
          { id: 24, peer_id: '-1000', peer_name: 'Lạ', text: 'không gửi', send: true },
          { id: 25, peer_id: '2234567890123456', peer_name: 'Anh Minh', text: 'câu thường', auto: false, group: false, send: false },
        ],
      },
    });
    expect(await t.fromZalo({ type: 'lc-zalo-waiting' })).toEqual({
      ok: true,
      items: [
        { id: 21, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'Dạ em gửi chị báo giá', auto: false, group: false, send: true, at: '2026-12-15T22:50:00+07:00' },
        { id: 22, peer_id: 'g99887766', peer_name: 'Nhóm', text: 'Chiều nay họp nhé', auto: false, group: true, send: true },
        { id: 23, peer_id: '1234567890123456', peer_name: 'Chị Lan', text: 'auto và send', auto: false, group: false, send: true },
      ],
    });
  });

  it('(0.7.31) ERP gõ cửa (`locaith.zalo.kick`): báo mã trong mọi tab Zalo Web đang mở, KHÔNG đưa tab lên, không mở tab mới; chưa mở Zalo Web thì nói rõ', async () => {
    await t.fromErp(link);
    await t.fromConnect({ type: 'lc-zalo-granted' });
    t.log.created.length = 0;
    expect(await t.fromErp({ type: 'locaith.zalo.kick' })).toEqual({ ok: false, error: 'closed', tabs: 0 });
    const zaloTab = t.addTab('https://chat.zalo.me/');
    expect(await t.fromErp({ type: 'locaith.zalo.kick' })).toEqual({ ok: true, tabs: 1 });
    expect(t.log.sent.filter((x) => x.m.type === 'lc-zalo-kick').map((x) => x.tabId)).toEqual([zaloTab]);
    expect(t.log.activated).toEqual([]);
    expect(t.log.created).toEqual([]);
    // trang khác không gõ cửa được
    expect(await t.fromErp({ type: 'locaith.zalo.kick' }, 'https://trang-la.example')).toBe('(không ai trả lời)');
  });

  it('(0.7.31) mã trong Zalo Web nhờ gõ cửa lại sau một lúc: dịch vụ nền gửi `lc-zalo-kick` về đúng tab đó (tối thiểu 0,5 giây)', async () => {
    await ready();
    expect(await t.fromZalo({ type: 'lc-zalo-later', ms: 10 })).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 650));
    expect(t.log.sent.filter((x) => x.m.type === 'lc-zalo-kick').map((x) => x.tabId)).toEqual([900]);
  });

  it('(0.7.31) trạng thái danh sách đi kèm báo cáo sức khoẻ và tới trang ERP (`zalo.sync`: chỉ trạng thái, lý do, số đếm); ERP lỗi khi nhận danh sách: báo mã HTTP', async () => {
    await ready();
    await t.fromZalo({ type: 'lc-zalo-health', health: { state: 'reading', list: true, input: true, me: 'uid', sync: { state: 'waiting', reason: 'scroll', top: 312.4, text: 'không được lọt' } } });
    const ping = (await t.fromErp({ type: 'locaith.ping' })) as { zalo: { sync: Record<string, unknown>; features: string[] } };
    expect(ping.zalo.sync).toMatchObject({ state: 'waiting', reason: 'scroll', top: 312 });
    expect(ping.zalo.sync.text).toBeUndefined();
    expect(ping.zalo.features).toEqual(expect.arrayContaining(['conversations', 'send', 'kick']));
    t.erp.push({ status: 500, body: { detail: 'Internal Server Error' } });
    expect(await t.fromZalo({ type: 'lc-zalo-convs', items: [{ peer_id: '1234567890123456', name: 'A' }] })).toEqual({ ok: false, error: 'http', status: 500 });
  });
});

describe('(0.7.30) «Trả lời tự động»: chốt và sổ', () => {
  const ITEM = { peer_id: '1234567890123456', group: false };
  const lim = { ...AUTO, gapMs: 30_000, perHour: 20 };
  it('không bao giờ vào nhóm hay mã lạ; quá 20 tin một giờ thì thôi; cách lần trước ít nhất 30 giây; Zalo Web đang có người dùng thì chờ', () => {
    const now = 10_000_000;
    expect(autoGate(emptyLedger(), now, ITEM, true, lim)).toBe('ok');
    expect(autoGate(emptyLedger(), now, { peer_id: 'g99887766' }, true, lim)).toBe('auto:group');
    expect(autoGate(emptyLedger(), now, { peer_id: '1234567890123456', group: true }, true, lim)).toBe('auto:group');
    expect(autoGate(emptyLedger(), now, { peer_id: '-1000' }, true, lim)).toBe('auto:group');
    expect(autoGate(emptyLedger(), now, ITEM, false, lim)).toBe('auto:idle');
    expect(autoGate({ ...emptyLedger(), sent: [now - 29_000] }, now, ITEM, true, lim)).toBe('auto:gap');
    expect(autoGate({ ...emptyLedger(), sent: [now - 31_000] }, now, ITEM, true, lim)).toBe('ok');
    const twenty = Array.from({ length: 20 }, (_, i) => now - 3_500_000 + i * 60_000);
    expect(autoGate({ ...emptyLedger(), sent: twenty }, now, ITEM, true, lim)).toBe('auto:hour');
    expect(autoGate({ ...emptyLedger(), sent: twenty.slice(1) }, now, ITEM, true, lim)).toBe('ok');
    // quá một giờ thì không tính
    expect(autoGate({ ...emptyLedger(), sent: twenty.map((x) => x - 200_000) }, now, ITEM, true, lim)).toBe('ok');
  });

  it('(0.7.31) câu «Gửi» người dùng bấm: tối đa 120 lần một giờ (chặn vòng lặp lỗi), cách nhau 3 giây, tab đang hiện mà người dùng đang gõ thì chờ', () => {
    const now = 50_000_000;
    expect(sendGate(emptyLedger(), now, true)).toBe('ok');
    expect(sendGate(emptyLedger(), now, false)).toBe('send:busy');
    expect(sendGate({ ...emptyLedger(), sends: [now - 2000] }, now, true)).toBe('send:gap');
    expect(sendGate({ ...emptyLedger(), sends: [now - 3500] }, now, true)).toBe('ok');
    expect(sendGate({ ...emptyLedger(), sends: Array.from({ length: 120 }, (_, i) => now - 3_000_000 + i * 20_000) }, now, true)).toBe('send:hour');
    // lần tự trả lời không tính vào giới hạn của câu «Gửi», và ngược lại
    expect(sendGate({ ...emptyLedger(), sent: [now - 1000] }, now, true)).toBe('ok');
    expect(autoGate({ ...emptyLedger(), sends: [now - 1000] }, now, ITEM, true, lim)).toBe('ok');
  });

  it('sổ đọc từ bộ nhớ: hỏng thì thành sổ trống; bỏ lần gửi quá một giờ, kết quả quá hai ngày', () => {
    const now = 100 * 86_400_000;
    expect(tidyLedger(null, now)).toEqual(emptyLedger());
    expect(tidyLedger('hỏng', now)).toEqual(emptyLedger());
    const l = tidyLedger(
      { sent: [now - 10, now - 4_000_000, 'x'], done: { '1': { at: now - 1000, r: 'auto:sent' }, '2': { at: now - 3 * 86_400_000, r: 'auto:sent' }, '3': 'x' }, tries: { '4': { at: now, n: 1 } } },
      now,
    );
    expect(l).toEqual({ sent: [now - 10], done: { '1': { at: now - 1000, r: 'auto:sent' } }, tries: { '4': { at: now, n: 1 } }, sends: [] });
    expect(tidyLedger({ sends: [now - 5, now - 3_700_000] }, now).sends).toEqual([now - 5]);
  });

  it('nhãn ngày giờ của Zalo Web: «Hôm nay», «Hôm qua», «14/12», «14/12/2026», thứ trong tuần, chỉ giờ; lạ thì null', () => {
    const now = new Date(2026, 11, 15, 21, 30); // thứ Ba 15/12/2026
    const at = (label: string) => {
      const r = readDayLabel(label, now);
      return r ? [r.day.getFullYear(), r.day.getMonth() + 1, r.day.getDate(), r.clock ? `${r.clock.h}:${r.clock.m}` : null] : null;
    };
    expect(at('10:25 Hôm nay')).toEqual([2026, 12, 15, '10:25']);
    expect(at('Hôm qua')).toEqual([2026, 12, 14, null]);
    expect(at('09:05 14/12/2026')).toEqual([2026, 12, 14, '9:5']);
    expect(at('20/12')).toEqual([2025, 12, 20, null]); // chưa tới: năm trước
    expect(at('Thứ Hai')).toEqual([2026, 12, 14, null]);
    expect(at('Thứ 3')).toEqual([2026, 12, 8, null]); // hôm nay là thứ Ba: thứ Ba tuần trước
    expect(at('08:15')).toEqual([2026, 12, 15, '8:15']);
    expect(at('Tin nhắn đã được mã hoá')).toBeNull();
    expect(at('31/02')).toBeNull(); // ngày không có thật
  });

  it('(0.7.32) đường dẫn ảnh: chỉ https trên máy chủ Zalo; mã cảm xúc của Zalo hay emoji thật', () => {
    expect(zaloUrl('https://f20-zpc.zdn.vn/a.jpg')).toBe('https://f20-zpc.zdn.vn/a.jpg');
    expect(zaloUrl('https://zalo-api.zadn.vn/api/x?eid=1')).toBe('https://zalo-api.zadn.vn/api/x?eid=1');
    expect(zaloUrl('https://chat.zalo.me/a.png')).toBe('https://chat.zalo.me/a.png');
    expect(zaloUrl('http://f20-zpc.zdn.vn/a.jpg')).toBeNull();
    expect(zaloUrl('blob:https://chat.zalo.me/x')).toBeNull();
    expect(zaloUrl('https://zdn.vn.trang-la.example/a.jpg')).toBeNull();
    expect(zaloUrl('https://evilzdn.vn/a.jpg')).toBeNull();
    for (const ok of ['/-heart', '/-strong', ':>', ':o', ':-((', ':-h', '❤️', '👍', '😂', '👍🏻']) expect(reactionCode(ok)).toBe(ok);
    for (const bad of ['', 'heart', '<b>', '/-', 'a😂', 'x'.repeat(20)]) expect(reactionCode(bad)).toBeNull();
  });

  it('tài khoản hệ thống, cuộc với chính mình: nhận ra theo tên', () => {
    expect(isSystemName('Zalo Official Account')).toBe(true);
    expect(isSystemName('Game Center')).toBe(true);
    expect(isSystemName('Zalo OA Notification')).toBe(true);
    expect(isSystemName('Chị Lan')).toBe(false);
    expect(isSelfName('Cloud của tôi')).toBe(true);
    expect(isSelfName('My Documents')).toBe(true);
    expect(isSelfName('Anh Minh')).toBe(false);
  });

  it('số chưa đọc trên huy hiệu Zalo: «3», «5+», «99+»; dấu chưa đọc không số = 1; không có = 0', () => {
    expect(unreadCount('3', true)).toBe(3);
    expect(unreadCount('5+', true)).toBe(5);
    expect(unreadCount('99+', true)).toBe(99);
    expect(unreadCount('', true)).toBe(1);
    expect(unreadCount(null, true)).toBe(1);
    expect(unreadCount(null, false)).toBe(0);
  });
});
