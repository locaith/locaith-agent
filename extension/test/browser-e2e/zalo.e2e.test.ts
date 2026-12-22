/**
 * Kiểm thử đầu-cuối «Zalo cá nhân qua Zalo Web» (0.7.28) trên Chrome / Edge THẬT (headless), bản --test --production (đã nén):
 * một ERP giả (http://127.0.0.1, đúng các đường /zalo/personal/* của ERP thật) và một trang Zalo Web MÔ PHỎNG (test/browser/fixtures/zalo-web.html,
 * phục vụ đúng địa chỉ https://chat.zalo.me/ bằng chặn yêu cầu — không chạm Zalo thật).
 * Đi đúng đường người dùng: ERP nhờ nối → trang xin phép → «Đồng ý» → mở Zalo Web (chưa đăng nhập: chỉ báo) → đăng nhập → ERP nhận ra tài khoản,
 * tin cũ không bị đưa, tin mới của người (không phải nhóm, không phải «đang soạn tin») về ERP → ERP nhờ điền → chữ nằm trong ô nhắn, KHÔNG có Enter
 * → người dùng gửi → ERP nhận tin của chính mình (đủ chữ, có mã tin) → ERP gỡ kết nối (401) → tiện ích ngừng.
 * (0.7.30) Thêm: danh sách cuộc trò chuyện về ERP như Zalo hiện (cả nhóm, ảnh, nhãn giờ, số chưa đọc, thứ tự; không gửi khi đang tìm); mở một cuộc thì
 * các tin chữ đang hiện về ERP làm lịch sử (không với nhóm); «Trả lời tự động»: chỉ câu `auto` cho một người vừa nhắn, chờ rồi hỏi lại ERP, gửi một lần
 * khi Zalo Web để không, giãn cách giữa hai lần, không gửi khi người dùng đang dùng / đã tự trả lời / vừa huỷ trong ERP; Enter không ăn thì bấm nút Gửi.
 * (0.7.31) Bấm «Gửi» trong ERP: câu `send` đi ngay (ERP gõ cửa), trong tab Zalo Web ở nền, cả vào nhóm; không đè chữ soạn dở; chờ người dùng ngừng
 * gõ khi tab đang hiện; ping cho trang ERP biết danh sách về tới đâu (`zalo.sync`).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { type Browser, type Page, type WebWorker } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserEnv } from '../helpers/browserEnv';

const ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE = fs.readFileSync(path.join(ROOT, 'test', 'browser', 'fixtures', 'zalo-web.html'), 'utf8');
const CANDIDATES: [string, string[]][] = [
  ['chrome', [process.env.CHROME_PATH ?? '', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']],
  ['edge', [process.env.EDGE_PATH ?? '', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', '/usr/bin/microsoft-edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']],
];
const BROWSERS = CANDIDATES.map(([name, paths]) => [name, paths.find((p) => p && fs.existsSync(p))] as const).filter((b): b is readonly [string, string] => !!b[1]);

const TOKEN = `erpv1.${'a'.repeat(24)}.${'b'.repeat(43)}`;
const until = async <T>(f: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error('quá hạn chờ điều kiện');
    await new Promise((r) => setTimeout(r, 150));
  }
};

interface Erp {
  port: number;
  hello: Record<string, unknown>[];
  inbound: Record<string, unknown>[];
  /** (0.7.30) mỗi lần tiện ích gửi danh sách cuộc trò chuyện */
  convs: { items: Record<string, unknown>[]; full: unknown }[];
  /** (0.7.30) câu chờ gửi ERP trả cho GET /waiting (tin của chính mình về khớp chữ thì ERP bỏ câu đó, như ERP thật) */
  waiting: Record<string, unknown>[];
  revoked: boolean;
  badAuth: number;
  close(): Promise<void>;
}

/** ERP giả: trang /erp.html gửi tin cho tiện ích như trang ERP thật, và các đường /api/v1/zalo/personal/* (kiểm token). */
function startErp(): Promise<Erp> {
  const erp = { hello: [], inbound: [], convs: [], waiting: [], revoked: false, badAuth: 0 } as unknown as Erp;
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return send(200, {});
    if (req.url?.startsWith('/erp.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>ERP giả</title><script>
        const id = new URLSearchParams(location.search).get('ext');
        window.ext = (m) => new Promise((resolve) => chrome.runtime.sendMessage(id, m, (r) => resolve(chrome.runtime.lastError ? { lastError: chrome.runtime.lastError.message } : r)));
      </script>`);
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.headers.authorization !== `Bearer ${TOKEN}` || erp.revoked) {
        erp.badAuth++;
        return send(401, { detail: 'zalo_error:Tiện ích chưa được nối, hoặc đã bị gỡ.' });
      }
      const body = raw ? JSON.parse(raw) : null;
      if (req.method === 'POST' && req.url === '/api/v1/zalo/personal/hello') {
        erp.hello.push(body);
        return send(200, { id: 7, kind: 'personal', name: body.name });
      }
      if (req.method === 'POST' && req.url === '/api/v1/zalo/personal/7/inbound') {
        erp.inbound.push(...body.items);
        for (const i of body.items) {
          if (!i.mine) continue;
          const w = erp.waiting.findIndex((x) => x.peer_id === i.peer_id && x.text === i.text);
          if (w >= 0) erp.waiting.splice(w, 1);
        }
        return send(200, { kept: body.items.length });
      }
      if (req.method === 'POST' && req.url === '/api/v1/zalo/personal/7/conversations') {
        erp.convs.push({ items: body.items, full: body.full });
        return send(200, { kept: body.items.length });
      }
      if (req.method === 'GET' && req.url === '/api/v1/zalo/personal/7/waiting') return send(200, { items: erp.waiting });
      send(404, { detail: 'not found' });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      erp.port = (server.address() as { port: number }).port;
      erp.close = () => new Promise((r) => server.close(() => r()));
      resolve(erp);
    }),
  );
}

describe.skipIf(BROWSERS.length === 0)('Zalo cá nhân qua Zalo Web (bản trình duyệt) trên trình duyệt thật', () => {
  let dist: string;
  beforeAll(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-e2e-zalo-dist-'));
    execFileSync(process.execPath, [path.join(ROOT, 'esbuild.browser.mjs'), '--test', '--production', `--out=${dist}`], { cwd: ROOT, stdio: 'pipe' });
  }, 120_000);
  afterAll(() => fs.rmSync(dist, { recursive: true, force: true }));

  describe.each(BROWSERS.slice(0, 1))('%s', (name, exe) => {
    let browser: Browser;
    let profile: string;
    let extId: string;
    let erp: Erp;
    let erpPage: Page;
    let zalo: Page;
    let worker: WebWorker;
    const errors: string[] = [];
    const ext = (m: Record<string, unknown>) => erpPage.evaluate((x) => (window as unknown as { ext: (m: unknown) => Promise<unknown> }).ext(x), m) as Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const api = () => `http://127.0.0.1:${erp.port}/api/v1`;

    beforeAll(async () => {
      erp = await startErp();
      profile = fs.mkdtempSync(path.join(os.tmpdir(), `nd-e2e-zalo-${name}-`));
      browser = await puppeteer.launch({ executablePath: exe, headless: true, pipe: true, enableExtensions: true, userDataDir: profile, env: browserEnv(), args: ['--no-first-run', '--no-default-browser-check', '--window-size=1280,900', '--lang=vi'] });
      extId = await browser.installExtension(dist);
      const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${extId}/`));
      worker = (await sw.worker()) as WebWorker;
      erpPage = await browser.newPage();
      await erpPage.goto(`http://127.0.0.1:${erp.port}/erp.html?ext=${extId}`, { waitUntil: 'load' });
    }, 120_000);
    afterAll(async () => {
      await browser?.close().catch(() => undefined);
      await erp?.close();
      fs.rmSync(profile, { recursive: true, force: true });
    });

    it('chưa nối: ERP hỏi thì tiện ích trả lời có Zalo, chưa nối, chưa được phép (quyền mọi trang của bản test KHÔNG thay cho sự đồng ý)', async () => {
      const r = await ext({ type: 'locaith.ping' });
      expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.zalo).toMatchObject({ linked: false, permission: false });
    });

    it('token hay địa chỉ API lạ bị từ chối; địa chỉ API của máy chủ khác bị từ chối', async () => {
      expect(await ext({ type: 'locaith.zalo.link', token: 'khong-hop-le', api: api(), company: 'X' })).toMatchObject({ ok: false });
      expect(await ext({ type: 'locaith.zalo.link', token: TOKEN, api: 'https://may-chu-khac.example/api/v1', company: 'X' })).toMatchObject({ ok: false });
      expect((await ext({ type: 'locaith.ping' })).zalo.linked).toBe(false);
    });

    it('nối → mở trang xin phép (nói rõ đọc gì, gửi đâu, không tự gửi) → «Đồng ý» → đã nối, đã được phép, mã trong trang được đăng ký', async () => {
      const opened = new Promise<Page>((resolve) =>
        browser.on('targetcreated', async (t) => {
          if (t.url().includes('zalo-connect.html')) resolve((await t.page()) as Page);
        }),
      );
      expect(await ext({ type: 'locaith.zalo.link', token: TOKEN, api: api(), company: 'Công ty Thử' })).toEqual({ ok: true, permission: false });
      const page = await opened;
      await page.waitForSelector('#allow');
      const text = await page.$eval('#ask', (el) => (el as HTMLElement).innerText);
      expect(text).toMatch(/Công ty Thử/);
      expect(text).toMatch(/chat\.zalo\.me/);
      expect(text).toMatch(/vanhanh\.locaith\.com/);
      expect(text).toMatch(/tự bấm Enter/);
      expect(text).toMatch(/không mã hoá/);
      expect(text).toMatch(/«Trả lời tự động» trong ERP \(mặc định tắt\)/);
      expect(text).toMatch(/không bao giờ vào nhóm/);
      expect(text).toMatch(/kể cả nhóm/);
      await page.click('#allow');
      await page.waitForSelector('#done:not([hidden])', { timeout: 10_000 });
      const r = await ext({ type: 'locaith.ping' });
      expect(r.zalo).toMatchObject({ linked: true, permission: true, company: 'Công ty Thử' });
      const scripts = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((s) => s.map((x) => x.id)));
      expect(scripts).toEqual(['lc-zalo']);
      await page.close();
    });

    it('Zalo Web chưa đăng nhập: chỉ báo «login», không gọi ERP; điền lúc này trả lời rõ là chưa đăng nhập', async () => {
      zalo = await browser.newPage();
      zalo.on('pageerror', (e: unknown) => errors.push(String(e)));
      await zalo.setRequestInterception(true);
      zalo.on('request', (r) => {
        if (r.url() === 'https://chat.zalo.me/' && r.resourceType() === 'document') void r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: FIXTURE });
        else void r.abort();
      });
      await zalo.goto('https://chat.zalo.me/', { waitUntil: 'load' });
      await until(async () => (await ext({ type: 'locaith.ping' })).zalo.health?.state === 'login');
      expect(erp.hello).toEqual([]);
      await erpPage.bringToFront();
      const r = await ext({ type: 'locaith.zalo.fill', peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Thử' });
      expect(r).toMatchObject({ ok: false });
      expect(r.error).toMatch(/chưa đăng nhập/);
    }, 60_000);

    it('đăng nhập: ERP nhận ra tài khoản (mã tài khoản, tên, ảnh); tin cũ KHÔNG bị đưa về', async () => {
      await zalo.evaluate(() => (window as unknown as { zLogin: () => void }).zLogin());
      await until(() => erp.hello.length > 0);
      expect(erp.hello).toEqual([{ external_id: '6827393651837372474', name: 'Bạn Thử', avatar_url: 'https://s120-ava-talk.zadn.vn/demo/me.jpg' }]);
      await until(async () => (await ext({ type: 'locaith.ping' })).zalo.health?.state === 'reading');
      await new Promise((r) => setTimeout(r, 3000));
      expect(erp.inbound).toEqual([]);
    });

    it('(0.7.30) đăng nhập: ERP nhận NGAY cả danh sách như Zalo hiện — cả nhóm (ảnh ghép thì không có ảnh), tài khoản chính thức, «Cloud của tôi», dòng xem trước bỏ «Bạn:», nhãn giờ, số chưa đọc, thứ tự', async () => {
      await until(() => erp.convs.length > 0);
      expect(erp.convs[0].full).toBe(true);
      const img = (x: string) => `https://s120-ava-talk.zadn.vn/demo/${x}.jpg`;
      const plain = { group: false, official: false, self: false };
      expect(erp.convs[0].items).toEqual([
        { peer_id: '1234567890123456', name: 'Chị Lan Demo', avatar: img('1234567890123456'), preview: 'Chào em', mine: false, unread: 0, time: '5 phút', ...plain, order: 0 },
        { peer_id: 'g99887766', name: 'Nhóm Bạn Bè', avatar: null, preview: 'Anh A: alo', mine: false, unread: 3, time: '10 phút', ...plain, group: true, order: 1 },
        { peer_id: '2234567890123456', name: 'Anh Minh Demo', avatar: img('2234567890123456'), preview: 'Ok anh', mine: true, unread: 0, time: 'Hôm qua', ...plain, order: 2 },
        { peer_id: '3234567890123456', name: 'Cô Hoa Demo', avatar: img('3234567890123456'), preview: 'Hôm qua cô nhắn rồi đó', mine: false, unread: 1, time: '14/12', ...plain, order: 3 },
        { peer_id: '4234567890123456', name: 'Zalo Official Account', avatar: img('4234567890123456'), preview: 'Chào mừng bạn đến với Zalo', mine: false, unread: 0, time: '13/12', ...plain, official: true, order: 4 },
        { peer_id: '6827393651837372474', name: 'Cloud của tôi', avatar: img('6827393651837372474'), preview: 'ghi chú họp', mine: true, unread: 0, time: '12/12', ...plain, self: true, order: 5 },
      ]);
    });

    it('tin mới của một người về ERP; (0.7.30) tin mới của nhóm cũng về, kèm tên người viết; «Đang soạn tin» thì không', async () => {
      await zalo.evaluate(() => {
        const w = window as unknown as { zIncoming: (a: string, b: string, c: string) => void; zTyping: (a: string, b: boolean) => void };
        w.zTyping('1234567890123456', true);
        w.zIncoming('g99887766', 'Nhóm Bạn Bè', 'Anh A: họp lúc 3h nhé');
      });
      await new Promise((r) => setTimeout(r, 2500));
      await zalo.evaluate(() => {
        const w = window as unknown as { zIncoming: (a: string, b: string, c: string) => void; zTyping: (a: string, b: boolean) => void };
        w.zTyping('1234567890123456', false);
        w.zIncoming('1234567890123456', 'Chị Lan Demo', 'Mai giao hàng được không em?');
      });
      await until(() => erp.inbound.some((i) => i.peer_id === '1234567890123456'));
      await new Promise((r) => setTimeout(r, 2500));
      expect(erp.inbound).toHaveLength(2);
      expect(erp.inbound[0]).toMatchObject({ peer_id: 'g99887766', peer_name: 'Nhóm Bạn Bè', text: 'họp lúc 3h nhé', sender: 'Anh A', group: true, mine: false, peer_avatar: null });
      expect(erp.inbound[1]).toMatchObject({ peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Mai giao hàng được không em?', mine: false, peer_avatar: 'https://s120-ava-talk.zadn.vn/demo/1234567890123456.jpg' });
      expect(erp.inbound[1].group).toBeUndefined();
      // danh sách về ERP: «Đang soạn tin» không bao giờ thành dòng xem trước; cuộc vừa có tin lên đầu, nhãn giờ mới
      await until(() => erp.convs.at(-1)?.items[0]?.preview === 'Mai giao hàng được không em?');
      expect(erp.convs.at(-1)?.items[0]).toMatchObject({ peer_id: '1234567890123456', time: 'Vừa xong', order: 0 });
      expect(erp.convs.flatMap((c) => c.items).some((i) => /soạn tin/i.test(String(i.preview)))).toBe(false);
    });

    it('mã trong trang được nạp lại (như sau khi tiện ích cập nhật): chỉ một bản chạy — tin mới chỉ đi một lần', async () => {
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://chat.zalo.me/*' });
        await chrome.scripting.executeScript({ target: { tabId: tab.id as number }, files: ['zalo-content.js'] });
      });
      await new Promise((r) => setTimeout(r, 2500));
      const before = erp.inbound.length;
      await zalo.evaluate(() => (window as unknown as { zIncoming: (a: string, b: string, c: string) => void }).zIncoming('2234567890123456', 'Anh Minh Demo', 'Anh gửi hồ sơ nhé'));
      await until(() => erp.inbound.length > before);
      await new Promise((r) => setTimeout(r, 3000));
      expect(erp.inbound.slice(before).map((i) => i.text)).toEqual(['Anh gửi hồ sơ nhé']);
    });

    it('ERP nhờ điền: mở đúng cuộc trò chuyện, chữ (cả xuống dòng) nằm trong ô nhắn, KHÔNG có Enter; điền lại cùng chữ vẫn được', async () => {
      const text = 'Dạ mai em giao buổi sáng ạ\nEm cảm ơn chị';
      await erpPage.bringToFront();
      const r = await ext({ type: 'locaith.zalo.fill', peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text });
      expect(r).toEqual({ ok: true });
      const state = await zalo.evaluate(() => ({
        box: (document.getElementById('richInput') as HTMLElement).innerText,
        open: document.querySelector('[anim-data-id="1234567890123456"] .conv-item')?.classList.contains('selected'),
        enters: (window as unknown as { enters: number }).enters,
      }));
      expect(state.box.replace(/\n+$/, '')).toBe(text);
      expect(state.open).toBe(true);
      expect(state.enters).toBe(0);
      expect(await ext({ type: 'locaith.zalo.fill', peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text })).toEqual({ ok: true });
    });

    it('người dùng bấm Enter: tin của chính mình về ERP, đủ chữ (từ bong bóng tin, không phải dòng xem trước) và có mã tin của Zalo', async () => {
      const before = erp.inbound.length;
      await zalo.evaluate(() => (window as unknown as { zMine: () => void }).zMine());
      // (0.7.30) mở cuộc là có tin lịch sử về: tìm đúng tin vừa gửi (không phải lịch sử)
      const sent = await until(() => erp.inbound.slice(before).find((i) => i.mine && !i.history));
      expect(sent).toMatchObject({ peer_id: '1234567890123456', mine: true, text: 'Dạ mai em giao buổi sáng ạ\nEm cảm ơn chị' });
      expect(String(sent.id)).toMatch(/^zw:\d{6,}$/);
    });

    it('cuộc khác không ở trong danh sách hiện tại: tìm bằng ô tìm kiếm của Zalo Web rồi điền', async () => {
      await zalo.evaluate(() => {
        (document.getElementById('richInput') as HTMLElement).textContent = '';
        const s = document.getElementById('contact-search-input') as HTMLInputElement;
        s.value = 'Chị Lan';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await erpPage.bringToFront();
      const r = await ext({ type: 'locaith.zalo.fill', peer_id: '2234567890123456', peer_name: 'Anh Minh Demo', text: 'Chào anh Minh' });
      expect(r).toEqual({ ok: true });
      expect(await zalo.$eval('[anim-data-id="2234567890123456"] .conv-item', (el) => el.classList.contains('selected'))).toBe(true);
      expect(await zalo.$eval('#richInput', (el) => (el as HTMLElement).innerText.trim())).toBe('Chào anh Minh');
    });

    it('(0.7.30) đang tìm trong Zalo Web (danh sách là kết quả tìm): KHÔNG gửi danh sách thiếu về ERP', async () => {
      await new Promise((r) => setTimeout(r, 2500));
      expect(erp.convs.length).toBeGreaterThan(1);
      expect(erp.convs.every((c) => c.items.length === 6)).toBe(true);
      const order = await zalo.evaluate(() => (window as unknown as { zOrder: () => string[] }).zOrder());
      await until(() => JSON.stringify(erp.convs.at(-1)?.items.map((i) => i.peer_id)) === JSON.stringify(order));
    });

    it('(0.7.30) mở một cuộc: các tin CHỮ đang hiện về ERP làm lịch sử (cũ trước, có mã tin, bỏ ảnh, giờ từ dòng chia ngày + giờ của tin); nhóm: kèm tên người viết', async () => {
      const before = erp.inbound.length;
      await zalo.click('[anim-data-id="3234567890123456"] .conv-item');
      const hist = await until(() => {
        const h = erp.inbound.slice(before).filter((i) => i.history && i.peer_id === '3234567890123456');
        return h.length >= 2 ? h : null;
      });
      const hoa = { peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', peer_avatar: 'https://s120-ava-talk.zadn.vn/demo/3234567890123456.jpg', history: true };
      expect(hist).toEqual([
        { id: 'zw:700000005', ...hoa, text: 'Dạ cô cần gì ạ', mine: true, at: new Date(2026, 11, 14, 14, 5).toISOString() },
        { id: 'zw:700000003', ...hoa, text: 'Hôm qua cô nhắn rồi đó', mine: false, at: new Date(2026, 11, 14, 14, 7).toISOString() },
      ]);
      const mark = erp.inbound.length;
      await zalo.click('[anim-data-id="g99887766"] .conv-item');
      const group = await until(() => {
        const h = erp.inbound.slice(mark).filter((i) => i.history && i.peer_id === 'g99887766');
        return h.length >= 2 ? h : null;
      });
      const d = new Date();
      const yesterday930 = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 9, 30).toISOString();
      expect(group.map((i) => [i.text, i.sender, i.group, i.mine, i.at])).toEqual([
        ['alo', 'Anh A', true, false, yesterday930],
        ['họp lúc 3h nhé', 'Anh A', true, false, yesterday930],
      ]);
    });

    type Fx = { zIncoming: (a: string, b: string, c: string) => void; zMsgs: (id: string) => { me: boolean; text: string | null }[]; enters: number; buttonClicks: number; sentLog: { peer: string; text: string; at: number }[]; trustedOnly: boolean; slowPaste: number };
    /** chạy `f(window)` trong trang mô phỏng (f chỉ dùng tham số của nó) */
    const fx = <T>(f: (w: Fx) => T) => zalo.evaluate(`(${f.toString()})(window)`) as Promise<T>;
    const incoming = (id: string, name: string, text: string) =>
      zalo.evaluate((a, b, c) => (window as unknown as Fx).zIncoming(a, b, c), id, name, text);
    const sentLog = () => fx((w) => w.sentLog);

    it('(0.7.30) «Trả lời tự động»: câu `auto` cho người vừa nhắn được tự gửi MỘT lần, rồi về ERP (đánh dấu đã gửi), trả lại cuộc đang mở; câu thường và câu của nhóm KHÔNG BAO GIỜ tự gửi', async () => {
      await incoming('3234567890123456', 'Cô Hoa Demo', 'Shop còn áo size M không?');
      await until(() => erp.inbound.some((i) => i.text === 'Shop còn áo size M không?'));
      const log0 = (await sentLog()).length;
      erp.waiting.push(
        { id: 901, peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Câu thường: chờ chị bấm Enter', auto: false, group: false },
        { id: 902, peer_id: 'g99887766', peer_name: 'Nhóm Bạn Bè', text: 'Chào cả nhóm', auto: true, group: true },
        { id: 903, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text: 'Dạ còn ạ, cô lấy mấy cái ạ?', auto: true, group: false },
      );
      const echo = await until(() => erp.inbound.find((i) => i.mine && i.text === 'Dạ còn ạ, cô lấy mấy cái ạ?' && !i.history), 30_000);
      expect(String(echo.id)).toMatch(/^zw:\d{6,}$/);
      expect(erp.waiting.map((w) => w.id)).toEqual([901, 902]);
      await new Promise((r) => setTimeout(r, 6000));
      const log = (await sentLog()).slice(log0);
      expect(log.map((x) => [x.peer, x.text])).toEqual([['3234567890123456', 'Dạ còn ạ, cô lấy mấy cái ạ?']]);
      expect(await fx((w) => w.zMsgs('g99887766').some((m) => m.me))).toBe(false);
      // trả lại cuộc người dùng đang mở (nhóm)
      expect(await zalo.$eval('[anim-data-id="g99887766"] .conv-item', (el) => el.classList.contains('selected'))).toBe(true);
      erp.waiting.length = 0;
    }, 60_000);

    it('(0.7.30) người dùng đang dùng Zalo Web (chuột, phím thật): chờ; để không thì gửi, hai lần tự gửi cách nhau ít nhất giãn cách (4 giây ở bản test)', async () => {
      await zalo.bringToFront();
      const visible = await zalo.evaluate(() => document.visibilityState);
      await incoming('1234567890123456', 'Chị Lan Demo', 'Chị muốn đặt thêm 1 bộ');
      await incoming('3234567890123456', 'Cô Hoa Demo', 'Lấy 2 cái nhé');
      const log0 = (await sentLog()).length;
      erp.waiting.push(
        { id: 904, peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Dạ em lên thêm 1 bộ cho chị ạ', auto: true, group: false },
        { id: 905, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text: 'Dạ em lên đơn 2 cái cho cô ạ', auto: true, group: false },
      );
      if (visible === 'visible') {
        for (let i = 0; i < 14; i++) {
          await zalo.mouse.move(300 + (i % 2) * 40, 300 + i * 10);
          await new Promise((r) => setTimeout(r, 400));
        }
        expect((await sentLog()).length).toBe(log0);
      }
      await until(async () => (await sentLog()).length >= log0 + 2, 40_000);
      const log = (await sentLog()).slice(log0);
      expect(log.map((x) => x.text)).toEqual(['Dạ em lên thêm 1 bộ cho chị ạ', 'Dạ em lên đơn 2 cái cho cô ạ']);
      expect(log[1].at - log[0].at).toBeGreaterThanOrEqual(3500);
      await until(() => erp.waiting.length === 0);
    }, 90_000);

    it('(0.7.30) không tự gửi khi: tin cuối đã là của mình (chỉ TRẢ LỜI), ô nhắn của cuộc đó có chữ người dùng soạn dở (giữ nguyên), người dùng huỷ trong ERP lúc đang chờ', async () => {
      const log0 = (await sentLog()).length;
      // Chị Lan: tin cuối là câu vừa tự gửi (bài trên) — không nhắn thêm khi người kia chưa nói gì
      erp.waiting.push({ id: 906, peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Dạ chị cần thêm gì không ạ', auto: true, group: false });
      // Anh Minh: ô nhắn còn «Chào anh Minh» người dùng điền mà chưa gửi (bài «tìm bằng ô tìm kiếm»)
      await incoming('2234567890123456', 'Anh Minh Demo', 'Thôi khỏi em');
      erp.waiting.push({ id: 907, peer_id: '2234567890123456', peer_name: 'Anh Minh Demo', text: 'Dạ vâng ạ', auto: true, group: false });
      // Cô Hoa: người dùng bấm «Huỷ» trong ERP trong lúc chờ
      await incoming('3234567890123456', 'Cô Hoa Demo', 'Còn màu đỏ không shop?');
      erp.waiting.push({ id: 909, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text: 'Dạ còn ạ', auto: true, group: false });
      // tài khoản chính thức: tin mới về ERP mang `official`; câu tự gửi (dù ERP có lỡ gửi xuống) không bao giờ đi
      const before = erp.inbound.length;
      await incoming('4234567890123456', 'Zalo Official Account', 'Ưu đãi mới cho bạn');
      erp.waiting.push({ id: 910, peer_id: '4234567890123456', peer_name: 'Zalo Official Account', text: 'Cảm ơn Zalo', auto: true, group: false });
      await new Promise((r) => setTimeout(r, 500));
      erp.waiting.splice(erp.waiting.findIndex((w) => w.id === 909), 1);
      await new Promise((r) => setTimeout(r, 14_000));
      expect((await sentLog()).slice(log0)).toEqual([]);
      expect(erp.inbound.slice(before).find((i) => i.peer_id === '4234567890123456')).toMatchObject({ text: 'Ưu đãi mới cho bạn', official: true });
      expect(await fx((w) => w.zMsgs('1234567890123456').at(-1))).toEqual({ me: true, text: 'Dạ em lên thêm 1 bộ cho chị ạ' });
      expect(await zalo.evaluate(() => (window as unknown as { zDraft: (id: string) => string }).zDraft('2234567890123456'))).toBe('Chào anh Minh');
      erp.waiting.length = 0;
    }, 60_000);

    it('(0.7.30) Zalo bỏ qua phím Enter giả: bấm nút Gửi của Zalo Web đúng MỘT lần', async () => {
      await fx((w) => void (w.trustedOnly = true));
      const clicks0 = await fx((w) => w.buttonClicks);
      const log0 = (await sentLog()).length;
      await incoming('3234567890123456', 'Cô Hoa Demo', 'Giao chiều nay được không?');
      erp.waiting.push({ id: 908, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text: 'Dạ chiều nay em giao ạ', auto: true, group: false });
      await until(async () => (await sentLog()).length > log0, 40_000);
      await new Promise((r) => setTimeout(r, 5000));
      expect((await sentLog()).slice(log0).map((x) => x.text)).toEqual(['Dạ chiều nay em giao ạ']);
      expect((await fx((w) => w.buttonClicks)) - clicks0).toBe(1);
      await fx((w) => void (w.trustedOnly = false));
      await until(() => erp.waiting.length === 0);
    }, 60_000);

    it('(0.7.31) ping cho trang ERP biết danh sách về tới đâu: đang đồng bộ thì «ok» kèm số dòng; ô tìm có chữ thì «waiting / search»', async () => {
      const ok = await until(async () => {
        const s = (await ext({ type: 'locaith.ping' })).zalo;
        return s.sync?.state === 'ok' ? s : null;
      });
      expect(ok.sync).toMatchObject({ state: 'ok', rows: 6 });
      expect(ok.features).toEqual(expect.arrayContaining(['send', 'kick']));
      await zalo.evaluate(() => {
        const s = document.getElementById('contact-search-input') as HTMLInputElement;
        s.value = 'Lan';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await until(async () => (await ext({ type: 'locaith.ping' })).zalo.sync?.reason === 'search');
      await zalo.evaluate(() => {
        const s = document.getElementById('contact-search-input') as HTMLInputElement;
        s.value = '';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await until(async () => (await ext({ type: 'locaith.ping' })).zalo.sync?.state === 'ok');
    });

    it('(0.7.31) bấm «Gửi» trong ERP: ERP gõ cửa, tin đi ngay trong tab Zalo Web ở nền (không đưa tab lên), cả vào nhóm, cách nhau giãn cách; tiếng vọng đánh dấu đã gửi; mở lại cuộc đang xem', async () => {
      await erpPage.bringToFront();
      const vis0 = await zalo.evaluate(() => document.visibilityState);
      const log0 = (await sentLog()).length;
      erp.waiting.push(
        { id: 920, peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Dạ em gửi chị báo giá ạ', auto: false, group: false, send: true },
        { id: 921, peer_id: 'g99887766', peer_name: 'Nhóm Bạn Bè', text: 'Chiều nay em gửi tài liệu nhé', auto: false, group: true, send: true },
      );
      expect(await ext({ type: 'locaith.zalo.kick' })).toEqual({ ok: true, tabs: 1 });
      await until(async () => (await sentLog()).length >= log0 + 2, 30_000);
      const log = (await sentLog()).slice(log0);
      expect(log.map((x) => [x.peer, x.text])).toEqual([
        ['1234567890123456', 'Dạ em gửi chị báo giá ạ'],
        ['g99887766', 'Chiều nay em gửi tài liệu nhé'],
      ]);
      expect(log[1].at - log[0].at).toBeGreaterThanOrEqual(1400);
      await until(() => erp.waiting.length === 0);
      expect(erp.inbound.find((i) => i.text === 'Chiều nay em gửi tài liệu nhé' && i.mine)).toMatchObject({ peer_id: 'g99887766', group: true });
      expect(await zalo.evaluate(() => document.visibilityState)).toBe(vis0);
      expect(await zalo.$eval('[anim-data-id="g99887766"] .conv-item', (el) => el.classList.contains('selected'))).toBe(true);
    }, 60_000);

    it('(0.7.31) «Gửi» không đè chữ soạn dở: ô nhắn của cuộc đó còn chữ thì chờ (chữ giữ nguyên); người dùng xoá chữ đó thì tin đi', async () => {
      const log0 = (await sentLog()).length;
      erp.waiting.push({ id: 922, peer_id: '2234567890123456', peer_name: 'Anh Minh Demo', text: 'Dạ em gửi anh hồ sơ', auto: false, group: false, send: true });
      await ext({ type: 'locaith.zalo.kick' });
      await new Promise((r) => setTimeout(r, 4000));
      expect((await sentLog()).slice(log0)).toEqual([]);
      expect(await zalo.evaluate(() => (window as unknown as { zDraft: (id: string) => string }).zDraft('2234567890123456'))).toBe('Chào anh Minh');
      await zalo.evaluate(() => (window as unknown as { zSetDraft: (id: string, t: string) => void }).zSetDraft('2234567890123456', ''));
      await until(async () => (await sentLog()).length > log0, 30_000);
      expect((await sentLog()).slice(log0).map((x) => x.text)).toEqual(['Dạ em gửi anh hồ sơ']);
      await until(() => erp.waiting.length === 0);
    }, 60_000);

    it('(0.7.31) tab Zalo Web đang hiện và người dùng đang dùng (chuột thật): «Gửi» chờ họ ngừng rồi mới đi', async () => {
      await zalo.bringToFront();
      const visible = (await zalo.evaluate(() => document.visibilityState)) === 'visible';
      const log0 = (await sentLog()).length;
      erp.waiting.push({ id: 923, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text: 'Dạ em gửi cô mẫu mới', auto: false, group: false, send: true });
      await ext({ type: 'locaith.zalo.kick' });
      if (visible) {
        for (let i = 0; i < 10; i++) {
          await zalo.mouse.move(320 + (i % 2) * 30, 260 + i * 12);
          await new Promise((r) => setTimeout(r, 300));
        }
        expect((await sentLog()).length).toBe(log0);
      }
      await until(async () => (await sentLog()).length > log0, 30_000);
      expect((await sentLog()).slice(log0).map((x) => x.text)).toEqual(['Dạ em gửi cô mẫu mới']);
      await until(() => erp.waiting.length === 0);
    }, 60_000);

    const box = () => zalo.$eval('#richInput', (el) => (el as HTMLElement).innerText.trim());

    it('(0.7.31) trình soạn nhận lệnh dán nhưng chèn TRỄ (800 ms), tab đang hiện: «Gửi» đi đúng MỘT bản chữ (0.7.30 ra «XX»), ô nhắn trống sau khi gửi', async () => {
      await zalo.bringToFront();
      await fx((w) => void (w.slowPaste = 800));
      const log0 = (await sentLog()).length;
      const text = 'Dạ em xác nhận đơn ạ';
      erp.waiting.push({ id: 930, peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text, auto: false, group: false, send: true });
      await ext({ type: 'locaith.zalo.kick' });
      await until(async () => (await sentLog()).length > log0, 30_000);
      await new Promise((r) => setTimeout(r, 2500));
      expect((await sentLog()).slice(log0).map((x) => x.text)).toEqual([text]);
      expect(await fx((w) => w.zMsgs('1234567890123456').filter((m) => m.me).at(-1))).toEqual({ me: true, text });
      expect(await box()).toBe('');
      await fx((w) => void (w.slowPaste = 0));
      await until(() => erp.waiting.length === 0);
    }, 60_000);

    it('(0.7.31) chèn TRỄ khi tab Zalo Web đang ẨN (khung hình chỉ chạy khi tab hiện lại): đi đúng MỘT bản, và khi tab hiện lại ô nhắn vẫn trống', async () => {
      await erpPage.bringToFront();
      const hidden = (await zalo.evaluate(() => document.visibilityState)) === 'hidden';
      await fx((w) => void (w.slowPaste = 800));
      const log0 = (await sentLog()).length;
      const text = 'Dạ em gửi cô hoá đơn ạ';
      erp.waiting.push({ id: 931, peer_id: '3234567890123456', peer_name: 'Cô Hoa Demo', text, auto: false, group: false, send: true });
      await ext({ type: 'locaith.zalo.kick' });
      await until(async () => (await sentLog()).length > log0, 30_000);
      expect((await sentLog()).slice(log0).map((x) => x.text)).toEqual([text]);
      await zalo.bringToFront();
      await new Promise((r) => setTimeout(r, 2000));
      expect(await box()).toBe('');
      await fx((w) => void (w.slowPaste = 0));
      await until(() => erp.waiting.length === 0);
      if (!hidden) console.warn('(trình duyệt chạy thử không ẩn tab nền: bài này chỉ kiểm được đường tab hiện)');
    }, 60_000);

    it('(0.7.31) «Điền lại» với trình soạn chèn trễ: ô nhắn có đúng MỘT bản chữ', async () => {
      await zalo.evaluate(() => (window as unknown as { zSetDraft: (id: string, t: string) => void }).zSetDraft('2234567890123456', ''));
      await fx((w) => void (w.slowPaste = 800));
      await erpPage.bringToFront();
      const text = 'Dạ anh xem giúp em hợp đồng';
      expect(await ext({ type: 'locaith.zalo.fill', peer_id: '2234567890123456', peer_name: 'Anh Minh Demo', text })).toEqual({ ok: true });
      await new Promise((r) => setTimeout(r, 1500));
      expect(await box()).toBe(text);
      await fx((w) => void (w.slowPaste = 0));
      await zalo.evaluate(() => (window as unknown as { zSetDraft: (id: string, t: string) => void }).zSetDraft('2234567890123456', ''));
    }, 60_000);

    type Fx2 = Window & {
      zIncomingPhoto: (id: string, name: string, photos: string[], blob?: boolean, caption?: string) => number;
      zIncomingSticker: (id: string, name: string, eid: string) => number;
      zResolveBlob: (msgId: number) => void;
      zReact: (msgId: number, code: string | null, n: number, mine?: boolean) => void;
    };
    const minh = '2234567890123456';
    const img = (p: string) => `https://f20-zpc.zdn.vn/demo/${p}.jpg`;

    it('(0.7.32) ảnh và sticker: tin ảnh mới ở cuộc ĐANG MỞ về ERP mang ảnh (album 2 ảnh, chữ rỗng, mã tin); ở cuộc KHÔNG mở thì «[Hình ảnh]»; sticker lấy từ ảnh nền', async () => {
      await zalo.click(`[anim-data-id="${minh}"] .conv-item`);
      await new Promise((r) => setTimeout(r, 1500));
      const before = erp.inbound.length;
      const pid = await zalo.evaluate((id) => (window as unknown as Fx2).zIncomingPhoto(id, 'Anh Minh Demo', ['p1', 'p2']), minh);
      const photo = await until(() => erp.inbound.slice(before).find((i) => i.id === `zw:${pid}`));
      expect(photo).toMatchObject({ peer_id: minh, text: '', mine: false, attachments: [{ kind: 'image', url: img('p1'), w: 300, h: 200 }, { kind: 'image', url: img('p2'), w: 300, h: 200 }] });
      expect(photo.history).toBeUndefined();
      await zalo.evaluate(() => (window as unknown as Fx2).zIncomingPhoto('3234567890123456', 'Cô Hoa Demo', ['p3']));
      const hoa = await until(() => erp.inbound.slice(before).find((i) => i.peer_id === '3234567890123456'));
      expect(hoa).toMatchObject({ text: '[Hình ảnh]', mine: false });
      expect(String(hoa.id)).toMatch(/^zp:/);
      const sid = await zalo.evaluate((id) => (window as unknown as Fx2).zIncomingSticker(id, 'Anh Minh Demo', '4321'), minh);
      const st = await until(() => erp.inbound.slice(before).find((i) => i.id === `zw:${sid}`));
      expect(st).toMatchObject({ text: '', attachments: [{ kind: 'sticker', url: 'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=4321' }] });
    }, 60_000);

    it('(0.7.32) ảnh vừa gửi còn «blob:» thì chưa gửi ảnh (về «[Hình ảnh]»); Zalo đổi sang https thì gửi đúng tin đó kèm ảnh', async () => {
      const before = erp.inbound.length;
      const pid = await zalo.evaluate((id) => (window as unknown as Fx2).zIncomingPhoto(id, 'Anh Minh Demo', ['p4'], true), minh);
      const first = await until(() => erp.inbound.slice(before).find((i) => i.peer_id === minh));
      expect(first).toMatchObject({ text: '[Hình ảnh]' });
      expect(JSON.stringify(erp.inbound.slice(before))).not.toMatch(/blob:/);
      await zalo.evaluate((m) => (window as unknown as Fx2).zResolveBlob(m), pid);
      const later = await until(() => erp.inbound.slice(before).find((i) => i.id === `zw:${pid}`), 30_000);
      expect(later).toMatchObject({ history: true, text: '', attachments: [{ kind: 'image', url: img('p4') }] });
    }, 60_000);

    it('(0.7.32) thả cảm xúc sau khi tin đã về: gửi lại đúng tin đó (cùng mã, history) với ĐỦ danh sách; bỏ thả thì reactions rỗng', async () => {
      const pid = await zalo.evaluate((id) => (window as unknown as { zLastMsgId: (id: string) => number }).zLastMsgId(id), minh);
      let mark = erp.inbound.length;
      await zalo.evaluate((m) => (window as unknown as Fx2).zReact(m, '/-heart', 2, true), pid);
      const up = await until(() => erp.inbound.slice(mark).find((i) => i.id === `zw:${pid}` && Array.isArray(i.reactions) && (i.reactions as unknown[]).length));
      expect(up).toMatchObject({ history: true, reactions: [{ emoji: '/-heart', count: 2, mine: true }], attachments: [{ kind: 'image', url: img('p4') }] });
      mark = erp.inbound.length;
      await zalo.evaluate((m) => (window as unknown as Fx2).zReact(m, null, 0), pid);
      const gone = await until(() => erp.inbound.slice(mark).find((i) => i.id === `zw:${pid}`));
      expect(gone.reactions).toEqual([]);
      // không đổi thì không gửi lại
      mark = erp.inbound.length;
      await new Promise((r) => setTimeout(r, 3000));
      expect(erp.inbound.slice(mark).filter((i) => i.id === `zw:${pid}`)).toEqual([]);
    }, 60_000);

    it('(0.7.32) ping cho trang ERP mẫu CẤU TRÚC của tin không đọc được (thẻ, lớp, data-component; không chữ, không đường dẫn)', async () => {
      await zalo.click('[anim-data-id="3234567890123456"] .conv-item');
      const dom = await until(async () => {
        const d = (await ext({ type: 'locaith.ping' })).zalo.dom;
        return d?.bubbles?.some((x: string) => x.includes('[dc=bubble-message]')) ? d : null;
      });
      expect(dom.bubbles.some((x: string) => x.includes('[dc=bubble-message]') && x.includes('img'))).toBe(true);
      expect(JSON.stringify(dom)).not.toMatch(/https?:|zdn|Hoa|Cô/);
      expect(dom.row).toMatch(/conv-item/);
      expect((await ext({ type: 'locaith.ping' })).zalo.features).toEqual(expect.arrayContaining(['attachments', 'reactions']));
    }, 60_000);

    it('ERP gỡ kết nối (401): tiện ích xoá token, gỡ mã trong trang, báo «chưa nối»', async () => {
      erp.revoked = true;
      await zalo.evaluate(() => (window as unknown as { zIncoming: (a: string, b: string, c: string) => void }).zIncoming('1234567890123456', 'Chị Lan Demo', 'Em ơi?'));
      await until(() => erp.badAuth > 0);
      await until(async () => (await ext({ type: 'locaith.ping' })).zalo.linked === false);
      const scripts = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((s) => s.length));
      expect(scripts).toBe(0);
      expect(errors).toEqual([]);
    });
  });
});
