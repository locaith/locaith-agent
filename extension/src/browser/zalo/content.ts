/**
 * Chạy TRONG trang Zalo Web (chat.zalo.me) — chỉ khi người dùng đã đồng ý ở trang zalo-connect.html (bản đồng ý ZALO_CONSENT_V), Chrome đã cấp quyền
 * chat.zalo.me và tiện ích đã nối với ERP của công ty họ (xem zaloSw.ts). Bốn việc:
 *  1. đọc tin mới ở danh sách cuộc trò chuyện — của người nhắn cho mình, (0.7.30) của nhóm (kèm tên người viết), và tin của chính mình — rồi chuyển
 *     cho dịch vụ nền đưa về ERP; cuộc với tài khoản chính thức / hệ thống mang `official`, cuộc với chính mình mang `self`.
 *     Lần đầu thấy một Zalo Web chỉ ghi mốc (không đưa tin cũ thành tin mới).
 *  (0.7.32) Tin có ảnh / sticker mang `attachments` (đường dẫn https trên máy chủ Zalo), lượt thả cảm xúc mang `reactions`; thả cảm xúc đổi sau khi tin
 *  đã về thì gửi lại đúng tin đó (cùng mã, `history`) — theo dõi khung tin của cuộc đang mở. Chỗ chưa đọc được thì gửi MẪU CẤU TRÚC (không chữ,
 *  không đường dẫn) qua báo cáo sức khoẻ để sửa bộ chọn.
 *  2. (0.7.30) như đồng bộ từ Zalo sang: gửi DANH SÁCH cuộc trò chuyện Zalo Web đang hiện (cả nhóm: tên, ảnh, dòng xem trước, nhãn giờ, số chưa đọc,
 *     thứ tự) khi mở Zalo Web và mỗi lần danh sách đổi (giãn ít nhất SYNC_MS); khi người dùng mở một cuộc (cả nhóm), đưa các tin chữ đang hiện
 *     (tối đa MAX_HISTORY) làm lịch sử (`history`: ERP giữ lại, không tính chưa đọc, không tự trả lời). KHÔNG tự mở cuộc nào chỉ để đọc lịch sử:
 *     mở một cuộc trên Zalo là báo «Đã xem» cho người kia và xoá dấu chưa đọc trên điện thoại.
 *  3. khi trang ERP nhờ («Điền lại»): mở đúng cuộc trò chuyện và ĐIỀN câu trả lời đã duyệt vào ô nhắn. Không bấm Enter: người dùng tự gửi.
 *     (0.7.31) Người dùng bấm «Gửi» trong ERP: câu mang `send` trong `/waiting` được gửi NGAY trong tab Zalo Web ở nền (không đưa tab lên) —
 *     người dùng đã tự chọn chữ và người nhận, nên không chờ, không cần tin cuối là của người kia, gửi được cả vào nhóm. Vẫn giữ: tab đang hiện
 *     mà người dùng đang gõ thì chờ họ ngừng; ô nhắn có chữ soạn dở thì không đụng (thử lại sau); mỗi câu một lần Enter, ghi sổ trước khi bấm;
 *     cách nhau SEND.gapMs. Trang ERP gõ cửa (`locaith.zalo.kick`) để khỏi chờ tới lần hỏi kế tiếp.
 *  4. (0.7.30) «Trả lời tự động» — CHỈ khi người dùng bật trong ERP (mặc định tắt). ERP đánh dấu `auto` câu nó tự gửi; dịch vụ nền chỉ chuyển cho đây
 *     câu `auto` gửi cho một người. Một câu chỉ được gửi khi qua ĐỦ các chốt: chờ LIM.holdMs (người dùng xem / huỷ trong ERP) rồi hỏi lại ERP câu đó
 *     còn chờ, đúng chữ; `autoGate` (không bao giờ vào nhóm, giãn LIM.gapMs, tối đa LIM.perHour tin một giờ, Zalo Web không có ai dùng: tab ẩn hoặc
 *     không phím / chuột LIM.idleMs); không vừa «Điền» từ ERP; không phải tài khoản chính thức / hệ thống hay chính mình; tin cuối của cuộc đó là của
 *     người kia (chỉ TRẢ LỜI, không nhắn trước); ô nhắn không có chữ người dùng đang soạn. Mỗi câu chỉ bấm Enter MỘT lần (ghi sổ trước khi bấm);
 *     không thấy đi thì xoá chữ đã điền, không thử lại.
 */
import {
  boxText,
  bubbles,
  clean,
  inputBox,
  isOpen,
  isPerson,
  lastBubble,
  lastIsMine,
  PLACEHOLDER,
  listConvs,
  listScroll,
  myUid,
  myself,
  readConvs,
  searching,
  SEL,
  sendButton,
  skeleton,
  type Bubble,
  type Conv,
} from './dom';
import {
  AUTO,
  autoGate,
  SEND,
  sendGate,
  MAX_HISTORY,
  MAX_TEXT,
  sameText,
  tidyLedger,
  ZALO_AUTO,
  ZALO_SEEN,
  type AutoLedger,
  type AutoLimits,
  type SendLimits,
  type ZaloDomSample,
  type ZaloSync,
  type ZaloHealth,
  type ZaloItem,
  type ZaloWaiting,
} from './protocol';

declare const __ND_TEST__: boolean;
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
/** Bản --test (e2e trên Chrome thật) chạy ĐÚNG logic này với thời gian ngắn lại; bản phát hành dùng AUTO của protocol.ts. */
const LIM: AutoLimits = __ND_TEST__ ? { ...AUTO, holdMs: 1500, gapMs: 4000, idleMs: 2000, pollMs: 1000, fillMs: 6000 } : AUTO;
/** câu «Gửi» từ ERP (0.7.31): bản --test chạy cùng logic với thời gian ngắn lại */
const SLIM: SendLimits = __ND_TEST__ ? { ...SEND, gapMs: 1500, quietMs: 1500, retryMs: 2000 } : SEND;
/** danh sách cuộc trò chuyện: hai lần gửi ERP cách nhau ít nhất chừng này */
const SYNC_MS = __ND_TEST__ ? 1500 : 15_000;
/** ERP chưa có đường mới (bản ERP cũ hơn tiện ích): thử lại sau chừng này */
const RETRY_MISSING_MS = 10 * 60_000;
/** mở một cuộc: khung tin phải yên chừng này mới đọc lịch sử */
const HISTORY_SETTLE_MS = __ND_TEST__ ? 600 : 1200;
/** (0.7.32) khung tin của cuộc đang mở đổi (thả cảm xúc, ảnh lên máy chủ): đọc lại sau chừng này, gộp các lần đổi */
const REFRESH_MS = __ND_TEST__ ? 800 : 3000;
/** (0.7.32) tin mới hiện trong khung tin: chờ chừng này để đường «tin mới» (tính chưa đọc, tự trả lời) đưa trước; quá thì đưa làm lịch sử */
const NEW_GRACE_MS = __ND_TEST__ ? 2500 : 10_000;

let linked = false;
let stateAt = 0;
/** ERP đã nhận ra tài khoản Zalo đang đăng nhập (hello xong) */
let account = false;
let helloAt = 0;
let meKind: ZaloHealth['me'] = null;
/** mã tài khoản Zalo của chính mình (cuộc mang mã này là cuộc với chính mình) */
let myId: string | null = null;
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

/**
 * Chờ tới khi `f()` có giá trị (hoặc hết `ms`). Xét lại mỗi khi trang đổi (MutationObserver) và mỗi 100 ms: tab Zalo Web nằm nền lâu bị Chrome hãm
 * bộ hẹn giờ (mỗi phút một lần), còn MutationObserver thì không — nên mở cuộc, điền chữ, gửi vẫn nhanh khi người dùng ở tab khác.
 */
function waitFor<T>(f: () => T | null | undefined | false, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let done = false;
    let iv = 0;
    let to = 0;
    const read = (): T | null => {
      try {
        return f() || null;
      } catch {
        return null;
      }
    };
    const finish = (v: T | null): void => {
      if (done) return;
      done = true;
      mo.disconnect();
      window.clearInterval(iv);
      window.clearTimeout(to);
      resolve(v);
    };
    const check = (): void => {
      const v = read();
      if (v) finish(v);
    };
    const mo = new MutationObserver(check);
    check();
    if (done) return;
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    iv = window.setInterval(check, 100);
    to = window.setTimeout(() => finish(read()), ms);
  });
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
  myId = uid;
  const external_id = uid ? uid : me.name ? `zwn:${await sha(me.name)}` : null;
  meKind = uid ? 'uid' : me.name ? 'name' : null;
  if (!external_id) return false;
  const r = await ask<{ ok: boolean }>({ type: 'lc-zalo-hello', me: { external_id, name: me.name, avatar_url: me.avatar } });
  return !!r?.ok;
}

// ── 1. tin mới ───────────────────────────────────────────────────────────────────────────────────────────────
/** Dấu của cuộc trò chuyện đi kèm mỗi tin (nhóm, tài khoản chính thức, chính mình). */
function marks(c: Conv): Pick<ZaloItem, 'group' | 'official' | 'self'> {
  return { ...(c.group ? { group: true } : {}), ...(c.official ? { official: true } : {}), ...(c.self ? { self: true } : {}) };
}

/** (0.7.32) Dấu của một tin đã gửi ERP (chữ, ảnh, thả cảm xúc): đổi thì gửi lại. */
const sigOf = (b: Bubble): string => JSON.stringify([b.text, b.attachments.map((a) => a.url), reactionsFor(b)]);
/** Vùng thả cảm xúc khớp giao diện thật (đã thấy ít nhất một lần): từ đó tin không có vùng đó là «không ai thả» ([]); chưa thấy lần nào thì không gửi. */
let reactDom = false;
const reactionsFor = (b: Bubble): ZaloItem['reactions'] => (b.reactions ? b.reactions : reactDom ? [] : undefined);

/** Một tin đọc trong khung tin của cuộc `c` → mục gửi ERP. */
function itemOf(c: Conv, b: Bubble, history: boolean): ZaloItem {
  const reactions = reactionsFor(b);
  return {
    id: `zw:${b.id}`,
    peer_id: c.peer,
    peer_name: c.name || c.peer,
    peer_avatar: c.avatar,
    text: b.text.slice(0, MAX_TEXT),
    mine: b.mine,
    ...(history ? { history: true } : {}),
    ...(history && b.at ? { at: b.at } : {}),
    ...(b.attachments.length ? { attachments: b.attachments } : {}),
    ...(reactions ? { reactions } : {}),
    ...marks(c),
    ...(c.group && !b.mine && b.sender ? { sender: b.sender } : {}),
  };
}

function toItem(c: Conv): ZaloItem {
  if (c.open) {
    // cuộc đang mở: lấy tin cuối ở khung tin (chữ đầy đủ — dòng xem trước có thể bị cắt —, ảnh, mã tin của Zalo); tin cuối chưa đọc được (ảnh
    // chưa lên máy chủ) thì dùng dòng xem trước, khung tin sẽ đưa sau
    const last = lastBubble(document, c.mine);
    const head = c.body.replace(/[.…]+$/, '').trim();
    if (
      last?.id &&
      (sameText(last.text, c.body) || (head.length >= 8 && last.text.startsWith(head)) || (PLACEHOLDER.test(c.body) && last.attachments.length > 0))
    ) {
      sentSig.set(last.id, sigOf(last));
      seenAt.set(last.id, Date.now());
      return itemOf(c, last, false);
    }
  }
  // nhóm: chữ của tin bỏ «Tên người viết:» (tên đi riêng ở `sender`)
  return {
    id: `zp:${c.peer}:${Date.now()}`,
    peer_id: c.peer,
    peer_name: c.name || c.peer,
    peer_avatar: c.avatar,
    text: c.body.slice(0, MAX_TEXT),
    mine: c.mine,
    ...marks(c),
    ...(c.group && !c.mine && c.sender ? { sender: c.sender } : {}),
  };
}

/** Đọc danh sách, đưa tin mới vào hàng chờ gửi ERP; trả lại danh sách vừa đọc. */
function collect(): Conv[] {
  if (!seen) return [];
  const convs = readConvs(document, myId);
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
  return convs;
}

/** Gửi hàng chờ về ERP (mỗi lần tối đa 50). Có tin mới của người kia thì hỏi ERP câu trả lời tự động sớm hơn. */
async function flush(): Promise<void> {
  if (!outbox.length) return;
  const batch = outbox.slice(0, 50);
  const r = await ask<{ ok: boolean; error?: string }>({ type: 'lc-zalo-inbound', items: batch });
  if (r?.ok) {
    outbox = outbox.slice(batch.length);
    if (batch.some((i) => !i.mine && !i.history)) pollAt = Math.min(pollAt, Date.now() - LIM.pollMs + Math.min(5000, LIM.pollMs));
  } else if (r?.error === 'account') account = false;
  if (outbox.length > 200) outbox = outbox.slice(-200);
}

// ── 2. danh sách cuộc trò chuyện và lịch sử của cuộc đang mở ────────────────────────────────────────────────
let syncSig = '';
let syncAt = 0;
let syncOff = 0;
/** (0.7.31) danh sách về ERP tới đâu (đi kèm báo cáo sức khoẻ, trang ERP đọc qua `locaith.ping`) */
let syncNote: Omit<ZaloSync, 'at'> = { state: 'waiting', reason: 'empty', rows: 0 };
/** dòng xem trước gần nhất KHÔNG phải «Đang soạn tin» của từng cuộc */
const shown = new Map<string, { preview: string; mine: boolean }>();

async function syncList(): Promise<void> {
  const now = Date.now();
  if (now < syncOff) return void (syncNote = { state: 'error', reason: 'missing' });
  if (now - syncAt < SYNC_MS) return;
  // đang tìm (danh sách là kết quả tìm) hay đang cuộn xuống (Zalo Web có thể bỏ các dòng phía trên): chờ, và nói lý do
  if (searching(document)) return void (syncNote = { state: 'waiting', reason: 'search' });
  const top = listScroll(document);
  if (top > 8) return void (syncNote = { state: 'waiting', reason: 'scroll', top: Math.round(top) });
  const items = listConvs(document, myId).map(({ typing, ...c }) => {
    if (!typing) {
      shown.set(c.peer_id, { preview: c.preview, mine: c.mine });
      return c;
    }
    const before = shown.get(c.peer_id); // «Đang soạn tin» chỉ thoáng qua: giữ dòng xem trước trước đó
    return { ...c, preview: before?.preview ?? '', mine: before?.mine ?? false };
  });
  if (shown.size > 1000) shown.clear();
  if (!items.length) return void (syncNote = { state: 'waiting', reason: 'empty', rows: readConvs(document, myId).length });
  const sig = JSON.stringify(items);
  if (sig === syncSig) return void (syncNote = { state: 'ok', rows: items.length }); // ERP đã có đúng danh sách này
  syncAt = now;
  const r = await ask<{ ok: boolean; error?: string; status?: number }>({ type: 'lc-zalo-convs', items, full: true });
  if (r?.ok) {
    syncSig = sig;
    syncNote = { state: 'ok', rows: items.length };
  } else if (r?.error === 'missing') {
    syncOff = now + RETRY_MISSING_MS;
    syncNote = { state: 'error', reason: 'missing' };
  } else if (r?.error === 'account') {
    account = false;
    syncNote = { state: 'error', reason: 'account' };
  } else syncNote = { state: 'error', reason: 'http', status: typeof r?.status === 'number' ? r.status : 0 };
}

/** cuộc đã đưa lịch sử (đổi cuộc thì đọc lại) */
let histPeer: string | null = null;
let histWait: { peer: string; since: number; sig: string } | null = null;
/** khung tin của cuộc trước: còn y nguyên thì Zalo Web chưa chuyển xong sang cuộc mới */
let viewSig = '';
/** (0.7.32) mã tin → dấu đã gửi ERP (chữ, ảnh, thả cảm xúc); mã tin → lúc thấy lần đầu trong khung tin */
const sentSig = new Map<string, string>();
const seenAt = new Map<string, number>();
let refreshAt = 0;
/** (0.7.32) mẫu cấu trúc chỗ chưa đọc được (đi kèm báo cáo sức khoẻ) */
let domNote: ZaloDomSample | null = null;

function history(convs: Conv[]): void {
  const open = convs.find((c) => c.open);
  if (!open || open.peer === histPeer) return;
  const bs = bubbles(document, MAX_HISTORY);
  const sig = bs.map((b) => b.id ?? `~${b.text.slice(0, 24)}`).join('|');
  if (!isPerson(open.peer) && !open.group) {
    // mã lạ (hộp người lạ, lời mời kết bạn…): không đọc tin
    histPeer = open.peer;
    viewSig = sig;
    histWait = null;
    return;
  }
  const now = Date.now();
  if (!histWait || histWait.peer !== open.peer || histWait.sig !== sig) {
    histWait = { peer: open.peer, since: now, sig };
    return;
  }
  if (now - histWait.since < HISTORY_SETTLE_MS || (sig && sig === viewSig)) return;
  histPeer = open.peer;
  viewSig = sig;
  histWait = null;
  if (sentSig.size > 5000) sentSig.clear();
  if (seenAt.size > 5000) seenAt.clear();
  if (bs.some((b) => b.reactions)) reactDom = true;
  for (const b of bs) {
    if (!b.id) continue; // không có mã tin thì ERP không bỏ trùng được: không đưa
    if (!seenAt.has(b.id)) seenAt.set(b.id, now);
    if (sentSig.has(b.id)) continue;
    sentSig.set(b.id, sigOf(b));
    outbox.push(itemOf(open, b, true));
  }
}

/**
 * (0.7.32) Khung tin của cuộc đang mở đổi sau khi đã đưa lịch sử: thả cảm xúc mới / bỏ, ảnh vừa lên máy chủ (blob: → https), tin cũ nạp thêm khi
 * cuộn lên. Tin đã gửi mà dấu đổi → gửi lại đúng tin đó (cùng mã, `history`). Tin chưa gửi chỉ đưa (làm lịch sử) khi đã hiện quá NEW_GRACE_MS —
 * tin mới đến phải đi đường «tin mới» trước (tính chưa đọc, tự trả lời). Cũng lấy mẫu cấu trúc của chỗ chưa đọc được.
 */
function refresh(convs: Conv[]): void {
  const open = convs.find((c) => c.open);
  if (!open || open.peer !== histPeer || (!isPerson(open.peer) && !open.group)) return;
  const now = Date.now();
  if (now - refreshAt < REFRESH_MS) return;
  refreshAt = now;
  const unread: HTMLElement[] = [];
  const bs = bubbles(document, MAX_HISTORY, new Date(), unread);
  sample(bs, unread);
  if (bs.some((b) => b.reactions)) reactDom = true;
  for (const b of bs) {
    if (!b.id) continue;
    if (!seenAt.has(b.id)) seenAt.set(b.id, now);
    const sig = sigOf(b);
    const prev = sentSig.get(b.id);
    if (prev === sig) continue;
    if (prev === undefined && now - (seenAt.get(b.id) ?? now) < NEW_GRACE_MS) continue;
    sentSig.set(b.id, sig);
    outbox.push(itemOf(open, b, true));
  }
}

/** (0.7.32) Mẫu CẤU TRÚC (không chữ, không đường dẫn) của: tin không đọc ra chữ hay ảnh; vùng thả cảm xúc (không thấy thì một dòng tin); một dòng danh sách. */
function sample(bs: Bubble[], unread: HTMLElement[]): void {
  const odd = Array.from(new Set(unread.slice(-12).map((el) => skeleton(el)))).slice(0, 3);
  const root = document.querySelector(`${SEL.unit} ${SEL.reaction}, .chat-item ${SEL.reaction}`);
  const last = bs[bs.length - 1]?.el;
  const holder = root ?? last?.closest('.chat-item') ?? last?.parentElement ?? null;
  const row = document.querySelector(`${SEL.list} ${SEL.row}`);
  domNote = {
    ...(odd.length ? { bubbles: odd } : {}),
    ...(holder ? { reaction: skeleton(holder, root ? 3 : 4) } : {}),
    ...(row ? { row: skeleton(row, 4) } : {}),
  };
}

// ── 3. điền câu trả lời (người dùng tự gửi) ──────────────────────────────────────────────────────────────────
/** đang điền hay đang tự gửi: không làm hai việc với ô nhắn cùng lúc */
let acting = false;
/** lần cuối trang ERP nhờ «Điền»: chưa tự gửi gì trong LIM.fillMs (đừng đổi cuộc người dùng đang đọc) */
let fillAt = 0;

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
      const shownName = clean(row.querySelector(SEL.name)?.textContent).replace(/^⌛\s*/, '');
      if (shownName === want) return pick(row) ?? (row as HTMLElement);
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
  let opened = false;
  if (el) {
    el.click();
    opened = !!(await waitFor(() => isOpen(find() ?? el, document, name), 4000));
  }
  // đã dùng ô tìm thì để nó trống (Zalo Web không tự xoá: danh sách sẽ mãi là kết quả tìm, và danh sách không về ERP được)
  if (searched && search && search.value) setInput(search, '');
  return opened;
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

/** Dán chữ vào ô nhắn như người dùng dán (trình soạn của Zalo tự xử lý xuống dòng); không nhận thì chèn chữ. */
/**
 * Đặt chữ vào ô nhắn bằng MỘT cách duy nhất — không bao giờ hai (0.7.30 dán rồi, quá 600 ms chưa thấy chữ, chèn thêm bằng `insertText`; trình soạn
 * của Zalo nhận lệnh dán nhưng chèn TRỄ nên ra chữ nhân đôi «XX»):
 *  • tab đang ẩn: chỉ `insertText` (đồng bộ; tab ẩn thì trình soạn không chạy kịp phần chèn trễ của lệnh dán);
 *  • tab đang hiện: dán như người dùng dán; trình soạn nhận (chặn mặc định) thì CHỈ chờ nó chèn, dù trễ; không nhận thì `insertText`.
 * Trả lại ô nhắn (đọc lại từ trang: Zalo có thể vẽ lại ô) khi chữ đã đúng, không thì null.
 */
async function putText(box: HTMLElement, text: string): Promise<HTMLElement | null> {
  box.focus();
  caretToEnd(box);
  if (document.hidden) {
    document.execCommand('insertText', false, text);
  } else {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const taken = !box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    if (!taken) document.execCommand('insertText', false, text);
  }
  return waitFor(() => {
    const b = inputBox(document);
    return b && sameText(boxText(b), text) ? b : null;
  }, 3000);
}

/**
 * Ngay trước khi bấm Enter: đọc lại ô nhắn THẬT, đợi một chút rồi đọc lại lần nữa — chữ phải đúng `text` cả hai lần (bắt chữ dán trễ chèn thêm,
 * hay ô vừa được vẽ lại). Đúng thì trả ô nhắn; sai thì null (người gọi xoá chữ, không bấm Enter).
 */
async function settled(text: string): Promise<HTMLElement | null> {
  const first = inputBox(document);
  if (!first || !sameText(boxText(first), text)) return null;
  if (!document.hidden) await new Promise((r) => setTimeout(r, 400));
  const b = inputBox(document);
  return b && sameText(boxText(b), text) ? b : null;
}

/** Sau khi tin đi: ô nhắn phải trống; chữ vừa gửi hiện lại (lệnh dán trễ) thì xoá, để lần sau không thành «chữ soạn dở» hay bị gửi lần hai. */
async function afterSend(text: string): Promise<void> {
  if (!document.hidden) await new Promise((r) => setTimeout(r, 1500));
  const b = inputBox(document);
  if (b && boxText(b) && (sameText(boxText(b), text) || sameText(boxText(b), text + text))) clearBox(b);
}

/** Xoá chữ trong ô nhắn (chữ tiện ích vừa điền cho câu tự gửi không đi được). */
function clearBox(box: HTMLElement): void {
  box.focus();
  const sel = window.getSelection();
  if (sel) {
    const r = document.createRange();
    r.selectNodeContents(box);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  document.execCommand('delete');
  if (boxText(box)) {
    box.textContent = '';
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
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
  if (acting) return { ok: false, error: 'Tiện ích đang làm việc khác trên Zalo Web. Đợi vài giây rồi bấm «Điền lại».' };
  acting = true;
  fillAt = Date.now();
  try {
    text = text.slice(0, MAX_TEXT);
    if (!(await openConv(peer, name)))
      return { ok: false, error: `Không mở được cuộc trò chuyện với ${name || 'người này'} trên Zalo Web. Mở cuộc đó rồi bấm «Điền lại».` };
    const box = await waitFor(() => inputBox(document), 5000);
    if (!box) return { ok: false, error: 'Không thấy ô nhắn của Zalo Web.' };
    const before = boxText(box);
    if (before && !sameText(before, text)) return { ok: false, error: 'Ô nhắn trên Zalo Web đang có chữ. Xoá đi rồi bấm «Điền lại».' };
    if (!before) await putText(box, text);
    else box.focus();
    const ready = await settled(text);
    if (!ready) {
      // chữ không đúng (vd bị chèn hai lần): xoá chữ tiện ích vừa điền, không để người dùng gửi nhầm
      const now = inputBox(document);
      if (!before && now && boxText(now)) clearBox(now);
      return { ok: false, error: 'Zalo Web không nhận đúng chữ điền vào. Bấm «Điền lại», hoặc chép câu trả lời trong ERP rồi dán vào Zalo.' };
    }
    caretToEnd(ready);
    toast('Locaith AI đã điền câu trả lời. Đọc lại rồi bấm Enter để gửi.');
    return { ok: true };
  } finally {
    fillAt = Date.now();
    acting = false;
  }
}

// ── 4. «Trả lời tự động» (chỉ khi người dùng bật trong ERP) ──────────────────────────────────────────────────
/** lần cuối người dùng bấm phím / chuột trong Zalo Web (chỉ sự kiện thật của người, `isTrusted`) */
let lastInput = Date.now();
let moveAt = 0;
const INPUT_EVENTS = ['keydown', 'mousedown', 'pointerdown', 'wheel', 'touchstart', 'mousemove'] as const;
function onInput(e: Event): void {
  if (!e.isTrusted) return;
  const now = Date.now();
  if (e.type === 'mousemove') {
    if (now - moveAt < 1000) return;
    moveAt = now;
  }
  lastInput = now;
}
/** Zalo Web không có ai dùng: tab đang ẩn, hoặc không phím / chuột LIM.idleMs */
const idle = (): boolean => document.hidden || Date.now() - lastInput >= LIM.idleMs;

let pollAt = 0;
/** mã câu `auto` → chữ và lúc thấy lần đầu (chữ đổi thì chờ lại từ đầu) */
const held = new Map<number, { text: string; since: number }>();

async function loadLedger(): Promise<AutoLedger> {
  const got = (await chrome.storage.local.get(ZALO_AUTO).catch(() => ({}))) as Record<string, unknown>;
  return tidyLedger(got[ZALO_AUTO], Date.now());
}
const saveLedger = (l: AutoLedger): Promise<void> => chrome.storage.local.set({ [ZALO_AUTO]: l }).catch(() => undefined);

async function askWaiting(): Promise<ZaloWaiting[] | null> {
  const r = await ask<{ ok: boolean; items?: ZaloWaiting[]; error?: string }>({ type: 'lc-zalo-waiting' });
  if (r?.error === 'account') account = false;
  else if (r?.error === 'missing') pollAt = Date.now() + RETRY_MISSING_MS;
  return r?.ok && Array.isArray(r.items) ? r.items : null;
}

/** Câu chờ gửi: trước hết câu người dùng bấm «Gửi» trong ERP (`send`), rồi câu «Trả lời tự động» (`auto`). Mỗi lượt làm một câu. */
async function outgoing(): Promise<void> {
  const now = Date.now();
  if (now - pollAt < LIM.pollMs || acting) return;
  pollAt = now;
  const all = await askWaiting();
  if (!all) return;
  const ledger = await loadLedger();
  // ── câu «Gửi» (người dùng tự bấm): gửi ngay
  const sends = all.filter((i) => i.send && !ledger.done[String(i.id)]);
  for (const it of sends) {
    const queued = it.at ? Date.parse(it.at) : NaN;
    if (Number.isFinite(queued) && now - queued > SLIM.staleMs) ledger.done[String(it.id)] = { at: now, r: 'send:stale' }; // quá cũ: không gửi nữa
  }
  const ready = sends.filter((i) => !ledger.done[String(i.id)] && (!ledger.tries[String(i.id)] || now - ledger.tries[String(i.id)].at >= SLIM.retryMs));
  if (ready.length) {
    const gate = sendGate(ledger, now, quiet(), SLIM);
    if (gate === 'ok') await sendNow(ready[0], ledger);
    else await saveLedger(ledger);
    // còn câu chờ (hay vừa phải chờ): hẹn dịch vụ nền gõ cửa lại
    if (ready.length > (gate === 'ok' ? 1 : 0)) later(gate === 'send:gap' ? SLIM.gapMs : SLIM.quietMs);
    return;
  }
  // câu «Gửi» đang chờ thử lại (ô nhắn có chữ soạn dở…) không chặn câu tự trả lời; đã hẹn gõ cửa lại khi dừng
  if (sends.length) await saveLedger(ledger);
  // ── câu «Trả lời tự động»
  const items = all.filter((i) => i.auto && !i.send);
  for (const id of Array.from(held.keys())) if (!items.some((i) => i.id === id)) held.delete(id); // đã gửi, hay người dùng huỷ trong ERP
  for (const it of items) {
    const h = held.get(it.id);
    if (!h || h.text !== it.text) held.set(it.id, { text: it.text, since: now }); // câu mới, hay ERP vừa sửa chữ: chờ lại từ đầu
  }
  // một câu mỗi lần: câu cũ nhất đã chờ đủ; câu vừa dừng giữa chừng (ô nhắn có chữ, người dùng quay lại…) thì để lâu hơn mới thử lại
  const next = items.find((it) => {
    const key = String(it.id);
    const t = ledger.tries[key];
    return !ledger.done[key] && now - (held.get(it.id)?.since ?? now) >= LIM.holdMs && (!t || now - t.at >= 2 * LIM.gapMs);
  });
  if (!next) return;
  const gate = autoGate(ledger, now, next, idle(), LIM);
  if (gate === 'auto:group') {
    ledger.done[String(next.id)] = { at: now, r: gate };
    return saveLedger(ledger);
  }
  if (gate !== 'ok' || now - fillAt < LIM.fillMs || !document.querySelector(SEL.list) || searching(document)) return;
  // hỏi lại ERP ngay trước khi gửi: câu còn chờ, đúng chữ, vẫn tự gửi (người dùng có thể vừa huỷ hay sửa trong ERP)
  const again = await askWaiting();
  if (!again?.some((i) => i.id === next.id && i.text === next.text && i.auto && !i.send)) {
    held.delete(next.id);
    return;
  }
  await autoSend(next, ledger);
}

/** Tin của chính mình đang hiện (mã tin, hay chữ khi không có mã): để nhận ra tin vừa đi. */
const mineNow = (): Set<string> => new Set(bubbles(document, 500).filter((b) => b.mine).map((b) => b.id ?? b.text));

/** Bấm Enter MỘT lần trong ô nhắn; Zalo Web không nhận thì bấm nút Gửi MỘT lần. Đi rồi (ô nhắn trống, hay hiện tin mới của mình đúng chữ) là true. */
async function press(box: HTMLElement, text: string, mineBefore: Set<string>): Promise<boolean> {
  const went = (): boolean => !boxText(box) || bubbles(document, 500).some((b) => b.mine && !mineBefore.has(b.id ?? b.text) && sameText(b.text, text));
  box.focus();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  if (await waitFor(went, 2500)) return true;
  const btn = sendButton(document);
  if (!btn) return false;
  btn.click();
  return !!(await waitFor(went, 2500));
}

/** (0.7.31) Tab Zalo Web đang ẩn, hoặc người dùng đã ngừng gõ / bấm SLIM.quietMs: gửi câu «Gửi» được. */
const quiet = (): boolean => document.hidden || Date.now() - lastInput >= SLIM.quietMs;

/** Nhờ dịch vụ nền gõ cửa lại sau `ms` (bộ hẹn giờ của tab nằm nền bị Chrome hãm tới mỗi phút một lần; của dịch vụ nền thì không). */
function later(ms: number): void {
  void ask({ type: 'lc-zalo-later', ms: Math.max(500, Math.min(30_000, Math.round(ms))) });
}

/**
 * (0.7.31) Gửi câu người dùng bấm «Gửi» trong ERP, ngay trong tab Zalo Web đang mở (không đưa tab lên). Người dùng đã chọn chữ và người nhận:
 * không chờ, gửi cả vào nhóm. Không đụng chữ soạn dở; người dùng vừa quay lại thì nhường; một lần Enter (ghi sổ trước); không đi thì xoá chữ.
 */
async function sendNow(it: ZaloWaiting, ledger: AutoLedger): Promise<void> {
  const key = String(it.id);
  acting = true;
  const startInput = lastInput;
  const before = readConvs(document, myId).find((c) => c.open) ?? null;
  const touched = (): boolean => lastInput !== startInput && !document.hidden;
  /** dừng TRƯỚC khi bấm Enter: thử lại sau SLIM.retryMs; ô nhắn có chữ soạn dở / người dùng đang dùng thì thử mãi (người dùng bấm «Gửi» rồi), lỗi khác năm lần thì thôi */
  const retry = async (r: string): Promise<void> => {
    const t = ledger.tries[key] ?? { at: 0, n: 0 };
    ledger.tries[key] = { at: Date.now(), n: t.n + 1 };
    if (r !== 'send:draft' && r !== 'send:busy' && t.n + 1 >= 5) ledger.done[key] = { at: Date.now(), r };
    await saveLedger(ledger);
    later(SLIM.retryMs);
  };
  let moved = false;
  try {
    if (!(await openConv(it.peer_id, it.peer_name))) return await retry('send:open');
    moved = !!before && before.peer !== it.peer_id;
    const box = await waitFor(() => inputBox(document), 5000);
    if (!box) return await retry('send:box');
    const had = boxText(box);
    if (had && !sameText(had, it.text)) return await retry('send:draft'); // chữ người dùng soạn dở ở cuộc này: không đụng
    if (touched()) return await retry('send:busy');
    if (!had) await putText(box, it.text);
    // chữ phải đúng MỘT bản, hai lần đọc liền nhau, ngay trước khi bấm Enter
    const ready = await settled(it.text);
    if (!ready || touched()) {
      const now = inputBox(document);
      if (now && boxText(now) && !had) clearBox(now);
      return await retry(ready ? 'send:busy' : 'send:fill');
    }
    const mineBefore = mineNow();
    ledger.sends.push(Date.now());
    ledger.done[key] = { at: Date.now(), r: 'send:pressed' };
    await saveLedger(ledger);
    const ok = await press(ready, it.text, mineBefore);
    ledger.done[key] = { at: Date.now(), r: ok ? 'send:sent' : 'send:stuck' };
    await saveLedger(ledger);
    if (!ok) {
      clearBox(inputBox(document) ?? ready); // ERP vẫn hiện «đang gửi», người dùng có «Điền lại»
      return;
    }
    await afterSend(it.text);
    // tin vừa đi về ERP (đánh dấu đã gửi) khi cuộc này còn mở, rồi mới trả lại cuộc người dùng đang mở
    await waitFor(() => readConvs(document, myId).find((c) => c.peer === it.peer_id && c.mine) ?? null, 4000);
    collect();
    await flush();
  } finally {
    if (moved && before && !touched()) await openConv(before.peer, before.name).catch(() => false);
    acting = false;
  }
}

async function autoSend(it: ZaloWaiting, ledger: AutoLedger): Promise<void> {
  const key = String(it.id);
  acting = true;
  const startInput = lastInput;
  const before = readConvs(document, myId).find((c) => c.open) ?? null;
  const target = readConvs(document, myId).find((c) => c.peer === it.peer_id);
  /** người dùng vừa quay lại Zalo Web (bấm phím / chuột khi tab đang hiện): nhường */
  const touched = (): boolean => lastInput !== startInput && !document.hidden;
  /** dừng TRƯỚC khi bấm Enter: thử lại lần sau, ba lần thì thôi (`final`: thôi ngay) */
  const giveUp = async (r: string, final = false): Promise<void> => {
    const t = ledger.tries[key] ?? { at: 0, n: 0 };
    ledger.tries[key] = { at: Date.now(), n: t.n + 1 };
    if (final || t.n + 1 >= 3) ledger.done[key] = { at: Date.now(), r };
    await saveLedger(ledger);
  };
  /** đã chuyển Zalo Web sang cuộc khác: xong (gửi được hay không) thì trả lại cuộc người dùng đang mở */
  let moved = false;
  try {
    // tài khoản chính thức / hệ thống, cuộc với chính mình, nhóm: không bao giờ tự trả lời (ERP cũng không gửi câu tự động cho các cuộc này)
    if (target && (target.official || target.self || target.group)) return await giveUp('auto:official', true);
    if (!(await openConv(it.peer_id, it.peer_name))) return await giveUp('auto:open');
    moved = !!before && before.peer !== it.peer_id;
    const shownNow = readConvs(document, myId).find((c) => c.peer === it.peer_id);
    if (shownNow && (shownNow.official || shownNow.self || shownNow.group)) return await giveUp('auto:official', true);
    // chỉ TRẢ LỜI: tin cuối của cuộc này phải là của người kia — người dùng đã tự trả lời rồi thì thôi
    const last = await waitFor(() => {
      const v = lastIsMine(document);
      return v === null ? null : { v };
    }, 4000);
    if (!last) return await giveUp('auto:empty');
    if (last.v) return await giveUp('auto:answered', true);
    const box = await waitFor(() => inputBox(document), 5000);
    if (!box) return await giveUp('auto:box');
    const had = boxText(box);
    if (had && !sameText(had, it.text)) return await giveUp('auto:draft'); // ô nhắn có chữ người dùng đang soạn: không đụng
    if (touched()) return await giveUp('auto:busy');
    if (!had) await putText(box, it.text);
    // chữ phải đúng MỘT bản, hai lần đọc liền nhau, ngay trước khi bấm Enter
    const ready = await settled(it.text);
    if (!ready || touched()) {
      const now = inputBox(document);
      if (now && boxText(now) && !had) clearBox(now);
      return await giveUp(ready ? 'auto:busy' : 'auto:fill');
    }
    // ghi sổ TRƯỚC khi bấm Enter: dù sau đó ra sao, câu này không bao giờ được bấm Enter lần hai
    const mineBefore = mineNow();
    ledger.sent.push(Date.now());
    ledger.done[key] = { at: Date.now(), r: 'auto:pressed' };
    await saveLedger(ledger);
    const ok = await press(ready, it.text, mineBefore);
    if (!ok) {
      clearBox(inputBox(document) ?? ready);
      ledger.done[key] = { at: Date.now(), r: 'auto:stuck' };
      await saveLedger(ledger);
      return;
    }
    await afterSend(it.text);
    ledger.done[key] = { at: Date.now(), r: 'auto:sent' };
    await saveLedger(ledger);
    toast(`Locaith AI đã tự trả lời ${it.peer_name || 'tin nhắn'} («Trả lời tự động» đang bật trong ERP).`);
    // tin vừa đi về ERP với đủ chữ và mã tin (ERP đánh dấu đã gửi) — đọc khi cuộc này còn mở, trước khi trả lại cuộc người dùng đang mở
    await waitFor(() => readConvs(document, myId).find((c) => c.peer === it.peer_id && c.mine) ?? null, 4000);
    collect();
    await flush();
  } finally {
    // người dùng vừa quay lại thì để yên; không thì trả lại cuộc họ đang mở
    if (moved && before && !touched()) await openConv(before.peer, before.name).catch(() => false);
    acting = false;
  }
}

// ── vòng đọc ─────────────────────────────────────────────────────────────────────────────────────────────────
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
    health({ state: 'reading', list: true, input: !!inputBox(document), me: meKind, sync: account ? syncNote : null });
    if (!account) return;
    seen ??= await loadSeen();
    const convs = collect();
    if (!acting) {
      watchView();
      history(convs);
      refresh(convs);
    }
    await flush();
    saveSeen();
    await syncList();
    health({ state: 'reading', list: true, input: !!inputBox(document), me: meKind, sync: syncNote, dom: domNote });
    if (!acting && account) await outgoing();
  } finally {
    busy = false;
    if (kicked) {
      kicked = false;
      void Promise.resolve().then(() => tick());
    }
  }
}

/** (0.7.31) Trang ERP vừa có câu «Gửi» (hay dịch vụ nền hẹn lại): hỏi ERP ngay, không chờ lần hỏi kế tiếp. */
let kicked = false;
function kick(): void {
  pollAt = 0;
  if (busy) kicked = true;
  else void tick();
}

// ── khởi động ────────────────────────────────────────────────────────────────────────────────────────────────
let watched: Element | null = null;
let timer = 0;
let interval = 0;
const observer = new MutationObserver(() => {
  if (!timer) timer = window.setTimeout(() => ((timer = 0), void tick()), 150);
});

/** (0.7.32) Theo dõi khung tin của cuộc đang mở (thả cảm xúc, ảnh lên máy chủ…): đổi thì đọc lại sau REFRESH_MS. Gắn lại khi Zalo Web dựng lại khung. */
let viewWatched: Element | null = null;
let viewTimer = 0;
const viewObserver = new MutationObserver(() => {
  if (!viewTimer) viewTimer = window.setTimeout(() => ((viewTimer = 0), void tick()), REFRESH_MS);
});
function watchView(): void {
  const first = document.querySelector(SEL.unit);
  let root: Element | null = first?.closest('#messageViewContainer, [id*="messageView"], [class*="message-view"], [class*="chat-content"]') ?? null;
  if (!root && first) {
    root = first;
    for (let i = 0; i < 4 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement;
  }
  if (root === viewWatched) return;
  viewObserver.disconnect();
  viewWatched = root;
  if (root) viewObserver.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'src', 'style', 'title', 'data-emoji'] });
}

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
  viewObserver.disconnect();
  viewWatched = null;
  window.clearTimeout(viewTimer);
  window.clearInterval(interval);
  window.clearTimeout(timer);
  for (const t of INPUT_EVENTS) window.removeEventListener(t, onInput, true);
}

function start(): void {
  window.__lcZalo = ME;
  for (const t of INPUT_EVENTS) window.addEventListener(t, onInput, { capture: true, passive: true });
  chrome.runtime.onMessage.addListener((raw: unknown, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => {
    const m = raw as { type?: unknown; peer_id?: unknown; peer_name?: unknown; text?: unknown } | null;
    if (!current() || sender.id !== chrome.runtime.id || !m || typeof m.type !== 'string') return;
    if (m.type === 'lc-zalo-alive') {
      reply({ alive: true, ready: !!document.querySelector(SEL.list) });
      return;
    }
    if (m.type === 'lc-zalo-kick') {
      kick();
      reply({ ok: true });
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
