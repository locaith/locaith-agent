/**
 * Đọc giao diện Zalo Web (chat.zalo.me) — CHỈ ở tệp này. Tên lớp / id lấy từ mã của chính Zalo Web (bản 12/2026):
 *  • danh sách cuộc trò chuyện `#conversationListId`; mỗi cuộc là một lớp bọc mang mã cuộc trò chuyện ở `anim-data-id`
 *    (bản cũ mang `id="friend-item-<mã>"`), bên trong là lớp `conv-item` (đang mở thì thêm `selected`/`active`);
 *    tên `.conv-item-title__name`, dòng xem trước `.conv-item-body__main` (tin của mình bắt đầu bằng «Bạn:»), chưa đọc `.z-noti-badge` / `.preview-time.--b`;
 *    nhóm có mã bắt đầu bằng chữ (`g…`), người là mã toàn số;
 *  • ô nhắn `#richInput` (contenteditable), ô tìm `#contact-search-input`;
 *  • bong bóng tin `[data-component="bubble-message"]` (tin của mình có lớp `me`), chữ trong `[data-component="message-text-content"]`;
 *  • ảnh và tên của chính mình: `.nav__tabs__zalo [title]`.
 * Zalo đổi giao diện thì sửa ở đây, và sửa cả bản mô phỏng test/browser/fixtures/zalo-web.html.
 */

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
  input: '#richInput',
  search: '#contact-search-input',
  header: '.header-title',
  bubble: '[data-component="bubble-message"]',
  text: '[data-component="message-text-content"], [data-component="text-container"], [data-component="rtf-container"]',
  me: '.nav__tabs__zalo',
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
  /** không đọc: nhóm, cuộc hệ thống, hoặc dòng xem trước không phải tin nhắn */
  skip: boolean;
  el: HTMLElement;
}

export const clean = (s: string | null | undefined): string =>
  (s ?? '')
    .replace(/ /g, ' ')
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
export const isPerson = (peer: string): boolean => /^\d{4,24}$/.test(peer);

const httpsImg = (img: HTMLImageElement | null | undefined): string | null => (img?.src && /^https:\/\//.test(img.src) ? img.src : null);

export const isOpen = (el: Element | null, doc: Document, name?: string): boolean =>
  !!el && (el.classList.contains('selected') || el.classList.contains('active') || (!!name && clean(doc.querySelector(SEL.header)?.textContent) === name));

/** Phần tử bấm được của một dòng hội thoại: thẻ `.conv-item` bên trong lớp bọc (hoặc chính dòng nếu là bản cũ). */
export function convOf(row: Element): HTMLElement {
  if (row.classList.contains('conv-item')) return row as HTMLElement;
  return row.querySelector<HTMLElement>(SEL.conv) ?? (row as HTMLElement);
}

export function readConvs(doc: Document): Conv[] {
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
    out.push({
      peer,
      name,
      el,
      avatar: httpsImg(el.querySelector('img')),
      preview,
      mine: !!own,
      open: el.classList.contains('selected') || el.classList.contains('active'),
      unread: !!el.querySelector(SEL.unread),
      skip: !isPerson(peer) || NOT_A_MESSAGE.some((r) => r.test(preview)),
    });
  }
  return out;
}

/** Tin chữ cuối cùng trong cuộc đang mở (của mình hay của người kia): chữ đầy đủ (dòng xem trước có thể bị cắt) và mã tin của Zalo. */
export function lastText(doc: Document, mine: boolean): { id: string | null; text: string } | null {
  const bubbles = Array.from(doc.querySelectorAll<HTMLElement>(SEL.bubble));
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    if (b.classList.contains('me') !== mine) continue;
    const t = b.querySelector<HTMLElement>(SEL.text);
    const text = clean(t?.innerText || t?.textContent);
    if (!text) return null; // ảnh, sticker, tệp: dùng dòng xem trước
    const id = /(\d{6,})/.exec(b.id || t?.closest('[id]')?.id || '')?.[1] ?? null;
    return { id, text };
  }
  return null;
}

export function myself(doc: Document): { name: string | null; avatar: string | null } {
  const box = doc.querySelector(SEL.me);
  const titled = box?.querySelector<HTMLElement>('[title]');
  return { name: clean(titled?.getAttribute('title')) || null, avatar: httpsImg(box?.querySelector('img')) };
}

export const inputBox = (doc: Document): HTMLElement | null => doc.querySelector<HTMLElement>(SEL.input);
export const boxText = (el: HTMLElement): string => clean(el.innerText || el.textContent);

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
