/**
 * (0.7.34) Trang xem trước văn bản Compose Word: MỘT tệp HTML tự đủ (artifact loại `html`) — bộ kit của locaith.ai (nd30.css + nd30-kit.js,
 * đóng gói sẵn trong kit.generated.ts) + văn bản; `LocaithCompose.renderPages` chia trang A4 đúng chỗ Word chia, số trang ở lề trên từ trang 2.
 * Khung xem trước artifact chặn mạng: mọi thứ nằm ngay trong trang, không tải gì từ internet.
 *
 * Văn bản KHÔNG bị sửa trước khi hiển thị (hợp đồng Compose Word: không đổi lớp `nd30-*`, không chèn CSS của sản phẩm vào trong văn bản).
 */
import { COMPOSE_KIT_CSS, COMPOSE_KIT_JS, COMPOSE_KIT_VERSION } from './kit.generated';

const BACKSLASH = String.fromCharCode(92);

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Văn bản thành chuỗi JS an toàn trong thẻ <script>: dấu `<` viết dạng thoát nên không có `</script>` hay `<!--` nào lọt ra. */
function scriptString(s: string): string {
  return JSON.stringify(s).split('<').join(BACKSLASH + 'u003c');
}

/** Mã kit nhúng trong <script>: chặn chuỗi `</script` (nếu có) đóng nhầm thẻ. */
function inlineScript(js: string): string {
  return js.replace(/<\/(script)/gi, '<' + BACKSLASH + '/$1');
}

/** Khung quanh các tờ A4: nền xám nhạt như trang xem trước của locaith.ai; không chạm vào bên trong văn bản. */
const FRAME_CSS = [
  'html,body{margin:0;padding:0;background:#e9ebef;}',
  '#lc-compose{padding:18px 12px 28px;display:flex;flex-direction:column;align-items:center;}',
  '#lc-compose-note{font:12px/1.4 system-ui,sans-serif;color:#6b7280;margin:0 0 10px;text-align:center;}',
].join('');

/** Trang xem trước đầy đủ. `title` là nhãn tab; `docHtml` là `<article class="nd30-doc" …>` nhận từ /api/compose/v1/stream. */
export function buildComposePreview(docHtml: string, title: string): string {
  return (
    '<!doctype html><html lang="vi"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta name="generator" content="Locaith Compose Word kit ${escapeHtml(COMPOSE_KIT_VERSION)}">` +
    `<title>${escapeHtml(title)}</title>` +
    `<style>${COMPOSE_KIT_CSS}</style><style>${FRAME_CSS}</style></head><body>` +
    '<div id="lc-compose"><p id="lc-compose-note">Xem trước theo trang A4 — Compose Word của Locaith</p><div id="lc-compose-doc"></div></div>' +
    `<script>${inlineScript(COMPOSE_KIT_JS)}</script>` +
    '<script>(function(){var html=' +
    scriptString(docHtml) +
    ';var el=document.getElementById("lc-compose-doc");' +
    'function raw(){el.innerHTML=html;}' +
    'try{var k=window.LocaithCompose;if(!k||!k.renderPages){raw();return;}' +
    'Promise.resolve(k.renderPages(el,html)).catch(raw);}catch(e){raw();}})();</script>' +
    '</body></html>'
  );
}

/** Chữ thuần của văn bản (bỏ thẻ), gọn khoảng trắng — để báo model đã soạn gì mà không đưa cả HTML vào ngữ cảnh. */
export function composePlainText(docHtml: string): string {
  return docHtml
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|td|th|section|article|header|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
}

const DOC_TYPE_VI: Record<string, string> = {
  cong_van: 'Công văn',
  quyet_dinh: 'Quyết định',
  to_trinh: 'Tờ trình',
  bao_cao: 'Báo cáo',
  thong_bao: 'Thông báo',
  ke_hoach: 'Kế hoạch',
  bien_ban: 'Biên bản',
  hop_dong: 'Hợp đồng',
  giay_moi: 'Giấy mời',
  giay_de_nghi: 'Giấy đề nghị',
  giay_uy_quyen: 'Giấy uỷ quyền',
  giay_gioi_thieu: 'Giấy giới thiệu',
  don: 'Đơn',
  quy_che: 'Quy chế',
  bai_viet: 'Bài viết',
};

/** Nhãn tiếng Việt của loại văn bản (`cong_van` → «Công văn»); loại lạ → chữ của chính nó, bỏ gạch dưới. */
export function docTypeLabel(docType?: string): string {
  if (!docType) return 'Văn bản';
  return DOC_TYPE_VI[docType] ?? docType.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** Tên ngắn cho thẻ artifact / tên tệp: trích yếu («V/v …», «Về việc …») hoặc tiêu đề đầu tiên, kèm loại văn bản. */
export function composeTitle(docHtml: string, docType?: string): string {
  const text = composePlainText(docHtml);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const subject = lines.find((l) => /^(V\/v|Về việc|Vv\.)\s/i.test(l));
  const label = docTypeLabel(docType);
  const pick = subject ?? lines.find((l) => l.length >= 8 && l.length <= 140 && !/^(CỘNG HOÀ|CỘNG HÒA|Độc lập|Số[:\s])/i.test(l));
  const t = pick ? `${label}: ${pick.replace(/\s+/g, ' ')}` : label;
  return t.length > 90 ? t.slice(0, 89).trimEnd() + '…' : t;
}

/** Dấu thanh / dấu mũ tách ra sau normalize('NFD') (U+0300–U+036F). Dựng bằng mã số: công cụ ghi tệp có thể đổi chuỗi thoát thành ký tự thật. */
const COMBINING_MARKS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');

/** Tên tệp an toàn (không dấu, gạch nối) từ tiêu đề: «Công văn: V/v thanh toán» → «cong-van-v-v-thanh-toan». */
export function composeFileStem(title: string): string {
  const stem = title
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return stem || 'van-ban';
}
