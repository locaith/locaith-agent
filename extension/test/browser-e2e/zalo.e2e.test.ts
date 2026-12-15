/**
 * Kiểm thử đầu-cuối «Zalo cá nhân qua Zalo Web» (0.7.28) trên Chrome / Edge THẬT (headless), bản --test --production (đã nén):
 * một ERP giả (http://127.0.0.1, đúng các đường /zalo/personal/* của ERP thật) và một trang Zalo Web MÔ PHỎNG (test/browser/fixtures/zalo-web.html,
 * phục vụ đúng địa chỉ https://chat.zalo.me/ bằng chặn yêu cầu — không chạm Zalo thật).
 * Đi đúng đường người dùng: ERP nhờ nối → trang xin phép → «Đồng ý» → mở Zalo Web (chưa đăng nhập: chỉ báo) → đăng nhập → ERP nhận ra tài khoản,
 * tin cũ không bị đưa, tin mới của người (không phải nhóm, không phải «đang soạn tin») về ERP → ERP nhờ điền → chữ nằm trong ô nhắn, KHÔNG có Enter
 * → người dùng gửi → ERP nhận tin của chính mình (đủ chữ, có mã tin) → ERP gỡ kết nối (401) → tiện ích ngừng.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { type Browser, type Page, type WebWorker } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
  revoked: boolean;
  badAuth: number;
  close(): Promise<void>;
}

/** ERP giả: trang /erp.html gửi tin cho tiện ích như trang ERP thật, và các đường /api/v1/zalo/personal/* (kiểm token). */
function startErp(): Promise<Erp> {
  const erp = { hello: [], inbound: [], revoked: false, badAuth: 0 } as unknown as Erp;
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
        return send(200, { kept: body.items.length });
      }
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
      browser = await puppeteer.launch({ executablePath: exe, headless: true, pipe: true, enableExtensions: true, userDataDir: profile, args: ['--no-first-run', '--no-default-browser-check', '--window-size=1280,900', '--lang=vi'] });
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

    it('tin mới của một người về ERP; tin nhóm và «Đang soạn tin» thì không', async () => {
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
      await until(() => erp.inbound.length > 0);
      await new Promise((r) => setTimeout(r, 2500));
      expect(erp.inbound).toHaveLength(1);
      expect(erp.inbound[0]).toMatchObject({ peer_id: '1234567890123456', peer_name: 'Chị Lan Demo', text: 'Mai giao hàng được không em?', mine: false, peer_avatar: 'https://s120-ava-talk.zadn.vn/demo/1234567890123456.jpg' });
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
      await until(() => erp.inbound.length > before);
      expect(erp.inbound[before]).toMatchObject({ peer_id: '1234567890123456', mine: true, text: 'Dạ mai em giao buổi sáng ạ\nEm cảm ơn chị' });
      expect(String(erp.inbound[before].id)).toMatch(/^zw:\d{6,}$/);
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
