/**
 * Dịch vụ nền của «Zalo cá nhân qua Zalo Web» (xem protocol.ts). Ba việc:
 *  1. nhận tin của trang ERP (`externally_connectable`, CHỈ ERP_ORIGINS): `locaith.ping` (trạng thái), `locaith.zalo.link` (giữ token ERP cấp, mở trang
 *     xin phép), `locaith.zalo.fill` (mở Zalo Web, nhờ mã trong trang điền câu trả lời đã duyệt — KHÔNG gửi), (0.7.31) `locaith.zalo.kick` (người dùng
 *     vừa bấm «Gửi» trong ERP: gõ cửa mã trong Zalo Web đang mở để nó hỏi ERP ngay — KHÔNG đưa tab Zalo Web lên, không mang chữ hay người nhận);
 *  2. đăng ký mã chạy trong chat.zalo.me (zalo-content.js) — chỉ khi người dùng đã đồng ý ở trang zalo-connect.html (bản đồng ý ZALO_CONSENT_V) VÀ Chrome
 *     đã cấp quyền chat.zalo.me;
 *  3. chuyển những gì mã trong trang đọc được về ERP bằng token đó (ERP trả 401 = kết nối đã bị gỡ: xoá token, gỡ mã trong trang, ngừng ngay):
 *     tin (`/inbound`), (0.7.30) danh sách cuộc trò chuyện (`/conversations`), và hỏi ERP câu nào chờ gửi (`/waiting` — chỉ chuyển cho mã trong trang
 *     những câu `auto` gửi cho một người, không bao giờ câu của nhóm).
 */
import {
  apiFor,
  erpOriginOk,
  isGroupId,
  isPersonId,
  MAX_ATTACH,
  MAX_CONVS,
  MAX_TEXT,
  TOKEN_RE,
  tokenIds,
  ZALO_CONNECT_PAGE,
  ZALO_CONSENT_V,
  ZALO_HEALTH,
  ZALO_KEY,
  ZALO_MATCH,
  ZALO_ORIGIN,
  ZALO_SCRIPT_FILE,
  ZALO_SCRIPT_ID,
  SYNC_REASONS,
  reactionCode,
  zaloUrl,
  type ZaloAttachment,
  type ZaloConv,
  type ZaloDomSample,
  type ZaloHealth,
  type ZaloItem,
  type ZaloLink,
  type ZaloReaction,
  type ZaloSync,
  type ZaloWaiting,
} from './protocol';

/** Người dùng đã đồng ý ở trang zalo-connect.html (`{ v, at }`; v < ZALO_CONSENT_V là đồng ý cho bản cũ, phải hỏi lại). Quyền `<all_urls>` cấp cho việc
 *  khác KHÔNG thay được sự đồng ý này. */
export const ZALO_CONSENT = 'lc.zalo.consent';

type Msg = Record<string, unknown> & { type?: unknown };

export interface ZaloSwOptions {
  testBuild: boolean;
  /** test thay được; mặc định fetch của dịch vụ nền */
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** thời gian chờ mã trong trang Zalo Web sẵn sàng khi phải mở trang mới */
  aliveMs?: number;
}

export interface ZaloSw {
  link(): Promise<ZaloLink | null>;
  ensureScript(): Promise<boolean>;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** địa chỉ ảnh: chỉ https, dài quá thì bỏ (cắt ngắn một địa chỉ là làm hỏng nó) */
const httpsUrl = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\//.test(v.trim()) && v.trim().length <= 500 ? v.trim() : null);
/** ERP trả 404 có hai nghĩa: `zalo_error:` = tài khoản Zalo này không còn của tiện ích; còn lại = ERP chưa có đường đó (bản ERP cũ hơn tiện ích). */
const zaloError = (data: unknown): boolean => /^zalo_error:/.test(String((data as { detail?: unknown } | null)?.detail ?? ''));

/** Câu lỗi ERP trả (`{"detail":"zalo_error:…"}`) thành chữ cho người dùng. */
function erpError(data: unknown, status: number): string {
  const d = (data as { detail?: unknown } | null)?.detail;
  const s = typeof d === 'string' ? d.replace(/^zalo_error:/, '') : '';
  return s.slice(0, 200) || `ERP trả lỗi ${status}.`;
}

export function installZalo(opts: ZaloSwOptions): ZaloSw {
  const doFetch: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const local = chrome.storage.local;

  const getLink = async (): Promise<ZaloLink | null> => {
    const v = (await local.get(ZALO_KEY))[ZALO_KEY] as ZaloLink | undefined;
    return v && typeof v.token === 'string' && typeof v.api === 'string' && typeof v.origin === 'string' ? v : null;
  };
  const setLink = async (l: ZaloLink | null): Promise<void> => (l ? local.set({ [ZALO_KEY]: l }) : local.remove([ZALO_KEY, ZALO_HEALTH]));
  const consented = async (): Promise<boolean> => (((await local.get(ZALO_CONSENT))[ZALO_CONSENT] as { v?: number } | undefined)?.v ?? 0) >= ZALO_CONSENT_V;
  const permitted = (): Promise<boolean> => chrome.permissions.contains({ origins: [ZALO_MATCH] }).catch(() => false);
  const zaloTabs = (): Promise<chrome.tabs.Tab[]> => chrome.tabs.query({ url: ZALO_MATCH }).catch(() => []);
  const dropScript = (): Promise<void> => chrome.scripting.unregisterContentScripts({ ids: [ZALO_SCRIPT_ID] }).catch(() => undefined);
  const openConnect = async (company: string): Promise<void> => {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`${ZALO_CONNECT_PAGE}?company=${encodeURIComponent(company)}`) });
  };

  async function ensureScript(): Promise<boolean> {
    if (!(await getLink()) || !(await consented()) || !(await permitted())) {
      // chưa nối, chưa đồng ý (hay mới đồng ý bản cũ), hoặc Chrome chưa cấp quyền: mã trong trang không được chạy
      await dropScript();
      return false;
    }
    const have = await chrome.scripting.getRegisteredContentScripts({ ids: [ZALO_SCRIPT_ID] }).catch(() => []);
    if (!have.length) {
      await chrome.scripting.registerContentScripts([
        { id: ZALO_SCRIPT_ID, matches: [ZALO_MATCH], js: [ZALO_SCRIPT_FILE], runAt: 'document_idle', persistAcrossSessions: true },
      ]);
      // Zalo Web đang mở từ trước: nạp ngay (mã trong trang tự chặn chạy hai lần).
      for (const t of await zaloTabs()) {
        if (t.id !== undefined) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: [ZALO_SCRIPT_FILE] }).catch(() => undefined);
      }
    }
    return true;
  }

  /** `quiet`: lỗi của đường này không ghi vào liên kết (trang ERP không hiện) — các đường phụ như danh sách, câu chờ gửi. */
  async function erp(path: string, body?: unknown, quiet = false): Promise<{ ok: boolean; status: number; data: unknown }> {
    const l = await getLink();
    if (!l) return { ok: false, status: 0, data: null };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 15_000);
    try {
      const res = await doFetch(l.api + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${l.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        signal: ctl.signal,
      });
      const data: unknown = await res.json().catch(() => null);
      if (res.status === 401) {
        // ERP đã gỡ kết nối (hoặc token sai): ngừng ngay, không đọc Zalo Web nữa.
        await setLink(null);
        await dropScript();
      } else if (!res.ok && !quiet) {
        const now = await getLink();
        if (now) await setLink({ ...now, error: erpError(data, res.status) });
      }
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  // ── trang ERP ────────────────────────────────────────────────────────────────────────────────────────────
  async function ping(origin: string): Promise<unknown> {
    const l = await getLink();
    const health = ((await local.get(ZALO_HEALTH))[ZALO_HEALTH] as ZaloHealth | undefined) ?? null;
    const permission = (await permitted()) && (await consented());
    return {
      version: chrome.runtime.getManifest().version,
      zalo: {
        linked: !!l && l.origin === origin,
        link: l ? tokenIds(l.token) : null,
        permission,
        company: l?.company ?? null,
        account: l?.account?.name ?? null,
        error: l?.error ?? null,
        health: l ? health : null,
        // (0.7.31) danh sách cuộc trò chuyện về ERP tới đâu (trang ERP hiện «Chưa đồng bộ danh sách vì …»)
        sync: l ? (health?.sync ?? null) : null,
        // (0.7.32) mẫu cấu trúc chỗ tiện ích chưa đọc được (không chữ, không đường dẫn)
        dom: l ? (health?.dom ?? null) : null,
        // việc bản này làm được: trang ERP chỉ dựa vào «Gửi» trực tiếp khi có `send` (bản cũ hơn: dùng «Điền»)
        features: ['conversations', 'history', 'auto', 'send', 'kick', 'attachments', 'reactions'],
      },
    };
  }

  async function link(m: Msg, origin: string): Promise<unknown> {
    const token = typeof m.token === 'string' && TOKEN_RE.test(m.token) ? m.token : null;
    const api = apiFor(m.api, origin);
    const company = str(m.company, 120);
    if (!token || !api) return { ok: false, error: 'Dữ liệu nối không hợp lệ. Tải lại trang ERP rồi thử lại.' };
    await setLink({ token, api, origin, company, at: Date.now(), account: null, error: null });
    if (await ensureScript()) return { ok: true, permission: true };
    await dropScript();
    await openConnect(company);
    return { ok: true, permission: false };
  }

  type Alive = { alive: boolean; ready: boolean };
  async function alive(tabId: number, ms: number): Promise<Alive | null> {
    const end = Date.now() + ms;
    let last: Alive | null = null;
    let injected = false;
    while (Date.now() < end) {
      last = (await chrome.tabs.sendMessage(tabId, { type: 'lc-zalo-alive' }).catch(() => null)) as Alive | null;
      if (last?.ready) return last;
      if (!last && !injected) {
        // trang mở từ trước khi mã được đăng ký, hay mã cũ của bản trước: nạp một lần
        injected = true;
        await chrome.scripting.executeScript({ target: { tabId }, files: [ZALO_SCRIPT_FILE] }).catch(() => undefined);
        continue;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return last;
  }

  async function fill(m: Msg, origin: string): Promise<unknown> {
    const l = await getLink();
    if (!l || l.origin !== origin) return { ok: false, error: 'Tiện ích chưa nối với ERP này. Bấm «Kết nối Zalo cá nhân».' };
    if (!(await ensureScript())) {
      await openConnect(l.company);
      return { ok: false, error: 'Chưa cho phép tiện ích đọc Zalo Web: bấm «Đồng ý» ở trang vừa mở rồi thử lại.' };
    }
    const peer_id = str(m.peer_id, 96);
    const peer_name = str(m.peer_name, 190);
    const text = typeof m.text === 'string' ? m.text.slice(0, MAX_TEXT) : '';
    if (!peer_id || !text.trim()) return { ok: false, error: 'Thiếu người nhận hoặc nội dung.' };
    let tab = (await zaloTabs())[0];
    if (tab?.id === undefined) tab = await chrome.tabs.create({ url: `${ZALO_ORIGIN}/`, active: true });
    else await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    const state = await alive(tab.id as number, opts.aliveMs ?? 25_000);
    if (!state?.alive) return { ok: false, error: 'Zalo Web chưa mở xong. Đợi trang tải xong rồi bấm «Điền lại».' };
    if (!state.ready) return { ok: false, error: 'Zalo Web chưa đăng nhập: quét mã QR trên trang Zalo Web rồi bấm «Điền lại».' };
    const r = await chrome.tabs.sendMessage(tab.id as number, { type: 'lc-zalo-fill', peer_id, peer_name, text }).catch(() => null);
    return r ?? { ok: false, error: 'Zalo Web không trả lời. Tải lại trang Zalo Web rồi bấm «Điền lại».' };
  }

  chrome.runtime.onMessageExternal?.addListener((raw: unknown, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => {
    const m = raw as Msg | null;
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('locaith.')) return;
    const origin = String(sender.origin ?? '');
    // Chỉ trang ERP: tin từ trang khác bị bỏ qua (trang gửi nhận lỗi «không có ai trả lời» của Chrome).
    if (!erpOriginOk(origin, opts.testBuild)) return;
    const run =
      m.type === 'locaith.ping'
        ? ping(origin)
        : m.type === 'locaith.zalo.link'
          ? link(m, origin)
          : m.type === 'locaith.zalo.fill'
            ? fill(m, origin)
            : m.type === 'locaith.zalo.kick'
              ? kick(origin)
              : null;
    if (!run) return;
    run.then(reply, () => reply({ ok: false, error: 'Tiện ích gặp lỗi, thử lại.' }));
    return true;
  });

  // ── mã trong trang Zalo Web và trang xin phép ───────────────────────────────────────────────────────────
  async function hello(m: Msg): Promise<unknown> {
    const me = (m.me ?? {}) as Msg;
    const external_id = str(me.external_id, 64);
    if (!external_id) return { ok: false, error: 'Không đọc được tài khoản Zalo trên Zalo Web.' };
    const r = await erp('/zalo/personal/hello', { external_id, name: str(me.name, 190) || null, avatar_url: str(me.avatar_url, 500) || null });
    const l = await getLink();
    if (!r.ok || !l) return { ok: false, error: l?.error ?? 'Không nối được ERP.' };
    const acc = r.data as { id?: unknown; name?: unknown };
    if (typeof acc?.id !== 'number') return { ok: false, error: 'ERP trả dữ liệu lạ.' };
    await setLink({ ...l, account: { id: acc.id, name: str(acc.name, 190) }, error: null });
    return { ok: true };
  }

  async function inbound(m: Msg): Promise<unknown> {
    const l = await getLink();
    if (!l?.account) return { ok: false, error: 'account' };
    const items: ZaloItem[] = (Array.isArray(m.items) ? m.items : []).slice(0, 50).flatMap((x: unknown) => {
      const i = x as Msg;
      const it: ZaloItem = {
        id: str(i.id, 96),
        peer_id: str(i.peer_id, 96),
        peer_name: str(i.peer_name, 190),
        peer_avatar: httpsUrl(i.peer_avatar),
        text: typeof i.text === 'string' ? i.text.slice(0, MAX_TEXT) : '',
        mine: i.mine === true,
      };
      // (0.7.30) nhóm (mã `g…`): kèm tên người viết; tin đọc khi mở cuộc (`history`): chỉ của một người hay một nhóm; dấu tài khoản chính thức / chính mình
      const group = isGroupId(it.peer_id);
      if (group) {
        it.group = true;
        const sender = str(i.sender, 190);
        if (sender && !it.mine) it.sender = sender;
      }
      if (i.history === true) {
        if (!group && !isPersonId(it.peer_id)) return [];
        it.history = true;
      }
      if (i.official === true && !group) it.official = true;
      if (i.self === true && !group) it.self = true;
      const at = str(i.at, 40);
      if (at && !Number.isNaN(Date.parse(at))) it.at = at;
      // (0.7.32) ảnh / sticker: chỉ https trên máy chủ Zalo, tối đa MAX_ATTACH; thả cảm xúc: emoji hay mã của Zalo, đủ danh sách ([] = không còn)
      const atts = (Array.isArray(i.attachments) ? i.attachments : []).slice(0, MAX_ATTACH).flatMap((x: unknown): ZaloAttachment[] => {
        const a = x as Msg;
        const url = zaloUrl(a?.url);
        const kind = ['image', 'sticker', 'file', 'video'].includes(String(a?.kind)) ? (a.kind as ZaloAttachment['kind']) : null;
        if (!url || !kind) return [];
        const out: ZaloAttachment = { kind, url };
        const w = typeof a.w === 'number' && a.w > 0 && a.w < 20_000 ? Math.round(a.w) : 0;
        const h = typeof a.h === 'number' && a.h > 0 && a.h < 20_000 ? Math.round(a.h) : 0;
        if (w && h) [out.w, out.h] = [w, h];
        const name = str(a.name, 190);
        if (name) out.name = name;
        return [out];
      });
      if (atts.length) it.attachments = atts;
      if (Array.isArray(i.reactions)) {
        it.reactions = i.reactions.slice(0, 20).flatMap((x: unknown): ZaloReaction[] => {
          const r = x as Msg;
          const emoji = reactionCode(r?.emoji);
          const count = typeof r?.count === 'number' && Number.isFinite(r.count) ? Math.max(1, Math.min(9999, Math.round(r.count))) : 1;
          return emoji ? [{ emoji, count, mine: r.mine === true }] : [];
        });
      }
      return it.id && it.peer_id && (it.text.trim() || atts.length) ? [it] : [];
    });
    if (!items.length) return { ok: true, kept: 0 };
    const r = await erp(`/zalo/personal/${l.account.id}/inbound`, { items });
    if (r.status === 404) return dropAccount();
    return { ok: r.ok, kept: (r.data as { kept?: number } | null)?.kept ?? 0 };
  }

  /** ERP nói tài khoản Zalo này không còn của tiện ích: quên nó, mã trong trang sẽ chào ERP lại. */
  async function dropAccount(): Promise<{ ok: false; error: 'account' }> {
    const now = await getLink();
    if (now) await setLink({ ...now, account: null });
    return { ok: false, error: 'account' };
  }

  /** (0.7.30) Danh sách cuộc trò chuyện Zalo Web đang hiện → ERP (như đồng bộ từ Zalo sang). ERP chỉ cập nhật tên, ảnh, xem trước, giờ, chưa đọc, thứ tự. */
  async function conversations(m: Msg): Promise<unknown> {
    const l = await getLink();
    if (!l?.account) return { ok: false, error: 'account' };
    const items: ZaloConv[] = [];
    for (const x of (Array.isArray(m.items) ? m.items : []).slice(0, MAX_CONVS) as Msg[]) {
      const peer_id = str(x?.peer_id, 96);
      const group = isGroupId(peer_id);
      if (!group && !isPersonId(peer_id)) continue;
      const unread = typeof x.unread === 'number' && Number.isFinite(x.unread) ? Math.max(0, Math.min(999, Math.round(x.unread))) : 0;
      items.push({
        peer_id,
        name: str(x.name, 190),
        avatar: httpsUrl(x.avatar),
        preview: str(x.preview, 300),
        mine: x.mine === true,
        unread,
        time: str(x.time, 40) || null,
        group,
        official: !group && x.official === true,
        self: !group && x.self === true,
        order: items.length,
      });
    }
    if (!items.length) return { ok: true, kept: 0 };
    const r = await erp(`/zalo/personal/${l.account.id}/conversations`, { items, full: m.full !== false }, true);
    if (r.status === 404) return zaloError(r.data) ? dropAccount() : { ok: false, error: 'missing' };
    if (!r.ok) return { ok: false, error: 'http', status: r.status };
    return { ok: true, kept: (r.data as { kept?: number } | null)?.kept ?? 0 };
  }

  /** (0.7.30) Câu ERP đã duyệt còn chờ gửi. Mã trong trang CHỈ nhận: câu `auto` (người dùng bật «Trả lời tự động») gửi cho MỘT NGƯỜI — câu `auto`
   *  của nhóm không bao giờ tới; và (0.7.31) câu `send` (người dùng tự bấm «Gửi» trong ERP) cho một người hay một nhóm. Câu khác vẫn chờ người dùng
   *  bấm «Điền lại» ở ERP rồi tự Enter. */
  async function waiting(): Promise<unknown> {
    const l = await getLink();
    if (!l?.account) return { ok: false, error: 'account' };
    const r = await erp(`/zalo/personal/${l.account.id}/waiting`, undefined, true);
    if (r.status === 404) return zaloError(r.data) ? dropAccount() : { ok: false, error: 'missing' };
    if (!r.ok) return { ok: false };
    const raw = (r.data as { items?: unknown } | null)?.items;
    const items: ZaloWaiting[] = [];
    for (const x of (Array.isArray(raw) ? raw : []).slice(0, 20) as Msg[]) {
      const it: ZaloWaiting = {
        id: typeof x?.id === 'number' && Number.isSafeInteger(x.id) ? x.id : -1,
        peer_id: str(x?.peer_id, 96),
        peer_name: str(x?.peer_name, 190),
        text: typeof x?.text === 'string' ? x.text.slice(0, MAX_TEXT) : '',
        auto: x?.auto === true && x?.send !== true,
        group: x?.group === true,
        send: x?.send === true,
      };
      const at = str(x?.at, 40);
      if (at && !Number.isNaN(Date.parse(at))) it.at = at;
      if (!(it.id > 0) || !it.text.trim()) continue;
      if (it.send ? isPersonId(it.peer_id) || isGroupId(it.peer_id) : it.auto && !it.group && isPersonId(it.peer_id)) items.push(it);
    }
    return { ok: true, items };
  }

  /** (0.7.31) Trang ERP vừa có câu «Gửi»: gõ cửa mã trong mọi tab Zalo Web đang mở (không đưa tab nào lên, không mở tab mới). */
  async function kick(origin: string): Promise<unknown> {
    const l = await getLink();
    if (!l || l.origin !== origin) return { ok: false, error: 'Tiện ích chưa nối với ERP này. Bấm «Kết nối Zalo cá nhân».' };
    if (!(await ensureScript())) return { ok: false, error: 'Chưa cho phép tiện ích đọc Zalo Web.' };
    const tabs = await zaloTabs();
    if (!tabs.length) return { ok: false, error: 'closed', tabs: 0 };
    let reached = 0;
    for (const t of tabs) {
      if (t.id === undefined) continue;
      const state = await alive(t.id, opts.aliveMs !== undefined ? Math.min(opts.aliveMs, 3000) : 3000);
      if (!state?.alive) continue;
      const r = (await chrome.tabs.sendMessage(t.id, { type: 'lc-zalo-kick' }).catch(() => null)) as { ok?: boolean } | null;
      if (r?.ok) reached++;
    }
    return reached ? { ok: true, tabs: reached } : { ok: false, error: 'not-ready', tabs: 0 };
  }

  /** (0.7.31) Mã trong Zalo Web nhờ gõ cửa lại sau `ms` (bộ hẹn giờ của tab nằm nền bị Chrome hãm; của dịch vụ nền thì không). */
  function later(m: Msg, tabId: number | undefined): unknown {
    const ms = typeof m.ms === 'number' && Number.isFinite(m.ms) ? Math.max(500, Math.min(30_000, m.ms)) : 3000;
    if (tabId === undefined) return { ok: false };
    setTimeout(() => void chrome.tabs.sendMessage(tabId, { type: 'lc-zalo-kick' }).catch(() => undefined), ms);
    return { ok: true };
  }

  async function saveHealth(m: Msg): Promise<unknown> {
    const h = (m.health ?? {}) as Partial<ZaloHealth>;
    if (!['login', 'reading', 'changed'].includes(String(h.state))) return { ok: false };
    const clean: ZaloHealth = { at: Date.now(), state: h.state as ZaloHealth['state'], list: h.list === true, input: h.input === true, me: h.me === 'uid' || h.me === 'name' ? h.me : null };
    // (0.7.31) danh sách về ERP tới đâu: chỉ trạng thái, lý do và số đếm
    const sy = h.sync as Partial<ZaloSync> | null | undefined;
    if (sy && ['ok', 'waiting', 'error'].includes(String(sy.state))) {
      const num = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : undefined);
      const sync: ZaloSync = { state: sy.state as ZaloSync['state'], at: Date.now() };
      if (SYNC_REASONS.includes(String(sy.reason))) sync.reason = sy.reason as ZaloSync['reason'];
      for (const [k, max] of [['rows', 10_000], ['top', 1_000_000], ['status', 999]] as const) {
        const v = num(sy[k], max);
        if (v !== undefined) sync[k] = v;
      }
      clean.sync = sync;
    }
    // (0.7.32) mẫu cấu trúc: chỉ thẻ, tên lớp, data-component — giữ đúng bộ ký tự đó, cắt ngắn
    const d = h.dom as Partial<ZaloDomSample> | null | undefined;
    if (d && typeof d === 'object') {
      const shape = (v: unknown): string | undefined => (typeof v === 'string' && /^[\w\-.,{}[\]=…]{1,1500}$/.test(v) ? v : undefined);
      const dom: ZaloDomSample = {};
      const bubbles = (Array.isArray(d.bubbles) ? d.bubbles : []).map(shape).filter((x): x is string => !!x).slice(0, 3);
      if (bubbles.length) dom.bubbles = bubbles;
      const reaction = shape(d.reaction);
      if (reaction) dom.reaction = reaction;
      const row = shape(d.row);
      if (row) dom.row = row;
      if (Object.keys(dom).length) clean.dom = dom;
    }
    await local.set({ [ZALO_HEALTH]: clean });
    return { ok: true };
  }

  async function openZalo(): Promise<unknown> {
    const tab = (await zaloTabs())[0];
    if (tab?.id !== undefined) {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    } else await chrome.tabs.create({ url: `${ZALO_ORIGIN}/`, active: true });
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((raw: unknown, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => {
    const m = raw as Msg | null;
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('lc-zalo-') || sender.id !== chrome.runtime.id) return;
    const fromZalo = !!sender.tab && String(sender.url ?? sender.tab.url ?? '').startsWith(`${ZALO_ORIGIN}/`);
    const fromConnect = String(sender.url ?? '').startsWith(chrome.runtime.getURL(ZALO_CONNECT_PAGE));
    let run: Promise<unknown> | null = null;
    if (fromZalo) {
      if (m.type === 'lc-zalo-state') run = (async () => ({ linked: !!(await getLink()) && (await consented()) }))();
      else if (m.type === 'lc-zalo-hello') run = hello(m);
      else if (m.type === 'lc-zalo-inbound') run = inbound(m);
      else if (m.type === 'lc-zalo-convs') run = conversations(m);
      else if (m.type === 'lc-zalo-waiting') run = waiting();
      else if (m.type === 'lc-zalo-later') run = Promise.resolve(later(m, sender.tab?.id));
      else if (m.type === 'lc-zalo-health') run = saveHealth(m);
    } else if (fromConnect) {
      if (m.type === 'lc-zalo-info') run = getLink().then((l) => ({ company: l?.company ?? '' }));
      else if (m.type === 'lc-zalo-granted')
        run = (async () => {
          await local.set({ [ZALO_CONSENT]: { v: ZALO_CONSENT_V, at: Date.now() } });
          return { ok: await ensureScript() };
        })();
      else if (m.type === 'lc-zalo-declined')
        run = (async () => {
          await local.remove(ZALO_CONSENT);
          await dropScript();
          return { ok: true };
        })();
      else if (m.type === 'lc-zalo-open') run = openZalo();
    }
    if (!run) return;
    run.then(reply, () => reply({ ok: false }));
    return true;
  });

  // Quyền chat.zalo.me bị rút (trong Chrome) → gỡ mã trong trang; được cấp lại → đăng ký lại nếu đã nối và đã đồng ý.
  chrome.permissions.onRemoved?.addListener(() => {
    void permitted().then((ok) => (ok ? undefined : dropScript()));
  });
  chrome.permissions.onAdded?.addListener(() => void ensureScript());
  // Mỗi lần dịch vụ nền khởi động: bảo đảm mã trong trang còn được đăng ký (sau cập nhật tiện ích).
  void ensureScript().catch(() => undefined);
  // Vừa cập nhật: mã cũ trong Zalo Web đang mở đã mất kết nối với tiện ích — nạp bản mới (nó thay bản cũ).
  chrome.runtime.onInstalled?.addListener((d) => {
    if (d.reason !== 'update') return;
    void ensureScript()
      .then(async (ok) => {
        if (!ok) return;
        for (const t of await zaloTabs()) {
          if (t.id !== undefined) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: [ZALO_SCRIPT_FILE] }).catch(() => undefined);
        }
      })
      .catch(() => undefined);
  });

  return { link: getLink, ensureScript };
}
