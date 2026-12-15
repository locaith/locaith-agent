/**
 * Đọc giao diện Zalo Web (chat.zalo.me) — CHỈ ở tệp này. Tên lớp / id lấy từ mã của chính Zalo Web (bản 12/2026):
 *  • danh sách cuộc trò chuyện `#conversationListId`; mỗi cuộc là một lớp bọc mang mã cuộc trò chuyện ở `anim-data-id`
 *    (bản cũ mang `id="friend-item-<mã>"`), bên trong là lớp `conv-item` (đang mở thì thêm `selected`/`active`);
 *    tên `.conv-item-title__name`, dòng xem trước `.conv-item-body__main` (tin của mình bắt đầu bằng «Bạn:»), nhãn giờ `.preview-time`
 *    (đậm `--b` khi chưa đọc), số chưa đọc `.z-noti-badge`; ảnh đại diện là `img` trong khối có lớp chứa `avatar` (nhóm: một ảnh là ảnh nhóm riêng,
 *    nhiều ảnh là ảnh ghép của thành viên — coi như không có ảnh); nhóm có mã bắt đầu bằng chữ (`g…`), người là mã toàn số; dòng xem trước của nhóm
 *    là «Tên người viết: chữ»; tài khoản chính thức có dấu xác thực cạnh tên (lớp / title chứa «verif», «official», «oa»);
 *  • ô nhắn `#richInput` (contenteditable), ô tìm `#contact-search-input`, nút Gửi `[data-id="btn_SentMsg_Send"]`;
 *  • bong bóng tin `[data-component="bubble-message"]` (tin của mình có lớp `me`, mã tin trong id `bb_msg_id_<số>`), chữ trong `[data-component="message-text-content"]`;
 *    trong nhóm, tên người viết đứng trước khối tin của người đó (lớp chứa `sender-name`); dòng chia ngày giờ («10:25 Hôm nay», «14/12/2026»)
 *    lớp chứa `chat-date` / `time-divider`; giờ của tin (lớp chứa `send-time`). Các chỗ này CHƯA đối chiếu với Zalo Web thật: không thấy thì
 *    bỏ trống (không đoán) — tên người viết, giờ của tin là null;
 *  • ảnh và tên của chính mình: `.nav__tabs__zalo [title]`.
 * Zalo đổi giao diện thì sửa ở đây, và sửa cả bản mô phỏng test/browser/fixtures/zalo-web.html.
 */
import {
  isGroupId,
  isPersonId,
  isSelfName,
  isSystemName,
  MAX_ATTACH,
  MAX_CONVS,
  MAX_HISTORY,
  reactionCode,
  readDayLabel,
  unreadCount,
  zaloUrl,
  type ZaloAttachment,
  type ZaloConv,
  type ZaloReaction,
} from './protocol';

export const SEL = {
  list: '#conversationListId',
  /** Zalo Web (12/2026): mỗi dòng nằm trong một lớp bọc mang mã cuộc trò chuyện ở `anim-data-id` (id kiểu `friend-item-…` không còn). */
  row: '[anim-data-id]',
  /** Bản Zalo Web cũ: chính phần tử dòng mang `id="friend-item-<mã>"`. */
  item: '[id^="friend-item-"]',
  conv: '.conv-item',
  name: '.conv-item-title__name',
  preview: '.conv-item-body__main',
  unread: '.z-noti-badge, .preview-time.--b',
  badge: '.z-noti-badge',
  /** nhãn giờ của dòng («5 phút», «Hôm qua», «14/12») */
  time: '.preview-time',
  /** ảnh đại diện: `img` trong khối có lớp chứa «avatar» (`.zavatar`, `.conv-item__avatar`, ảnh ghép của nhóm…) */
  avatar: '[class*="avatar"] img',
  input: '#richInput',
  search: '#contact-search-input',
  header: '.header-title',
  bubble: '[data-component="bubble-message"]',
  text: '[data-component="message-text-content"], [data-component="text-container"], [data-component="rtf-container"]',
  me: '.nav__tabs__zalo',
  /** nút Gửi của Zalo Web — CHỈ dùng cho câu «Trả lời tự động» khi phím Enter không làm tin đi (content.ts) */
  send: '[data-id="btn_SentMsg_Send"]',
  /** (0.7.30) tên người viết đứng trước khối tin trong nhóm */
  sender: '[data-component="sender-name"], [class*="sender-name"], [class*="senderName"], [class*="message-sender"]',
  /** (0.7.30) dòng chia ngày / giờ giữa các tin */
  divider: '[data-component="chat-date"], [class*="chat-date"], [class*="date-divider"], [class*="time-divider"], [class*="chat-time-line"]',
  /** (0.7.30) giờ của một tin («10:25») */
  msgTime: '[data-component="message-time"], [class*="send-time"], [class*="sendTime"], [class*="msg-time"]',
  /** (0.7.32) một tin trong khung tin: bong bóng chữ, ảnh (album: nhiều ảnh), sticker, ảnh trong chữ — theo `data-component` của Zalo Web (đọc từ mã công khai,
   *  CHƯA đối chiếu trang thật) */
  unit: '[data-component="bubble-message"], [data-component="photo"], [data-component="photo-sticker"], [data-component="sticker"], [data-component="rtf-image"]',
  /** (0.7.32) ảnh / sticker trong một tin */
  photo: '[data-component="photo"] img, [data-component="rtf-image"] img, [class*="group-photo"] img',
  sticker: '[data-component="sticker"], [data-component="photo-sticker"]',
  /** (0.7.32) phần trích dẫn tin khác trong một tin: ảnh / chữ trong đó không phải của tin này */
  quote: '[data-component*="quote"], [class*="quote"]',
  /** (0.7.32) vùng thả cảm xúc của một tin (đoán theo tên trong mã Zalo Web: render_reaction…) */
  reaction: '[data-component*="reaction"], [class*="reaction"], [class*="react-icon"], [class*="emoji-react"], [class*="msg-react"]',
  /** có giao diện sau đăng nhập (dùng để phân biệt «chưa đăng nhập» với «Zalo đổi giao diện») */
  app: '.nav__tabs__zalo, #chat-box-input-container-id, [data-id="div_TabMsg_ThrdChList"]',
} as const;

/** Dòng xem trước KHÔNG phải tin nhắn: đang soạn tin, tin đã thu hồi/xoá, đang đồng bộ. */
const NOT_A_MESSAGE = [
  /^\s*$/,
  /đang soạn tin/i,
  /\bis typing\b/i,
  /^\[(Tin nhắn đã xóa|Tin nhắn đã thu hồi|Tin nhắn đang đồng bộ|Tin nhắn chưa đồng bộ|Không có tin nhắn gần đây)\]$/i,
  /^Tin nhắn đã được thu hồi$/i,
  /^\[(Message deleted|Message recalled|Syncing messages|No recent messages)\]$/i,
];
/** Dòng xem trước chỉ thoáng qua (đang soạn tin): danh sách gửi ERP giữ dòng xem trước trước đó. */
const TRANSIENT = [/đang soạn tin/i, /\bis typing\b/i];
const OWN = /^\s*(Bạn|You)\s*:\s*/;

export interface Conv {
  peer: string;
  name: string;
  avatar: string | null;
  preview: string;
  /** dòng xem trước là tin của chính mình («Bạn: …») */
  mine: boolean;
  open: boolean;
  unread: boolean;
  /** (0.7.30) số chưa đọc trên huy hiệu (dấu chưa đọc không số: 1) */
  count: number;
  /** (0.7.30) nhãn giờ của dòng */
  time: string | null;
  /** (0.7.30) dòng xem trước chỉ là «Đang soạn tin» */
  typing: boolean;
  /** (0.7.30) nhóm; tài khoản chính thức / hệ thống; cuộc với chính mình */
  group: boolean;
  official: boolean;
  self: boolean;
  /** (0.7.30) nhóm: tên người viết trong dòng xem trước («Anh A: …»), và chữ của tin (bỏ tên người viết); người: chữ = dòng xem trước */
  sender: string | null;
  body: string;
  /** không đọc tin: mã lạ (hộp người lạ, lời mời kết bạn…), hoặc dòng xem trước không phải tin nhắn */
  skip: boolean;
  el: HTMLElement;
}

export const clean = (s: string | null | undefined): string =>
  (s ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();

export function peerOf(el: Element | null): string | null {
  if (!el) return null;
  // Zalo Web 12/2026: mã cuộc trò chuyện nằm ở `anim-data-id` của lớp bọc dòng (hoặc chính dòng).
  const anim = el.getAttribute('anim-data-id');
  if (anim && anim.trim()) return anim.trim();
  // Bản cũ: `id="friend-item-<mã>"`.
  const m = /^friend-item-(.+)$/.exec(el.id || '');
  return m ? m[1] : null;
}

/** Chỉ người (mã toàn số): bỏ nhóm (`g…`), hộp người lạ, lời mời kết bạn (-1000). */
export const isPerson = isPersonId;

const httpsUrl = (u: string | null | undefined): string | null => (u && /^https:\/\//.test(u) && u.length <= 500 ? u : null);
const httpsImg = (img: HTMLImageElement | null | undefined): string | null => httpsUrl(img?.src);

/**
 * Ảnh đại diện trong một khối (dòng hội thoại, hay ô tài khoản của mình): `img` trong khối «avatar»; dự phòng ảnh nền `background-image` của khối
 * «avatar»; rồi `img` đầu tiên không nằm trong tên hay dòng xem trước (ở đó là biểu tượng cảm xúc). `group`: khối ảnh có nhiều `img` là ảnh ghép
 * từ ảnh thành viên — nhóm không có ảnh riêng, trả null (không lấy ảnh một thành viên làm ảnh nhóm).
 */
export function avatarOf(root: Element | null | undefined, group = false): string | null {
  if (!root) return null;
  if (group) {
    const box = root.querySelector('[class*="avatar"]');
    const imgs = box ? Array.from(box.querySelectorAll<HTMLImageElement>('img')).filter((i) => !i.closest(`${SEL.preview}, ${SEL.name}`)) : [];
    if (imgs.length > 1) return null;
  }
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>(SEL.avatar))) {
    const u = httpsImg(img);
    if (u) return u;
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[class*="avatar"]'))) {
    const u = httpsUrl(/url\(\s*["']?(https:\/\/[^"')\s]+)["']?\s*\)/.exec(el.style?.backgroundImage || '')?.[1]);
    if (u) return u;
  }
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    if (img.closest(`${SEL.preview}, ${SEL.name}`)) continue;
    const u = httpsImg(img);
    if (u) return u;
  }
  return null;
}

export const isOpen = (el: Element | null, doc: Document, name?: string): boolean =>
  !!el && (el.classList.contains('selected') || el.classList.contains('active') || (!!name && clean(doc.querySelector(SEL.header)?.textContent) === name));

/** Phần tử bấm được của một dòng hội thoại: thẻ `.conv-item` bên trong lớp bọc (hoặc chính dòng nếu là bản cũ). */
export function convOf(row: Element): HTMLElement {
  if (row.classList.contains('conv-item')) return row as HTMLElement;
  return row.querySelector<HTMLElement>(SEL.conv) ?? (row as HTMLElement);
}

/** Dấu xác thực của tài khoản chính thức cạnh tên trong dòng hội thoại (lớp, title hay ảnh mang «verif» / «official» / «oa»). */
function verified(el: Element): boolean {
  for (const x of Array.from(el.querySelectorAll('i, span, img, svg, div'))) {
    if (x.closest(SEL.preview)) continue;
    const tokens = (x.getAttribute('class') ?? '').toLowerCase().split(/\s+/);
    if (tokens.some((c) => /verif|official/.test(c) || c === 'oa' || /^oa-|-oa$|^is-oa/.test(c))) return true;
    const label = `${x.getAttribute('title') ?? ''} ${x.getAttribute('aria-label') ?? ''} ${x.getAttribute('src') ?? ''}`.toLowerCase();
    if (/tài khoản chính thức|official account|verified|oa[-_]?verif/.test(label)) return true;
  }
  return false;
}

/** `me`: mã tài khoản Zalo của chính mình (cuộc mang mã đó là cuộc với chính mình). */
export function readConvs(doc: Document, me: string | null = null): Conv[] {
  const list = doc.querySelector(SEL.list);
  if (!list) return [];
  // Mỗi dòng một lần: lớp bọc có `anim-data-id`, và (bản cũ) dòng có `id="friend-item-…"` không nằm trong lớp bọc nào.
  const rows: Element[] = Array.from(list.querySelectorAll(SEL.row));
  for (const old of Array.from(list.querySelectorAll(SEL.item))) {
    if (!old.closest(SEL.row)) rows.push(old);
  }
  const out: Conv[] = [];
  for (const row of rows) {
    const peer = peerOf(row) ?? peerOf(row.querySelector(SEL.item));
    if (!peer) continue;
    const el = convOf(row);
    const name = clean(el.querySelector(SEL.name)?.textContent).replace(/^⌛\s*/, '');
    const raw = clean(el.querySelector(SEL.preview)?.textContent);
    const own = OWN.exec(raw);
    const preview = own ? raw.slice(own[0].length).trim() : raw;
    const badge = el.querySelector(SEL.badge);
    const marked = !!el.querySelector(SEL.unread);
    const group = isGroupId(peer);
    // nhóm: «Tên người viết: chữ» (tin của mình đã bỏ «Bạn:» ở trên); không có dấu hai chấm (tin hệ thống của nhóm) thì không có người viết
    const by = group && !own ? /^([^:\n]{1,60}?):\s+([\s\S]+)$/.exec(preview) : null;
    out.push({
      peer,
      name,
      el,
      avatar: avatarOf(row, group),
      preview,
      mine: !!own,
      open: el.classList.contains('selected') || el.classList.contains('active'),
      unread: marked,
      count: unreadCount(badge ? clean(badge.textContent) : null, marked),
      time: clean(el.querySelector(SEL.time)?.textContent).slice(0, 40) || null,
      typing: TRANSIENT.some((r) => r.test(preview)),
      group,
      official: !group && (isSystemName(name) || verified(el)),
      self: !group && ((!!me && peer === me) || isSelfName(name)),
      sender: by ? by[1].trim() : null,
      body: by ? by[2].trim() : preview,
      skip: !(isPerson(peer) || group) || NOT_A_MESSAGE.some((r) => r.test(preview)),
    });
  }
  return out;
}

/** (0.7.30) Danh sách gửi ERP (đồng bộ từ Zalo sang): người và nhóm, theo thứ tự Zalo Web đang hiện, tối đa MAX_CONVS dòng. */
export function listConvs(doc: Document, me: string | null = null, max = MAX_CONVS): (ZaloConv & { typing: boolean })[] {
  const out: (ZaloConv & { typing: boolean })[] = [];
  for (const c of readConvs(doc, me)) {
    if (out.length >= max) break;
    if (!c.group && !isPerson(c.peer)) continue;
    out.push({
      peer_id: c.peer,
      name: c.name.slice(0, 190),
      avatar: c.avatar,
      preview: c.preview.slice(0, 300),
      mine: c.mine,
      unread: c.count,
      time: c.time,
      group: c.group,
      official: c.official,
      self: c.self,
      order: out.length,
      typing: c.typing,
    });
  }
  return out;
}

/** Ô tìm của Zalo Web đang có chữ: danh sách đang là kết quả tìm, không phải danh sách cuộc trò chuyện. */
export const searching = (doc: Document): boolean => !!doc.querySelector<HTMLInputElement>(SEL.search)?.value?.trim();

/**
 * Danh sách đã cuộn xuống bao nhiêu (px): khi cuộn, Zalo Web có thể bỏ các dòng phía trên ra khỏi trang, thứ tự đọc được sẽ sai. Chỉ tính khung
 * CUỘN ĐƯỢC THẬT (nội dung cao hơn khung, `overflow` auto / scroll) quanh danh sách: chính nó, vài lớp bọc ngoài, vài lớp đầu bên trong. Trang
 * (html, body) cuộn thì không bỏ dòng nào: không tính. (0.7.30 tính cả khung không cuộn được, và ngưỡng 40 px — nghi là lý do danh sách chưa về ERP.)
 */
export function listScroll(doc: Document): number {
  const list = doc.querySelector(SEL.list);
  if (!list) return 0;
  const near: Element[] = [];
  for (let el: Element | null = list, i = 0; el && el !== doc.body && el !== doc.documentElement && i < 6; el = el.parentElement, i++) near.push(el);
  for (const a of Array.from(list.children).slice(0, 3)) near.push(a, ...Array.from(a.children).slice(0, 3));
  let top = 0;
  for (const el of near) {
    const h = el as HTMLElement;
    if (h.scrollTop <= 0 || h.scrollHeight <= h.clientHeight + 2) continue;
    const oy = doc.defaultView?.getComputedStyle(h).overflowY ?? '';
    if (oy === 'visible' || oy === 'hidden' || oy === 'clip') continue;
    top = Math.max(top, h.scrollTop);
  }
  return top;
}
/** Danh sách ở trên cùng (sai số vài px). */
export const listAtTop = (doc: Document): boolean => listScroll(doc) <= 8;

/** Mã tin của Zalo (chữ số trong id của bong bóng, vd `bb_msg_id_1734…`). */
export const msgIdOf = (b: Element, t?: Element | null): string | null => /(\d{6,})/.exec(b.id || t?.closest('[id]')?.id || '')?.[1] ?? null;

export interface Bubble {
  id: string | null;
  text: string;
  mine: boolean;
  /** tên người viết (nhóm), đọc từ tên đứng trước khối tin; không thấy thì null */
  sender: string | null;
  /** giờ của tin (ISO 8601) từ dòng chia ngày + giờ của tin; không đủ thì không có */
  at?: string;
  /** (0.7.32) ảnh / sticker (https trên máy chủ Zalo) */
  attachments: ZaloAttachment[];
  /** (0.7.32) lượt thả cảm xúc; null = không đọc được vùng thả cảm xúc */
  reactions: ZaloReaction[] | null;
  /** (0.7.32) phần tử của tin (để lấy mẫu cấu trúc khi không đọc ra gì) */
  el: HTMLElement;
}

/** Dòng xem trước Zalo hiện cho tin không có chữ: «[Hình ảnh]», «[Sticker]»… */
export const PLACEHOLDER = /^\[(?:Hình ảnh|Ảnh|Sticker|Video|File|Tệp|Tệp tin|GIF|Photo|Image)\]$/i;

/** Tin này là của chính mình (lớp `me` ở tin, hay ở dòng tin bọc nó). */
const mineOf = (el: Element): boolean => el.classList.contains('me') || !!el.closest('.chat-item')?.classList.contains('me');

/** Mã tin của Zalo cho một tin bất kỳ (bong bóng `bb_msg_id_<số>`, hay `data-qid`). */
export function unitId(el: Element, t?: Element | null): string | null {
  const own = msgIdOf(el, t);
  if (own) return own;
  const q = el.closest('[data-qid]')?.getAttribute('data-qid') ?? el.querySelector('[data-qid]')?.getAttribute('data-qid') ?? '';
  const m = /(\d{6,})/.exec(q) ?? /(\d{6,})/.exec(el.closest('[id^="bb_msg_id_"]')?.id ?? '');
  return m ? m[1] : null;
}

/** Đường dẫn ảnh nền `background-image: url(...)` (sticker hay vẽ bằng ảnh nền). */
const bgUrl = (el: Element): string | null => /url\(\s*["']?([^"')\s]+)["']?\s*\)/.exec((el as HTMLElement).style?.backgroundImage || '')?.[1] ?? null;

/** (0.7.32) Ảnh, sticker của một tin: chỉ https trên máy chủ Zalo (blob: — ảnh vừa gửi chưa lên máy chủ — thì bỏ, lần sau đọc lại); không lấy ảnh
 *  của phần trích dẫn hay biểu tượng cảm xúc trong chữ. Album: tối đa MAX_ATTACH ảnh. */
export function attachmentsOf(unit: Element): ZaloAttachment[] {
  const out: ZaloAttachment[] = [];
  const seen = new Set<string>();
  const add = (kind: ZaloAttachment['kind'], url: string | null, img?: HTMLImageElement | null): void => {
    const u = zaloUrl(url);
    if (!u || seen.has(u) || out.length >= MAX_ATTACH) return;
    seen.add(u);
    const a: ZaloAttachment = { kind, url: u };
    const w = img ? img.naturalWidth || +(img.getAttribute('width') ?? 0) : 0;
    const h = img ? img.naturalHeight || +(img.getAttribute('height') ?? 0) : 0;
    if (w > 0 && h > 0) [a.w, a.h] = [Math.round(w), Math.round(h)];
    out.push(a);
  };
  const usable = (x: Element): boolean => !x.closest(`${SEL.text}, ${SEL.quote}`);
  const scope = [unit, ...Array.from(unit.querySelectorAll('*'))];
  for (const x of scope) {
    if (!usable(x) || !(x instanceof HTMLImageElement)) continue;
    if (x.closest(SEL.sticker)) add('sticker', x.currentSrc || x.src, x);
    else if (x.matches(SEL.photo) || (unit.matches('[data-component="photo"], [data-component="rtf-image"]') && unit.contains(x))) add('image', x.currentSrc || x.src, x);
  }
  for (const x of scope) {
    if (!usable(x) || !x.matches(SEL.sticker) || x.querySelector('img')) continue;
    add('sticker', bgUrl(x) ?? (x.querySelector('[style*="background"]') ? bgUrl(x.querySelector('[style*="background"]') as Element) : null));
  }
  return out;
}

/** (0.7.32) Lượt thả cảm xúc của một tin, đọc trong vùng thả cảm xúc ở tin (hay ở dòng tin bọc riêng nó). null: không thấy vùng đó. Số đếm theo
 *  từng loại nếu có số đứng ngay cạnh; vùng chỉ có một số tổng mà nhiều loại thì mỗi loại 1 (chưa đối chiếu trang thật). */
export function reactionsOf(unit: Element): ZaloReaction[] | null {
  const row = unit.closest('.chat-item');
  const own = row && row.querySelectorAll(SEL.unit).length === 1 ? row : unit;
  const roots = Array.from(own.querySelectorAll(SEL.reaction)).filter((r) => !r.closest(SEL.text) && !r.parentElement?.closest(SEL.reaction));
  if (!roots.length) return null;
  const out = new Map<string, ZaloReaction>();
  let total = 0;
  for (const root of roots) {
    const n = /(\d{1,4})/.exec(Array.from(root.childNodes).map((c) => (c.nodeType === 3 ? c.textContent : (c as Element).matches?.('span, div, b') && !(c as Element).querySelector('*') ? c.textContent : '')).join(' '));
    if (n) total = Math.max(total, +n[1]);
    for (const x of [root, ...Array.from(root.querySelectorAll('*'))]) {
      const code =
        reactionCode(x.getAttribute('data-emoji')) ??
        reactionCode(x.getAttribute('data-code')) ??
        reactionCode(x.getAttribute('data-reaction')) ??
        reactionCode(x.getAttribute('alt')) ??
        reactionCode(x.getAttribute('title')) ??
        reactionCode(x.getAttribute('aria-label')) ??
        (x.children.length ? null : reactionCode(x.textContent));
      if (!code) continue;
      const cls = `${x.getAttribute('class') ?? ''} ${root.getAttribute('class') ?? ''}`.toLowerCase();
      const near = /^\s*(\d{1,4})\s*$/.exec(x.nextElementSibling?.textContent ?? '');
      const prev = out.get(code);
      out.set(code, { emoji: code, count: Math.max(prev?.count ?? 0, near ? +near[1] : 0), mine: (prev?.mine ?? false) || /(^|[\s_-])(active|selected|mine|my-react|reacted)([\s_-]|$)/.test(cls) });
    }
  }
  const list = Array.from(out.values());
  for (const r of list) if (!r.count) r.count = list.length === 1 && total ? total : 1;
  return list;
}

/** (0.7.32) Mẫu CẤU TRÚC của một phần tử: thẻ, tên lớp (bỏ tên có số dài), data-component; tối đa 4 tầng, 40 nút. Không chữ, không đường dẫn, không id. */
export function skeleton(el: Element, depth = 4, budget = { n: 40 }): string {
  if (budget.n-- <= 0) return '…';
  const cls = Array.from(el.classList)
    .filter((c) => c.length <= 40 && /^[\w-]+$/.test(c) && !/\d{5,}/.test(c))
    .slice(0, 4)
    .map((c) => `.${c}`)
    .join('');
  const dc = el.getAttribute('data-component');
  const head = `${el.tagName.toLowerCase()}${cls}${dc && /^[\w-]{1,40}$/.test(dc) ? `[dc=${dc}]` : ''}`;
  const kids = depth > 0 ? Array.from(el.children).slice(0, 6) : [];
  return kids.length ? `${head}{${kids.map((k) => skeleton(k, depth - 1, budget)).join(',')}}` : head;
}

const HHMM = /^\s*(\d{1,2}):(\d{2})\s*$/;

/**
 * Các tin đang hiện trong cuộc đang mở (cũ trước, mới sau), tối đa `max`: (0.7.30) chữ; (0.7.32) cả tin chỉ có ảnh / sticker, kèm lượt thả cảm xúc.
 * Tin không đọc ra chữ hay ảnh thì bỏ (`unread` nhận các tin đó, để lấy mẫu cấu trúc). Đi theo thứ tự trong trang: tên người viết gặp gần nhất là
 * người viết của các tin sau nó (tin của mình thì không); dòng chia ngày cho ngày (và giờ), giờ trong tin (nếu có) cho giờ. Tên hay giờ nằm TRONG
 * một tin (tin trích dẫn) không tính.
 */
export function bubbles(doc: Document, max = MAX_HISTORY, now: Date = new Date(), unread?: HTMLElement[]): Bubble[] {
  const out: Bubble[] = [];
  let sender: string | null = null;
  let day: Date | null = null;
  let clock: { h: number; m: number } | null = null;
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>(`${SEL.unit}, ${SEL.sender}, ${SEL.divider}`))) {
    if (!el.matches(SEL.unit)) {
      if (el.closest(SEL.unit)) continue;
      if (el.matches(SEL.sender)) {
        sender = clean(el.textContent).slice(0, 190) || sender;
      } else {
        const d = readDayLabel(clean(el.textContent), now);
        if (d) [day, clock] = [d.day, d.clock ?? clock];
      }
      continue;
    }
    if (el.parentElement?.closest(SEL.unit)) continue; // phần của một tin đã tính (ảnh trong bong bóng)
    const mine = mineOf(el);
    const own = Array.from(el.querySelectorAll(SEL.msgTime))
      .map((x) => HHMM.exec(clean(x.textContent)))
      .find(Boolean);
    if (own && +own[1] < 24 && +own[2] < 60) clock = { h: +own[1], m: +own[2] };
    const t = Array.from(el.querySelectorAll<HTMLElement>(SEL.text)).find((x) => !x.closest(SEL.quote)) ?? null;
    const text = clean(t?.innerText || t?.textContent);
    const attachments = attachmentsOf(el);
    if (!text && !attachments.length) {
      unread?.push(el);
      continue;
    }
    const b: Bubble = { id: unitId(el, t), text, mine, sender: mine ? null : sender, attachments, reactions: reactionsOf(el), el };
    if (day && clock) {
      const when = new Date(day.getFullYear(), day.getMonth(), day.getDate(), clock.h, clock.m);
      if (when.getTime() <= now.getTime() + 60_000) b.at = when.toISOString();
    }
    out.push(b);
  }
  return out.slice(-max);
}

/** (0.7.30) Tin cuối của cuộc đang mở (mọi loại tin) là của chính mình? null: chưa thấy tin nào. */
export function lastIsMine(doc: Document): boolean | null {
  const all = Array.from(doc.querySelectorAll<HTMLElement>(SEL.unit)).filter((x) => !x.parentElement?.closest(SEL.unit));
  const last = all[all.length - 1];
  return last ? mineOf(last) : null;
}

/** (0.7.32) Tin cuối của mình / của người kia trong cuộc đang mở, đọc ra chữ hay ảnh. Tin cuối của phía đó chưa đọc được (ảnh còn «blob:») thì null —
 *  KHÔNG lấy tin cũ hơn (sẽ gắn nhầm mã tin cũ cho tin mới). */
export function lastBubble(doc: Document, mine: boolean): Bubble | null {
  const units = Array.from(doc.querySelectorAll<HTMLElement>(SEL.unit)).filter((x) => !x.parentElement?.closest(SEL.unit));
  for (let i = units.length - 1; i >= 0; i--) {
    if (mineOf(units[i]) !== mine) continue;
    return bubbles(doc, 500).find((b) => b.el === units[i]) ?? null;
  }
  return null;
}

/** Tin chữ cuối cùng trong cuộc đang mở (của mình hay của người kia): chữ đầy đủ (dòng xem trước có thể bị cắt) và mã tin của Zalo. */
export function lastText(doc: Document, mine: boolean): { id: string | null; text: string } | null {
  const all = Array.from(doc.querySelectorAll<HTMLElement>(SEL.bubble));
  for (let i = all.length - 1; i >= 0; i--) {
    const b = all[i];
    if (b.classList.contains('me') !== mine) continue;
    const t = b.querySelector<HTMLElement>(SEL.text);
    const text = clean(t?.innerText || t?.textContent);
    if (!text) return null; // ảnh, sticker, tệp: dùng dòng xem trước
    return { id: msgIdOf(b, t), text };
  }
  return null;
}

export function myself(doc: Document): { name: string | null; avatar: string | null } {
  const box = doc.querySelector(SEL.me);
  const titled = box?.querySelector<HTMLElement>('[title]');
  return { name: clean(titled?.getAttribute('title')) || null, avatar: avatarOf(box) };
}

export const inputBox = (doc: Document): HTMLElement | null => doc.querySelector<HTMLElement>(SEL.input);
export const boxText = (el: HTMLElement): string => clean(el.innerText || el.textContent);

/** (0.7.30) Nút Gửi của Zalo Web (dự phòng cho câu «Trả lời tự động» khi Enter không làm tin đi). */
export const sendButton = (doc: Document): HTMLElement | null => doc.querySelector<HTMLElement>(SEL.send);

/**
 * Mã tài khoản Zalo của chính người dùng, đọc từ tên khoá lưu trữ của Zalo Web trên máy (Zalo đặt mã tài khoản vào tên cơ sở dữ liệu
 * IndexedDB và một số khoá localStorage). Mã Zalo dài 15–21 chữ số; lấy mã xuất hiện nhiều nhất. Không có thì null (dùng tên làm dự phòng).
 */
export async function myUid(win: Window): Promise<string | null> {
  const counts = new Map<string, number>();
  const add = (s: string, weight: number) => {
    for (const m of s.matchAll(/(?<!\d)(\d{15,21})(?!\d)/g)) counts.set(m[1], (counts.get(m[1]) ?? 0) + weight);
  };
  try {
    for (let i = 0; i < win.localStorage.length; i++) add(win.localStorage.key(i) ?? '', 1);
  } catch {
    /* lưu trữ bị chặn: bỏ qua */
  }
  try {
    const dbs = await win.indexedDB.databases();
    for (const d of dbs) add(d.name ?? '', 3);
  } catch {
    /* trình duyệt không cho liệt kê: bỏ qua */
  }
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of counts) if (v > n) [best, n] = [k, v];
  return best;
}
