import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserDictation, dictationPage } from '../src/core/voice/browserBridge';

/** (0.7.44) Trang nhận giọng nói của trình duyệt (cách miễn phí): chỉ 127.0.0.1, đúng mã của lần nói mới gửi chữ vào được. */
let open: BrowserDictation[] = [];
afterEach(() => {
  open.forEach((b) => b.close());
  open = [];
});

function make(o: Partial<ConstructorParameters<typeof BrowserDictation>[0]> = {}) {
  const texts: string[] = [];
  const ends: string[] = [];
  const b = new BrowserDictation({ lang: 'vi', onText: (t) => texts.push(t), onEnd: (r) => ends.push(r), ports: [0], ...o });
  open.push(b);
  return { b, texts, ends };
}

const token = (url: string) => url.slice(url.indexOf('#') + 1);
const origin = (url: string) => new URL(url).origin;

describe('BrowserDictation', () => {
  it('phục vụ trang có nhận giọng nói tiếng Việt; CSP chặn tải từ ngoài', async () => {
    const { b } = make();
    const url = await b.start();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/voice\?lang=vi-VN#[A-Za-z0-9_-]{20,}$/);
    const res = await fetch(url.replace(/#.*/, ''));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(html).toContain('webkitSpeechRecognition');
    expect(html).toContain('Đang nghe');
  });

  it('gửi chữ: đúng mã + đúng nguồn → nhận; thiếu mã / sai nguồn → 403', async () => {
    const { b, texts } = make();
    const url = await b.start();
    const post = (h: Record<string, string>, body: unknown) => fetch(`${origin(url)}/text`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
    expect((await post({}, { text: 'x' })).status).toBe(403);
    expect((await post({ 'x-locaith-voice': token(url), origin: 'http://evil.example' }, { text: 'x' })).status).toBe(403);
    expect((await post({ 'x-locaith-voice': token(url) }, { text: '  Xin   chào  ' })).status).toBe(200);
    expect(texts).toEqual(['Xin chào']);
  });

  it('dừng từ VS Code: trang thấy stop=true khi hỏi trạng thái, báo /end → onEnd', async () => {
    const { b, ends } = make();
    const url = await b.start();
    const H = { 'x-locaith-voice': token(url) };
    expect(await (await fetch(`${origin(url)}/state`, { headers: H })).json()).toEqual({ stop: false });
    const stopping = b.stop(2000);
    expect(await (await fetch(`${origin(url)}/state`, { headers: H })).json()).toEqual({ stop: true });
    await fetch(`${origin(url)}/end`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'host' }) });
    await stopping;
    expect(ends).toEqual(['host']);
  });

  it('cổng cố định bận → thử cổng sau (để trình duyệt nhớ quyền micro theo cổng)', async () => {
    const blocker = http.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const busy = (blocker.address() as { port: number }).port;
    try {
      const { b } = make({ ports: [busy, 0] });
      const url = await b.start();
      expect(new URL(url).port).not.toBe(String(busy));
    } finally {
      blocker.close();
    }
  });

  it('trang tiếng Anh dùng en-US; nội dung chèn vào trang được thoát «<»', () => {
    expect(dictationPage('en')).toContain('Listening');
    expect(dictationPage('vi')).not.toMatch(/<\/script>.*<\/script>/s);
  });
});
