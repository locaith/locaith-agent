/**
 * Chạy TRONG trang Zalo Web (chat.zalo.me) — chỉ khi người dùng đã đồng ý ở trang zalo-connect.html, Chrome đã cấp quyền chat.zalo.me và tiện ích
 * đã nối với ERP của công ty họ (xem zaloSw.ts). Hai việc:
 *  1. đọc tin mới ở danh sách cuộc trò chuyện — người nhắn cho mình, và tin của chính mình — rồi chuyển cho dịch vụ nền đưa về ERP.
 *     Lần đầu thấy một Zalo Web chỉ ghi mốc (không đưa tin cũ). Không đọc nhóm.
 *  2. khi ERP nhờ: mở đúng cuộc trò chuyện và ĐIỀN câu trả lời đã duyệt vào ô nhắn. Không bấm Enter, không bấm nút Gửi: người dùng tự gửi.
 */
import { boxText, clean, inputBox, isOpen, lastText, myUid, myself, readConvs, SEL, type Conv } from './dom';
import { MAX_TEXT, sameText, ZALO_SEEN, type ZaloHealth, type ZaloItem } from './protocol';

declare global {
  interface Window {
    /** mã của bản đang chạy: bản nạp sau (tiện ích vừa cập nhật, hay nạp lại) thay bản trước, bản trước tự dừng */
    __lcZalo?: string;
  }
}

const ME = Math.random().toString(36).slice(2);
/** còn là bản đang chạy, và tiện ích còn sống (sau khi cập nhật, mã cũ trong trang mất kết nối với tiện ích) */
const current = (): boolean => {
  try {
    return window.__lcZalo === ME && !!chrome.runtime?.id;
  } catch {
    return false;
  }
};

const TICK_MS = 2000;
const STATE_MS = 30_000;
/** Nhịp báo tài khoản còn sống: gọi lại `hello` khi đã lâu không gọi, để ERP thấy Zalo cá nhân «đang trực tuyến» (ERP coi im 3 phút là ngoại tuyến).
 *  90 giây chứ không 120: tab Zalo Web nằm nền quá 5 phút thì Chrome chỉ cho bộ hẹn giờ chạy mỗi phút một lần (căn theo phút), nên 120 giây
 *  thực tế thành 180 giây — đúng ngưỡng ngoại tuyến của ERP; 90 giây thực tế ≤ 120 giây. */
const HEARTBEAT_MS = 90_000;
const SEEN_MAX = 600;

let linked = false;
let stateAt = 0;
/** ERP đã nhận ra tài khoản Zalo đang đăng nhập (hello xong) */
let account = false;
let helloAt = 0;
let meKind: ZaloHealth['me'] = null;
/** mã cuộc trò chuyện → dòng xem trước đã đọc («me:» đứng trước tin của mình) */
let seen: Record<string, string> | null = null;
let seenDirty = false;
/** lần đầu tiện ích thấy Zalo Web này: chỉ ghi mốc */
let fresh = false;
let outbox: ZaloItem[] = [];
let lastHealth = '';
let busy = false;
const since = Date.now();

function ask<T>(m: Record<string, unknown>): Promise<T | null> {
  try {
    return chrome.runtime.sendMessage(m).then(
      (r: unknown) => (r ?? null) as T | null,
      () => null,
    );
  } catch {
    return Promise.resolve(null); // tiện ích vừa cập nhật: mã cũ không còn nói được với tiện ích
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(f: () => T | null | undefined | false, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(100);
  }
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 40);
}

function health(h: Omit<ZaloHealth, 'at'>): void {
  const key = JSON.stringify(h);
  if (key === lastHealth) return;
  lastHealth = key;
  void ask({ type: 'lc-zalo-health', health: { ...h, at: Date.now() } });
}

async function loadSeen(): Promise<Record<string, string>> {
  const got = (await chrome.storage.local.get(ZALO_SEEN).catch(() => ({}))) as Record<string, unknown>;
  const v = got[ZALO_SEEN];
  if (v && typeof v === 'object') return v as Record<string, string>;
  fresh = true;
  return {};
}

function saveSeen(): void {
  if (!seen || !seenDirty) return;
  seenDirty = false;
  const keys = Object.keys(seen);
  for (const k of keys.slice(0, Math.max(0, keys.length - SEEN_MAX))) delete seen[k];
  void chrome.storage.local.set({ [ZALO_SEEN]: seen }).catch(() => undefined);
}

async function hello(): Promise<boolean> {
  if (Date.now() - helloAt < 60_000) return false;
  helloAt = Date.now();
  const me = myself(document);
  const uid = await myUid(window);
  const external_id = uid ? uid : me.name ? `zwn:${await sha(me.name)}` : null;
  meKind = uid ? 'uid' : me.name ? 'name' : null;
  if (!external_id) return false;
  const r = await ask<{ ok: boolean }>({ type: 'lc-zalo-hello', me: { external_id, name: me.name, avatar_url: me.avatar } });
  return !!r?.ok;
}

function toItem(c: Conv): ZaloItem {
  let text = c.preview;
  let id: string | null = null;
  if (c.open) {
    // cuộc đang mở: lấy chữ đầy đủ ở bong bóng tin cuối (dòng xem trước có thể bị cắt) và mã tin của Zalo
    const full = lastText(document, c.mine);
    const head = c.preview.replace(/[.…]+$/, '').trim();
    if (full && (sameText(full.text, c.preview) || (head.length >= 8 && full.text.startsWith(head)))) {
      text = full.text;
      id = full.id;
    }
  }
  return {
    id: id ? `zw:${id}` : `zp:${c.peer}:${Date.now()}`,
    peer_id: c.peer,
    peer_name: c.name || c.peer,
    peer_avatar: c.avatar,
    text: text.slice(0, MAX_TEXT),
    mine: c.mine,
  };
}

function collect(): void {
  if (!seen) return;
  const convs = readConvs(document);
  const first = fresh;
  for (const c of convs) {
    if (c.skip) continue;
    const key = (c.mine ? 'me:' : '') + c.preview;
    const prev = seen[c.peer];
    if (prev === key) continue;
    delete seen[c.peer];
    seen[c.peer] = key;
    seenDirty = true;
    if (first) continue; // lần đầu thấy Zalo Web này: chỉ ghi mốc
    // cuộc mới hiện ra trong danh sách (cuộn tới, hay lên đầu vì có tin): chỉ tin CHƯA ĐỌC của người kia mới là tin mới
    if (prev === undefined && (c.mine || !c.unread)) continue;
    outbox.push(toItem(c));
  }
  if (first && convs.length) fresh = false;
}

async function tick(): Promise<void> {
  if (!current()) return stop();
  if (busy) return;
  busy = true;
  try {
    if (Date.now() - stateAt > STATE_MS) {
      stateAt = Date.now();
      linked = !!(await ask<{ linked: boolean }>({ type: 'lc-zalo-state' }))?.linked;
      if (!linked) account = false;
    }
    if (!linked) return;
    watchList();
    if (!document.querySelector(SEL.list)) {
      const inApp = !!document.querySelector(SEL.app);
      health({ state: inApp && Date.now() - since > 60_000 ? 'changed' : 'login', list: false, input: !!inputBox(document), me: null });
      return;
    }
    if (!account) account = await hello();
    else if (Date.now() - helloAt > HEARTBEAT_MS) void hello(); // giữ «đang trực tuyến» ở ERP; lỗi tạm thời không làm dừng vòng đọc
    health({ state: 'reading', list: true, input: !!inputBox(document), me: meKind });
    if (!account) return;
    seen ??= await loadSeen();
    collect();
    if (outbox.length) {
      const batch = outbox.slice(0, 50);
      const r = await ask<{ ok: boolean; error?: string }>({ type: 'lc-zalo-inbound', items: batch });
      if (r?.ok) outbox = outbox.slice(batch.length);
      else if (r?.error === 'account') account = false;
      if (outbox.length > 200) outbox = outbox.slice(-200);
    }
    saveSeen();
  } finally {
    busy = false;
  }
}

// ── điền câu trả lời (không gửi) ─────────────────────────────────────────────────────────────────────────────
function setInput(input: HTMLInputElement, value: string): void {
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function openConv(peer: string, name: string): Promise<boolean> {
  // Zalo Web 12/2026: dòng hội thoại là lớp bọc mang `anim-data-id`; bản cũ mang `id="friend-item-<mã>"`.
  const pick = (row: Element | null): HTMLElement | null =>
    row ? (row.classList.contains('conv-item') ? (row as HTMLElement) : row.querySelector<HTMLElement>(SEL.conv) ?? (row as HTMLElement)) : null;
  const rowFor = (): Element | null =>
    document.querySelector(`[anim-data-id="${CSS.escape(peer)}"]`) ?? document.getElementById(`friend-item-${peer}`);
  const byName = (): HTMLElement | null => {
    const want = clean(name);
    if (!want) return null;
    for (const row of Array.from(document.querySelectorAll(`${SEL.row}, ${SEL.item}, [id^="recent-item-"]`))) {
      const shown = clean(row.querySelector(SEL.name)?.textContent).replace(/^⌛\s*/, '');
      if (shown === want) return pick(row) ?? (row as HTMLElement);
    }
    return null;
  };
  const find = (): HTMLElement | null => pick(rowFor()) ?? byName();
  let el = find();
  if (el && isOpen(el, document, name)) return true;
  const search = document.querySelector<HTMLInputElement>(SEL.search);
  let searched = false;
  if (!el && search && name) {
    setInput(search, name);
    searched = true;
    el = await waitFor(find, 4000);
  }
  if (el) {
    el.click();
    if (await waitFor(() => isOpen(find() ?? el, document, name), 4000)) return true;
  }
  if (searched && search) setInput(search, '');
  return false;
}

function caretToEnd(el: HTMLElement): void {
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
}

function toast(text: string): void {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483647;right:20px;bottom:96px;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent =
    'div{font:600 13.5px/1.45 system-ui,"Segoe UI",sans-serif;color:#fff;background:linear-gradient(160deg,#22bcec,#625aec);padding:10px 14px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.2);max-width:320px}';
  const box = document.createElement('div');
  box.textContent = text;
  root.append(style, box);
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), 6000);
}

async function fill(peer: string, name: string, text: string): Promise<{ ok: boolean; error?: string }> {
  if (!document.querySelector(SEL.list)) return { ok: false, error: 'Zalo Web chưa đăng nhập: quét mã QR trên trang Zalo Web rồi bấm «Điền lại».' };
  text = text.slice(0, MAX_TEXT);
  if (!(await openConv(peer, name)))
    return { ok: false, error: `Không mở được cuộc trò chuyện với ${name || 'người này'} trên Zalo Web. Mở cuộc đó rồi bấm «Điền lại».` };
  const box = await waitFor(() => inputBox(document), 5000);
  if (!box) return { ok: false, error: 'Không thấy ô nhắn của Zalo Web.' };
  const before = boxText(box);
  if (before && !sameText(before, text)) return { ok: false, error: 'Ô nhắn trên Zalo Web đang có chữ. Xoá đi rồi bấm «Điền lại».' };
  box.focus();
  if (!before) {
    caretToEnd(box);
    // Dán như người dùng dán (trình soạn của Zalo tự xử lý xuống dòng); không nhận thì chèn chữ.
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    if (!(await waitFor(() => sameText(boxText(box), text), 600))) {
      if (!boxText(box)) document.execCommand('insertText', false, text);
    }
  }
  if (!(await waitFor(() => sameText(boxText(box), text), 1500)))
    return { ok: false, error: 'Zalo Web không nhận chữ điền vào. Chép câu trả lời trong ERP rồi dán vào Zalo.' };
  caretToEnd(box);
  toast('Locaith AI đã điền câu trả lời. Đọc lại rồi bấm Enter để gửi.');
  return { ok: true };
}

// ── khởi động ────────────────────────────────────────────────────────────────────────────────────────────────
let watched: Element | null = null;
let timer = 0;
let interval = 0;
const observer = new MutationObserver(() => {
  if (!timer) timer = window.setTimeout(() => ((timer = 0), void tick()), 150);
});

/** Theo dõi riêng danh sách cuộc trò chuyện (gắn lại khi Zalo Web dựng lại nó). */
function watchList(): void {
  const list = document.querySelector(SEL.list);
  if (list === watched) return;
  observer.disconnect();
  watched = list;
  if (list) observer.observe(list, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
}

function stop(): void {
  observer.disconnect();
  watched = null;
  window.clearInterval(interval);
  window.clearTimeout(timer);
}

function start(): void {
  window.__lcZalo = ME;
  chrome.runtime.onMessage.addListener((raw: unknown, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => {
    const m = raw as { type?: unknown; peer_id?: unknown; peer_name?: unknown; text?: unknown } | null;
    if (!current() || sender.id !== chrome.runtime.id || !m || typeof m.type !== 'string') return;
    if (m.type === 'lc-zalo-alive') {
      reply({ alive: true, ready: !!document.querySelector(SEL.list) });
      return;
    }
    if (m.type === 'lc-zalo-fill') {
      void fill(clean(String(m.peer_id ?? '')), clean(String(m.peer_name ?? '')), String(m.text ?? '')).then(reply, () =>
        reply({ ok: false, error: 'Không điền được vào Zalo Web.' }),
      );
      return true;
    }
  });
  interval = window.setInterval(() => void tick(), TICK_MS);
  void tick();
}

// Nạp lại (tiện ích vừa cập nhật, hoặc dịch vụ nền nạp vào Zalo Web đang mở): bản mới thay bản cũ, chỉ một bản đọc và điền.
start();
