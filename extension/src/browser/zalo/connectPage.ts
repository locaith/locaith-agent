/**
 * Trang xin phép «Zalo cá nhân qua Zalo Web» (zalo-connect.html), mở khi trang ERP nhờ tiện ích nối mà người dùng chưa đồng ý.
 * Nói rõ TRƯỚC khi có gì rời máy: đọc gì trên Zalo Web, gửi về đâu, ai thấy, tiện ích không làm gì; rồi xin quyền chat.zalo.me ngay trong cú bấm.
 * Tham số: `company` (tên công ty trong ERP, chỉ để hiển thị).
 */

export {}; // trang riêng: khai báo module để tên không đụng biến toàn cục của DOM

const q = new URLSearchParams(location.search);
const company = (q.get('company') ?? '').slice(0, 120);
const vi = !/^en/i.test(navigator.language);
const T = vi
  ? {
      title: company ? `Đưa Zalo cá nhân của bạn vào ERP của ${company}?` : 'Đưa Zalo cá nhân của bạn vào ERP?',
      read: 'Tiện ích Locaith AI sẽ đọc Zalo Web (chat.zalo.me) mà bạn tự đăng nhập trên Chrome này: tên, ảnh đại diện và tin nhắn mới của những người nhắn cho bạn, và tin bạn gửi họ. Không đọc nhóm.',
      where: 'Những tin đó được gửi về hộp thư Zalo của bạn trong ERP (vanhanh.locaith.com). Chỉ bạn thấy hộp thư này.',
      send: 'Khi bạn duyệt một câu trả lời trong ERP, tiện ích điền nó vào ô nhắn của Zalo Web. Bạn đọc lại và tự bấm Enter mới gửi. Tiện ích không tự gửi, không gửi hàng loạt, không kết bạn, không đăng nhập hộ.',
      risk: 'Zalo có thể hạn chế tài khoản dùng phần mềm bên ngoài. Tiện ích chỉ đọc trang bạn đang mở và điền chữ; tin nào gửi đi cũng do chính bạn bấm.',
      keep: 'Mã nối với ERP nằm trong bộ nhớ của tiện ích trên máy này, không mã hoá. Gỡ bất cứ lúc nào ở ERP › Tin nhắn Zalo, hoặc bỏ quyền chat.zalo.me của tiện ích trong Chrome.',
      allow: 'Đồng ý, cho phép đọc Zalo Web',
      deny: 'Không đồng ý',
      noGrant: 'Chrome chưa cấp quyền đọc chat.zalo.me (bạn đã bấm từ chối?). Bấm lại nút trên để thử.',
      done: 'Xong. Mở Zalo Web và đăng nhập bằng mã QR như mọi khi; tin nhắn mới sẽ về ERP.',
      open: 'Mở Zalo Web',
    }
  : {
      title: company ? `Bring your personal Zalo into ${company}’s ERP?` : 'Bring your personal Zalo into the ERP?',
      read: 'The Locaith AI extension will read the Zalo Web page (chat.zalo.me) you sign into yourself in this Chrome: names, profile pictures and new messages from people who write to you, and what you send them. Groups are not read.',
      where: 'Those messages go to your Zalo inbox in the ERP (vanhanh.locaith.com). Only you see that inbox.',
      send: 'When you approve a reply in the ERP, the extension puts it in Zalo Web’s message box. You read it and press Enter yourself. The extension never sends on its own, never sends in bulk, never adds friends and never signs in for you.',
      risk: 'Zalo may limit accounts that use outside software. The extension only reads the page you have open and types text; every message that goes out is sent by you.',
      keep: 'The key linking to the ERP is kept in the extension’s storage on this computer, not encrypted. Remove it any time in ERP › Zalo messages, or remove the extension’s access to chat.zalo.me in Chrome.',
      allow: 'Agree, allow reading Zalo Web',
      deny: 'Don’t agree',
      noGrant: 'Chrome did not grant access to chat.zalo.me (did you decline?). Click the button again to retry.',
      done: 'Done. Open Zalo Web and sign in with the QR code as usual; new messages will reach the ERP.',
      open: 'Open Zalo Web',
    };
document.documentElement.lang = vi ? 'vi' : 'en';
const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
for (const k of ['title', 'read', 'where', 'send', 'risk', 'keep', 'allow', 'deny', 'open'] as const) byId(k).textContent = T[k];

byId('allow').addEventListener('click', async () => {
  byId('note').textContent = '';
  let granted = false;
  try {
    // trong cú bấm, không có await nào trước: Chrome chỉ hiện hộp xin quyền khi có thao tác của người dùng
    granted = await chrome.permissions.request({ origins: ['https://chat.zalo.me/*'] });
  } catch {
    granted = false;
  }
  if (!granted) {
    byId('note').textContent = T.noGrant;
    return;
  }
  await chrome.runtime.sendMessage({ type: 'lc-zalo-granted' }).catch(() => undefined);
  byId('ask').hidden = true;
  byId('done').hidden = false;
  byId('doneText').textContent = T.done;
});
byId('deny').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'lc-zalo-declined' }).catch(() => undefined);
  window.close();
});
byId('open').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'lc-zalo-open' }).catch(() => undefined);
  window.close();
});
