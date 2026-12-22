---
name: thiet-ke-website
description: Thiết kế và dựng website, landing page, trang giới thiệu doanh nghiệp, cửa hàng, web app — chốt hướng thiết kế, token màu/chữ/khoảng cách, chữ tiếng Việt không vỡ dấu, bố cục responsive, ảnh và icon thật, trợ năng, SEO, tốc độ, rồi tự kiểm ở ba bề rộng màn hình. Nạp TRƯỚC khi viết dòng HTML/CSS đầu tiên của một trang mới hoặc khi làm lại giao diện.
tags: [website, web, landing page, trang chủ, trang giới thiệu, cửa hàng, giao diện, ui, ux, thiết kế, html, css, tailwind, react, next.js, vue, astro, responsive, seo, font, màu sắc, bố cục, doanh nghiệp, bán hàng]
---

# Thiết kế website ra dáng sản phẩm thật

Mục tiêu: một trang chủ doanh nghiệp dám đưa cho khách ngay — có cá tính, đọc tốt trên điện thoại, không vỡ chữ tiếng Việt, không ảnh hỏng, không số liệu bịa. Đi theo thứ tự dưới đây; mục nào không áp dụng thì bỏ qua và nói rõ trong báo cáo.

**Nghĩ ngắn, viết tệp sớm.** Chốt hướng thiết kế (mục 2) trong vài dòng rồi viết tệp NGAY: `index.html` trước, rồi `styles.css` (hoặc các component của dự án), mỗi tệp một lần ghi trọn vẹn. KHÔNG tính bố cục từng pixel, không vẽ minh hoạ bằng toạ độ, không viết nháp cả trang trong phần suy nghĩ — làm vậy hết giới hạn độ dài trước khi kịp ghi tệp nào. Tinh chỉnh sau, khi đã xem trang thật (mục 12).

## 1. Hiểu việc trước khi vẽ

- Đã có mã nguồn thì theo đúng stack, cấu trúc thư mục, thư viện và cách đặt tên đang dùng (đọc `package.json`, cấu hình Tailwind, CSS chung, một hai component mẫu). Không tự đổi framework.
- Gom thông tin thật: tên thương hiệu, sản phẩm/dịch vụ, khách hàng mục tiêu, HÀNH ĐỘNG CHÍNH muốn khách làm (gọi điện, nhắn Zalo, đặt lịch, mua hàng, để lại số), logo/màu có sẵn, nội dung có sẵn.
- Thiếu thứ quyết định (tên, ngành, hành động chính) thì hỏi MỘT lần, gọn. Thiếu chi tiết phụ thì tự chọn hợp lý và ghi giả định vào báo cáo cuối.

## 2. Chốt hướng thiết kế bằng năm dòng — viết ra TRƯỚC khi code

1. **Người xem và bối cảnh:** ai xem, xem trên gì (với đa số khách Việt, điện thoại là chính).
2. **Tông:** chọn MỘT hướng rõ — tối giản sang trọng, biên tập kiểu tạp chí, ấm áp gần gũi, công nghệ nền tối, trẻ trung năng động, truyền thống tin cậy, thủ công mộc mạc… Không pha nhiều hướng.
3. **Màu:** một màu thương hiệu, một màu nhấn dùng tiết kiệm (chủ yếu cho nút chính), một dải trung tính 8–10 bậc. Ghi mã hex.
4. **Cặp font:** tiêu đề + nội dung, cả hai có bộ chữ tiếng Việt (mục 5).
5. **Một điểm nhận diện:** thứ làm trang không giống mẫu — chữ tiêu đề rất lớn, số thứ tự lớn kiểu tạp chí, khung ảnh cắt chéo, đường kẻ mảnh, họa tiết lấy từ logo, mảng màu lớn…

Mỗi dòng một câu; đặt năm dòng này thành chú thích ở đầu tệp CSS chính và nhắc lại ngắn trong báo cáo. Đừng cân nhắc lâu: chọn phương án hợp lý đầu tiên phù hợp với ngành và khách hàng.

## 3. Tránh «giao diện AI đại trà»

Những thứ làm trang trông như máy làm — tránh, trừ khi người dùng yêu cầu:

- Nền trắng với dải màu tím–xanh ở phần đầu trang; mọi thứ căn giữa; ba thẻ giống hệt nhau mỗi thẻ một icon tròn; emoji làm icon.
- Lorem ipsum, «Công ty ABC», số liệu bịa («10.000+ khách hàng», «99% hài lòng»), lời khen bịa tên người, logo đối tác không có thật.
- Khối nào cũng bo góc lớn và đổ bóng; hiệu ứng kính mờ khắp nơi; tiêu đề nào cũng chữ chuyển màu; hoạt ảnh nảy liên tục.
- Một font cho mọi chỗ, cỡ chữ gần bằng nhau, khoảng trắng đều tăm tắp — trang không có nhịp.

Làm thay vào đó: mỗi màn có MỘT thứ lớn nhất; bố cục bất đối xứng có chủ đích; khoảng trắng rộng hẹp có nhịp; màu nhấn chỉ ở hành động chính; ảnh thật của doanh nghiệp; câu chữ cụ thể (giá, thời gian, khu vực, quy trình) thay cho lời chung chung.

## 4. Token trước, giao diện sau

Khai báo một lần (`:root`, hoặc theme của Tailwind) rồi chỉ dùng token, không rải mã màu và cỡ chữ tuỳ hứng:

```css
:root {
  --brand-600: #1f6f5c; --brand-700: #175647; --accent-500: #e8a33d;   /* thay bằng màu đã chốt */
  --ink-900: #14171a; --ink-700: #3b4148; --ink-500: #6b737d;
  --line: #e4e7ea; --paper: #ffffff; --paper-2: #f5f6f7;
  --font-head: "Be Vietnam Pro", system-ui, sans-serif;
  --font-body: "Inter", system-ui, sans-serif;
  --step--1: clamp(0.83rem, 0.8rem + 0.15vw, 0.9rem);
  --step-0: clamp(1rem, 0.96rem + 0.2vw, 1.125rem);
  --step-1: clamp(1.25rem, 1.15rem + 0.5vw, 1.5rem);
  --step-2: clamp(1.6rem, 1.4rem + 1vw, 2.25rem);
  --step-3: clamp(2rem, 1.6rem + 2vw, 3.25rem);
  --step-4: clamp(2.5rem, 1.8rem + 3.5vw, 4.5rem);
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-6: 24px;
  --space-8: 32px; --space-12: 48px; --space-16: 64px; --space-24: 96px;
  --radius-sm: 6px; --radius: 10px; --radius-lg: 16px;
  --shadow-1: 0 1px 2px rgb(16 24 40 / 0.06), 0 1px 3px rgb(16 24 40 / 0.1);
  --container: 1200px;
}
```

- Tương phản chữ/nền: ≥ 4.5:1 với chữ thường, ≥ 3:1 với chữ ≥ 24px (hoặc ≥ 19px đậm). Chữ phụ màu xám cũng phải đạt.
- Có chế độ tối thì khai báo lại token trong `@media (prefers-color-scheme: dark)` hoặc `[data-theme="dark"]`; component không chứa màu cứng.

## 5. Chữ tiếng Việt

- Chỉ dùng font có bộ chữ tiếng Việt (Google Fonts ghi «Vietnamese»): Be Vietnam Pro, Inter, Roboto, Montserrat, Lexend, Nunito, Noto Sans, Noto Serif, Lora, Playfair Display, Source Sans 3. Một số font rất phổ biến (ví dụ Poppins) KHÔNG có bộ tiếng Việt: chữ có dấu sẽ rơi sang font khác giữa từ, trông rất xấu. Font khác thì kiểm tra trên Google Fonts trước.
- Nạp font: `preconnect` tới `https://fonts.googleapis.com` và `https://fonts.gstatic.com` (crossorigin), link css2 có `&display=swap`, chỉ các độ đậm thật sự dùng (thường 400, 600, 700).
- `line-height` đoạn văn 1.6–1.75; tiêu đề 1.15–1.3 — thấp hơn sẽ đè dấu mũ, dấu nặng giữa hai dòng. Không đặt `overflow: hidden` + chiều cao cố định cho khối chữ.
- Không viết hoa toàn bộ câu dài; nhãn ngắn viết hoa thì `letter-spacing` tối đa 0.08em. Đoạn văn `max-width: 65ch`.
- `<html lang="vi">`. Định dạng Việt: tiền «1.250.000 ₫» hoặc «1.250.000đ», ngày «dd/mm/yyyy», giờ «08:00–17:30», điện thoại «0912 345 678». Số hiển thị động dùng `Intl.NumberFormat('vi-VN')`.

## 6. Bố cục và responsive

- Thiết kế cho điện thoại trước (360–390px), rồi mở dần: 640, 768, 1024, 1280. Container `max-width: var(--container)` với lề hai bên 16–24px.
- Dùng Grid/Flex với `gap`; cột chứa chữ dài hoặc bảng dùng `minmax(0, 1fr)` để không tràn.
- KHÔNG có thanh cuộn ngang ở bất kỳ bề rộng nào: ảnh `max-width: 100%; height: auto`, bảng bọc `overflow-x: auto`, chữ dài `overflow-wrap: anywhere`.
- Vùng bấm ≥ 44×44px, cách nhau ≥ 8px; nút chính nằm trong tầm ngón cái.
- Màn đầu trên điện thoại phải có: tiêu đề, một câu nói rõ giá trị, nút hành động chính.
- Menu điện thoại là nút có `aria-expanded`; header dính chỉ khi nó không che nội dung.
- Doanh nghiệp Việt thường cần: nút gọi (`tel:`), nhắn Zalo (`https://zalo.me/<số điện thoại>`) hoặc Messenger nổi ở góc dưới trên điện thoại; bản đồ Google Maps nhúng với `loading="lazy"`. Chỉ thêm khi người dùng có các kênh đó.

## 7. Cấu trúc trang hay gặp — chọn phần cần, đừng nhồi đủ

Landing / giới thiệu doanh nghiệp: Header → Hero (lời hứa cụ thể + nút chính) → Bằng chứng (ảnh thật, khách hàng thật, chứng nhận) → Sản phẩm/dịch vụ (giá hoặc «từ … ₫» nếu có) → Quy trình làm việc → Câu hỏi thường gặp → Lời mời cuối → Footer (địa chỉ, giờ làm việc, hotline, mạng xã hội, MST nếu người dùng đưa).

Mỗi phần một ý; tiêu đề phần nói lợi ích cụ thể («Giao trong 2 giờ nội thành») thay vì khẩu hiệu chung («Dịch vụ tận tâm»).

## 8. Ảnh, icon, minh hoạ

- Ưu tiên ảnh và logo người dùng đưa; chưa có thì xin. Giữ tỉ lệ bằng `aspect-ratio` + `object-fit: cover`.
- KHÔNG BAO GIỜ để ảnh hỏng và không bịa đường dẫn ảnh: `source.unsplash.com` đã ngừng hoạt động, mã ảnh đoán bừa sẽ ra 404. Chưa có ảnh thì dùng mảng màu hoặc gradient nhẹ đúng tông kèm ghi chú «Ảnh của bạn ở đây», hoặc minh hoạ SVG thật đơn giản (vài hình khối, dưới khoảng 30 dòng — không vẽ tranh chi tiết bằng toạ độ), hoặc công cụ tạo ảnh nếu có trong danh sách công cụ của bạn.
- Mọi `<img>` có `alt` mô tả (ảnh trang trí: `alt=""`), có `width`/`height` để bố cục không giật; ảnh dưới màn đầu `loading="lazy"`; ưu tiên WebP/AVIF.
- Icon: SVG nội tuyến từ MỘT bộ có giấy phép mở (Lucide, Heroicons, Tabler — MIT), cùng độ dày nét. Không dùng emoji làm icon.

## 9. Thành phần và tương tác

- Nút đủ trạng thái: thường, hover, `:focus-visible` (vòng focus nhìn rõ), active, disabled. Nút chính một kiểu, nút phụ một kiểu, không thêm kiểu thứ ba khi không cần.
- Form: `<label>` thật; `type`, `inputmode`, `autocomplete` đúng (tel, email…); báo lỗi bằng chữ ngay cạnh ô; nút gửi báo trạng thái đang gửi / đã gửi. Chưa biết dữ liệu gửi về đâu thì để TODO rõ ràng, không tự gửi đi nơi nào.
- Chuyển động: 150–250ms, `ease-out`, chỉ để phản hồi (hover, mở menu, hiện dần khi cuộn — nhẹ). Luôn có `@media (prefers-reduced-motion: reduce)` tắt bớt.
- Việc CSS làm được thì không kéo thư viện: hỏi–đáp dùng `<details>`, trượt ảnh dùng `scroll-snap`.

## 10. Trợ năng, SEO, tốc độ — làm luôn, không chờ nhắc

- Ngữ nghĩa: `header`, `nav`, `main`, `section` có tiêu đề, `footer`; đúng một `h1`; tiêu đề không nhảy bậc; chữ của liên kết nói rõ nơi đến.
- `<title>` 50–60 ký tự, `meta description` 140–160 ký tự, Open Graph (`og:title`, `og:description`, `og:image`), favicon, `meta viewport`. Doanh nghiệp địa phương: JSON-LD `LocalBusiness` (tên, địa chỉ, điện thoại, giờ mở cửa) — chỉ với thông tin thật.
- Tốc độ: CSS gọn; JS tối thiểu và `defer`; tối đa hai họ font; ảnh nén; ảnh lớn ở màn đầu `fetchpriority="high"`; không để script bên thứ ba chặn hiển thị.

## 11. Chọn cách dựng

- Dự án có sẵn: theo đúng stack đó. Tailwind: đưa token vào `theme.extend` (Tailwind v3) hoặc `@theme` (Tailwind v4) thay vì rải mã màu tuỳ ý trong class.
- Trang mới, đơn giản, cần xem ngay: `index.html` + `styles.css` (+ `main.js` nếu cần), không cần build. Nhiều trang, nhiều thành phần: Vite cùng framework người dùng quen.
- Bộ thành phần có sẵn (shadcn/ui, Radix…) chỉ dùng khi dự án đã có; đừng kéo cả hệ thống vào một landing page.
- Cần hướng dẫn sâu hơn: bản có Chợ kỹ năng cho `load_skill` thẳng theo tên, không cần cài — `frontend-design` hoặc `impeccable` (hướng thẩm mỹ, rà soát và đánh bóng giao diện), `ui-ux-pro-max` (phong cách, bảng màu, cặp font theo ngành), `shadcn` (dự án React đã dùng shadcn/ui), `tailwind-design-system` (Tailwind v4), `web-quality-audit`, `accessibility`, `seo`, `core-web-vitals` (chất lượng trang). Việc khác (Next.js, Vue, Astro, hoạt ảnh…): `search_skills` với từ khoá rồi `load_skill` kỹ năng phù hợp. Không tìm thấy thì cứ làm theo kỹ năng này.

## 12. Tự kiểm — BẮT BUỘC trước khi báo xong

1. Chạy trang: dev server (`npm run dev`…) hoặc mở tệp HTML. Có lỗi build hoặc lỗi console thì sửa trước.
2. Xem ở ba bề rộng: 390×844 (điện thoại), 768×1024 (máy tính bảng), 1440×900 (máy tính). Dùng công cụ trình duyệt hoặc chụp ảnh có trong danh sách công cụ của bạn (MCP Playwright / Chrome DevTools, cầu nối Chrome…), hoặc trình duyệt headless qua `run_command` theo cách kỹ năng `ui-truoc-sau` hướng dẫn, đổi `--window-size` cho từng bề rộng.
   - Chrome/Edge headless KHÔNG thu cửa sổ nhỏ hơn khoảng 500px: chụp thẳng ở 390px sẽ ra bố cục rộng hơn bị cắt mép — trông như tràn ngang dù trang không lỗi. Để xem đúng bề rộng điện thoại, tạo một trang bọc rồi chụp trang bọc ở cửa sổ rộng hơn:
     `<!doctype html><body style="margin:0"><iframe src="index.html" style="width:390px;height:1700px;border:0"></iframe></body>`
3. Đi hết danh sách: không cuộn ngang; không ảnh hỏng; dấu tiếng Việt không bị cắt, chữ không tràn khung; nút chính thấy ngay ở màn đầu điện thoại; tương phản đạt; focus bằng bàn phím nhìn thấy; menu điện thoại mở/đóng được; liên kết `tel:` / Zalo đúng; không còn chữ mẫu hay số liệu bịa.
4. Không tự xem được ảnh thì kiểm bằng đo đạc qua công cụ trình duyệt: `document.documentElement.scrollWidth > innerWidth` (tràn ngang), `img` thiếu `alt` hoặc tải lỗi (`naturalWidth === 0`), lỗi console. Nói rõ phần nào đã kiểm, phần nào chưa kiểm được.
5. Làm lại một giao diện đang có: nạp thêm `ui-truoc-sau` để người dùng xem ảnh trước–sau.

## 13. Báo cáo cuối — ngắn

- Hướng thiết kế đã chốt (năm dòng ở mục 2, viết gọn).
- Tệp đã tạo/sửa, cách chạy hoặc mở xem.
- Chỗ còn trống cần người dùng đưa (ảnh, số điện thoại, địa chỉ, giá…) — liệt kê đủ, không giấu.
- Đã kiểm những gì ở mục 12, ở bề rộng nào.
