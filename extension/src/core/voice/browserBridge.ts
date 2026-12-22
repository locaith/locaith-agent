/**
 * (0.7.44) Cách nhận giọng nói dự phòng, miễn phí: một trang nhỏ trên máy (http://127.0.0.1:<cổng>) mở bằng trình duyệt mặc định, dùng
 * nhận giọng nói có sẵn của Chrome / Edge (Web Speech API, có tiếng Việt). Chữ nghe được gửi về extension qua chính máy chủ nhỏ này rồi
 * chảy vào ô nhập trong VS Code.
 *
 * Dùng khi không thu âm trực tiếp được (macOS, Linux thiếu arecord) hoặc tài khoản chưa có gói trả phí / không có khoá Gemini riêng.
 *
 * An toàn: chỉ nghe 127.0.0.1; mọi lệnh gửi chữ phải kèm mã ngẫu nhiên của lần nói này (nằm sau dấu # của địa chỉ, không gửi lên mạng),
 * và đúng nguồn gốc trang. Cổng cố định (thử lần lượt) để trình duyệt nhớ quyền dùng micro cho trang này.
 */

import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const BRIDGE_PORTS = [47681, 47682, 47683, 47684, 47685];
const MAX_BODY = 16 * 1024;

export interface BrowserDictationOptions {
  lang: 'vi' | 'en';
  /** Một đoạn chữ đã chốt (trình duyệt chỉ gửi đoạn đã chốt; chữ tạm hiện trên trang). */
  onText(delta: string): void;
  /** Trang báo đã dừng (người dùng bấm Dừng, đóng tab, lỗi…). */
  onEnd?(reason: string): void;
  ports?: number[];
}

export class BrowserDictation {
  private server: http.Server | null = null;
  private readonly token = randomBytes(18).toString('base64url');
  private stopAsked = false;
  private ended = false;
  private port = 0;
  private endWaiters: Array<() => void> = [];
  private lastSeen = 0;

  constructor(private readonly o: BrowserDictationOptions) {}

  /** Mở máy chủ nhỏ; trả địa chỉ trang để mở bằng trình duyệt. */
  async start(): Promise<string> {
    const server = http.createServer((req, res) => this.handle(req, res));
    this.server = server;
    const ports = this.o.ports ?? BRIDGE_PORTS;
    for (const p of [...ports, 0]) {
      try {
        await new Promise<void>((resolve, reject) => {
          const onErr = (e: Error) => {
            server.off('listening', onOk);
            reject(e);
          };
          const onOk = () => {
            server.off('error', onErr);
            resolve();
          };
          server.once('error', onErr);
          server.once('listening', onOk);
          server.listen(p, '127.0.0.1');
        });
        this.port = (server.address() as AddressInfo).port;
        break;
      } catch {
        /* cổng bận: thử cổng sau */
      }
    }
    if (!this.port) throw new Error('Không mở được máy chủ nhận giọng nói trên máy.');
    return this.url();
  }

  url(): string {
    return `http://127.0.0.1:${this.port}/voice?lang=${this.o.lang === 'en' ? 'en-US' : 'vi-VN'}#${this.token}`;
  }

  /** Lần cuối trang hỏi trạng thái (ms) — 0 nếu trang chưa mở. */
  seenAt(): number {
    return this.lastSeen;
  }

  /** Nhờ trang dừng nghe; chờ trang báo xong tối đa `waitMs`. */
  async stop(waitMs = 2500): Promise<void> {
    this.stopAsked = true;
    if (this.ended || !this.lastSeen) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, waitMs);
      this.endWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  close(): void {
    this.stopAsked = true;
    const s = this.server;
    this.server = null;
    if (s) {
      s.closeAllConnections?.();
      s.close();
    }
  }

  private finish(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    for (const w of this.endWaiters.splice(0)) w();
    this.o.onEnd?.(reason);
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const u = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
    const send = (status: number, body: string, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      res.end(body);
    };
    if (req.method === 'GET' && u.pathname === '/voice') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
      });
      res.end(dictationPage(this.o.lang));
      return;
    }
    // Mọi thao tác khác: đúng mã của lần nói này + đúng nguồn gốc trang (chặn trang khác trên máy gửi chữ vào ô nhập).
    const origin = req.headers.origin;
    const auth = req.headers['x-locaith-voice'];
    if ((origin && origin !== `http://127.0.0.1:${this.port}`) || auth !== this.token) {
      send(403, '{"error":"forbidden"}');
      return;
    }
    if (req.method === 'GET' && u.pathname === '/state') {
      this.lastSeen = Date.now();
      send(200, JSON.stringify({ stop: this.stopAsked }));
      return;
    }
    if (req.method === 'POST' && (u.pathname === '/text' || u.pathname === '/end')) {
      let body = '';
      let tooBig = false;
      req.setEncoding('utf8');
      req.on('data', (c: string) => {
        if (body.length + c.length > MAX_BODY) {
          tooBig = true;
          req.destroy();
          return;
        }
        body += c;
      });
      req.on('end', () => {
        if (tooBig) return;
        let j: { text?: unknown; reason?: unknown } = {};
        try {
          j = JSON.parse(body || '{}') as typeof j;
        } catch {
          send(400, '{"error":"bad_json"}');
          return;
        }
        this.lastSeen = Date.now();
        if (u.pathname === '/text') {
          const text = typeof j.text === 'string' ? j.text.replace(/\s+/g, ' ').trim().slice(0, 4000) : '';
          if (text && !this.ended) this.o.onText(text);
        } else this.finish(typeof j.reason === 'string' ? j.reason.slice(0, 60) : 'ended');
        send(200, '{"ok":true}');
      });
      return;
    }
    send(404, '{"error":"not_found"}');
  }
}

/** Trang nhận giọng nói (một tệp, không tải gì từ ngoài). */
export function dictationPage(lang: 'vi' | 'en'): string {
  const T =
    lang === 'en'
      ? { title: 'Locaith · Dictation', listening: 'Listening… speak now', hint: 'Your words go straight into the Locaith input box in VS Code.', stop: 'Stop', done: 'Done — you can close this tab and go back to VS Code.', denied: 'The browser blocked the microphone. Click the lock icon in the address bar, allow the microphone, then reload this page.', unsupported: 'This browser cannot recognise speech. Open this address in Chrome or Edge.', noSpeech: 'No speech heard yet — keep talking, or press Stop.', network: 'The browser could not reach its speech service. Check the network, then reload.' }
      : { title: 'Locaith · Nói để nhập', listening: 'Đang nghe… mời anh/chị nói', hint: 'Lời nói được đưa thẳng vào ô nhập của Locaith trong VS Code.', stop: 'Dừng', done: 'Xong — có thể đóng tab này và quay lại VS Code.', denied: 'Trình duyệt đang chặn micro. Bấm biểu tượng ổ khoá trên thanh địa chỉ, cho phép micro rồi tải lại trang.', unsupported: 'Trình duyệt này không nhận được giọng nói. Hãy mở địa chỉ này bằng Chrome hoặc Edge.', noSpeech: 'Chưa nghe thấy tiếng — cứ nói tiếp, hoặc bấm Dừng.', network: 'Trình duyệt không kết nối được dịch vụ nhận giọng nói. Kiểm tra mạng rồi tải lại trang.' };
  const json = JSON.stringify(T).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${T.title}</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{width:min(560px,92vw);text-align:center}
.dot{width:72px;height:72px;margin:0 auto 18px;border-radius:50%;background:#7c5cff;box-shadow:0 0 0 0 rgba(124,92,255,.5);animation:p 1.6s infinite}
.dot.off{background:#9a9a9a;animation:none}
@keyframes p{0%{box-shadow:0 0 0 0 rgba(124,92,255,.45)}70%{box-shadow:0 0 0 22px rgba(124,92,255,0)}100%{box-shadow:0 0 0 0 rgba(124,92,255,0)}}
h1{font-size:20px;margin:0 0 6px}
p{margin:6px 0;opacity:.8;line-height:1.5}
#live{min-height:3em;margin:16px 0;font-size:18px;line-height:1.5}
#live i{opacity:.55}
button{font:inherit;padding:8px 22px;border-radius:10px;border:1px solid rgba(127,127,127,.4);background:transparent;color:inherit;cursor:pointer}
#msg{color:#d33}
</style></head><body><main>
<div class="dot" id="dot"></div><h1 id="head"></h1><p id="hint"></p><div id="live"></div><p id="msg"></p><button id="stop" type="button"></button>
</main><script>
(function(){
var T=${json};var tok=location.hash.slice(1);var lang=new URLSearchParams(location.search).get('lang')||'vi-VN';
var $=function(id){return document.getElementById(id)};
$('head').textContent=T.listening;$('hint').textContent=T.hint;$('stop').textContent=T.stop;
var H={'content-type':'application/json','x-locaith-voice':tok};
function post(p,b){return fetch(p,{method:'POST',headers:H,body:JSON.stringify(b||{}),keepalive:true}).catch(function(){})}
var stopped=false,finals='';
function end(reason,text){if(stopped)return;stopped=true;$('dot').className='dot off';$('head').textContent=text||T.done;$('stop').style.display='none';post('/end',{reason:reason});clearInterval(poll)}
var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(!SR){$('msg').textContent=T.unsupported;end('unsupported',T.unsupported);return}
var r=new SR();r.lang=lang;r.continuous=true;r.interimResults=true;
r.onresult=function(e){var interim='';for(var i=e.resultIndex;i<e.results.length;i++){var t=e.results[i][0].transcript;if(e.results[i].isFinal){if(t.trim()){post('/text',{text:t});finals+=(finals?' ':'')+t.trim()}}else interim+=t}
$('live').textContent='';var a=document.createElement('span');a.textContent=finals.slice(-400);$('live').appendChild(a);if(interim){var b=document.createElement('i');b.textContent=' '+interim;$('live').appendChild(b)}$('msg').textContent=''};
r.onerror=function(e){if(e.error==='not-allowed'||e.error==='service-not-allowed'){$('msg').textContent=T.denied;end('denied',T.denied)}else if(e.error==='no-speech'){$('msg').textContent=T.noSpeech}else if(e.error==='network'){$('msg').textContent=T.network}};
r.onend=function(){if(!stopped){try{r.start()}catch(x){}}};
try{r.start()}catch(x){}
$('stop').onclick=function(){stopped||(r.onend=null,r.stop(),end('user'))};
var poll=setInterval(function(){fetch('/state',{headers:H}).then(function(x){return x.json()}).then(function(s){if(s&&s.stop&&!stopped){r.onend=null;try{r.stop()}catch(x){}end('host')}}).catch(function(){})},700);
window.addEventListener('pagehide',function(){if(!stopped){post('/end',{reason:'closed'})}});
})();
</script></body></html>`;
}
