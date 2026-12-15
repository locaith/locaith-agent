/**
 * Trang xin phép «Zalo cá nhân qua Zalo Web» (zalo-connect.html), mở khi trang ERP nhờ tiện ích nối mà người dùng chưa đồng ý.
 * Nói rõ TRƯỚC khi có gì rời máy: đọc gì trên Zalo Web, gửi về đâu, ai thấy, khi nào tiện ích tự gửi («Trả lời tự động», chỉ khi người dùng bật trong ERP)
 * và tiện ích không làm gì; rồi xin quyền chat.zalo.me ngay trong cú bấm. (0.7.30) Câu chữ đổi thì nâng ZALO_CONSENT_V để người đã đồng ý bản cũ được hỏi lại.
 * Tham số: `company` (tên công ty trong ERP, chỉ để hiển thị).
 */

export {}; // trang riêng: khai báo module để tên không đụng biến toàn cục của DOM

const q = new URLSearchParams(location.search);
const company = (q.get('company') ?? '').slice(0, 120);
const vi = !/^en/i.test(navigator.language);
const T = vi
  ? {
      title: company ? `Đưa Zalo cá nhân của bạn vào ERP của ${company}?` : 'Đưa Zalo cá nhân của bạn vào ERP?',
      read: 'Tiện ích Locaith AI sẽ đọc Zalo Web (chat.zalo.me) mà bạn tự đăng nhập trên Chrome này: danh sách cuộc trò chuyện của bạn, kể cả nhóm (tên, ảnh đại diện, dòng xem trước, nhãn giờ, số tin chưa đọc); tin nhắn mới trong các cuộc trò chuyện, kể cả nhóm (chữ, ảnh, sticker, lượt thả cảm xúc, kèm tên người viết), và tin bạn gửi; và các tin đang hiện khi bạn mở một cuộc trò chuyện. Ảnh và sticker được gửi dưới dạng đường dẫn tới ảnh trên máy chủ Zalo. Tiện ích không tự mở cuộc nào chỉ để đọc.',
      where: 'Những thứ đó được gửi về hộp thư Zalo của bạn trong ERP (vanhanh.locaith.com). Chỉ bạn thấy hộp thư này.',
      send: 'Khi bạn bấm «Gửi» trong ERP, tiện ích gửi đúng tin đó tới đúng người hay nhóm bạn chọn, qua tab Zalo Web đang mở (không chuyển tab). Bấm «Điền lại» thì tiện ích chỉ điền vào ô nhắn, bạn đọc lại và tự bấm Enter. Chỉ khi bạn bật «Trả lời tự động» trong ERP (mặc định tắt), tiện ích mới tự gửi câu ERP soạn cho người vừa nhắn riêng cho bạn: không bao giờ vào nhóm hay tài khoản chính thức, không nhắn người chưa nhắn cho bạn, chờ 30 giây để bạn xem hoặc huỷ trong ERP, cách nhau ít nhất 30 giây, tối đa 20 tin một giờ, và chỉ lúc bạn không dùng Zalo Web. Tiện ích không gửi hàng loạt, không kết bạn, không đăng nhập hộ.',
      risk: 'Zalo có thể hạn chế tài khoản dùng phần mềm bên ngoài, nhất là khi tự gửi. Để «Trả lời tự động» tắt thì mọi tin gửi đi đều do chính bạn bấm.',
      keep: 'Mã nối với ERP nằm trong bộ nhớ của tiện ích trên máy này, không mã hoá. Gỡ bất cứ lúc nào ở ERP › Tin nhắn Zalo, hoặc bỏ quyền chat.zalo.me của tiện ích trong Chrome.',
      allow: 'Đồng ý, cho phép đọc Zalo Web',
      deny: 'Không đồng ý',
      noGrant: 'Chrome chưa cấp quyền đọc chat.zalo.me (bạn đã bấm từ chối?). Bấm lại nút trên để thử.',
      done: 'Xong. Mở Zalo Web và đăng nhập bằng mã QR như mọi khi; tin nhắn mới sẽ về ERP.',
      open: 'Mở Zalo Web',
    }
  : {
      title: company ? `Bring your personal Zalo into ${company}’s ERP?` : 'Bring your personal Zalo into the ERP?',
      read: 'The Locaith AI extension will read the Zalo Web page (chat.zalo.me) you sign into yourself in this Chrome: your list of conversations, groups included (names, profile pictures, preview lines, time labels, unread counts); new messages in your conversations, groups included (text, pictures, stickers and reactions, with the name of who wrote each), and what you send; and the messages on screen when you open a conversation. Pictures and stickers are sent as links to the image on Zalo’s servers. The extension never opens a conversation just to read it.',
      where: 'All of that goes to your Zalo inbox in the ERP (vanhanh.locaith.com). Only you see that inbox.',
      send: 'When you click “Send” in the ERP, the extension sends exactly that message to the person or group you chose, through the Zalo Web tab you have open (without switching tabs). With “Fill again” it only types it into the message box; you read it and press Enter yourself. Only if you turn on “Auto-reply” in the ERP (off by default) does the extension send the ERP’s reply by itself, to someone who just wrote to you one-to-one: never into a group or to an official account, never to someone who has not written to you, after a 30-second wait in which you can review or cancel it in the ERP, at least 30 seconds apart, at most 20 an hour, and only while you are not using Zalo Web. The extension never sends in bulk, never adds friends and never signs in for you.',
      risk: 'Zalo may limit accounts that use outside software, especially for sending by itself. With “Auto-reply” off, every message that goes out is sent by you.',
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
