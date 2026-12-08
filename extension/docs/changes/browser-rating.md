# Bản Chrome / Edge: góp ý 👍/👎 dưới mỗi câu trả lời, như Claude (0.7.24)

- **Bỏ dải mời chấm sao.** Bản ≤ 0.7.23 hiện một dải «Bạn thấy Locaith thế nào?» với 5 ngôi sao sau 3 lần gửi tin, chấm một lần là thôi. Từ 0.7.24 không còn dải đó.
- **Nút 👍/👎 dưới mỗi câu trả lời, như Claude.** Hai nút nằm cạnh nút Chép ở chân câu trả lời. Câu trả lời cuối luôn hiện hai nút; các câu cũ hiện khi rê chuột. Nút đã chọn được tô đặc và luôn hiện.
  - **Chạm là gửi ngay** về Locaith (nhóm góp ý của đội), không mở trang nào, không bắt viết gì.
  - Chạm lại đúng nút đã chọn thì không gửi trùng. Đổi 👍 ↔ 👎 thì gửi lựa chọn mới.
  - Mất mạng: nút vẫn tô đặc ngay, góp ý được giữ và tự gửi bù ở lần mở khung chat sau (giữ tối đa 30 ngày, tối đa 6 mục).
- **Ô góp ý tuỳ chọn mở ngay dưới câu trả lời sau khi chạm:**
  - Sau 👎: chọn lý do (Sai thông tin, Không làm đúng yêu cầu, Chưa xong / còn thiếu, Lỗi tiện ích, Khác) và/hoặc gõ vài chữ.
  - Sau 👍: gõ điều mình thích.
  - Gửi xong hiện «Đã ghi nhận góp ý. Cảm ơn bạn!» rồi tự đóng. Bấm X để đóng mà không gửi gì thêm (👍/👎 đã gửi từ lúc chạm).
- **Đánh giá công khai trên Chrome Web Store.** Google không cho tiện ích hay nhà phát triển đăng đánh giá thay người dùng, nên góp ý trong tiện ích không bao giờ tự lên trang cửa hàng.
  - Cài đặt có mục cố định «Góp ý và đánh giá» với nút «Đánh giá trên Chrome Web Store», mở đúng trang đánh giá của mục để người dùng tự viết.
  - Nút như nhau cho mọi người: không chỉ mời người hài lòng, không tặng gì để đổi lấy đánh giá. Chính sách cửa hàng cấm thao túng hay mua đánh giá.
- **Dữ liệu gửi đi** gồm:
  - 👍/👎;
  - lý do và chữ bạn tự gõ (nếu có);
  - tên mô hình đã viết câu trả lời;
  - dòng «tiện ích Chrome/Edge · phiên bản · ngôn ngữ · số lượt dùng».

  Không gửi nội dung cuộc trò chuyện, địa chỉ trang đang xem, email, khoá hay mã máy. Yêu cầu ẩn danh (không cookie, không Referer) tới máy chủ đã khai báo trong manifest (`https://studio-api.locaith.com/*`). Không có quyền mới.
- **Thông báo đồng ý** (hiện ở lần mở đầu tiên, trước khi dữ liệu rời máy) và mô tả cửa hàng (`docs/chrome-store/`) nay nói về 👍/👎 thay cho chấm sao. Bộ kiểm gói (`scripts/verify-browser-package.mjs`) chặn gói nếu thông báo không nhắc việc này.
- **Chính sách quyền riêng tư trên locaith.ai** (mục 2, 3, 5) vẫn nói về chấm sao: phải đăng bản đã sửa TRƯỚC khi nộp 0.7.24.
- **Từ bản cũ lên:** số lượt dùng và các sao đã chấm mà chưa gửi được vẫn được giữ và gửi nốt. Các trường của dải mời cũ (đã tắt, để sau…) bị bỏ.

## English (short)

- **No more star-rating strip.** Instead, like Claude, every response has 👍 / 👎 next to Copy. Both buttons always show on the latest response and on hover for older ones; the chosen one is filled and always shown.
  - A tap sends the vote to Locaith right away; no page opens. Tapping the same button again sends nothing; switching sends the new vote.
  - Offline, the vote is kept and delivered the next time the panel opens.
- **Optional details.** A small box opens under the response: after 👎, a reason (Not accurate, Didn't do what I asked, Incomplete, Extension bug, Other) and/or a few words; after 👍, a few words.
- **Public reviews.** Settings → Feedback and reviews has a permanent "Review on the Chrome Web Store" button that opens the listing's review page. Google offers no way to post a store review for the user. The button is the same for everyone, with nothing offered in return.
- **Data sent:** the vote, the reason and text you type, the model name, and "extension · version · language · usage count". No conversation content, page URL, email, keys or device id. No new permission.
