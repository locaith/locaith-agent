# 0.7.25 — Văn bản Nghị định 30 cho MỌI model, một lỗi không đỏ cả khối, dải mức dùng theo model

Ba việc người dùng nêu ngày 07/12/2026, cộng hai lỗi tự tìm thấy khi kiểm bằng Word thật.

## 1. Văn bản hành chính: vì sao Claude không sai mà ChatGPT / Gemini sai

**Nguyên nhân gốc không phải model kém.** Kỹ năng `soan-thao-van-ban-nd30` có frontmatter `providers: [locaith]`, nên `SkillRegistry.skillAllowedFor` **ẩn nó với mọi nhà cung cấp khác**: Claude / ChatGPT / Gemini không thấy kỹ năng, không có hướng dẫn nào về đường kẻ, tự soạn theo trí nhớ — quên đường kẻ hoặc gạch chân cả dòng chữ (dài 100% thay vì 1/3–1/2). Claude cũng dùng đúng kỹ năng đó nên không sai.

Đã làm:

- **Gỡ `providers`** → kỹ năng dùng được với Locaith, Anthropic, OpenAI, Gemini… (`test/docx/nd30Engine.test.ts` chạy lặp cho cả 4 nhà cung cấp).
- **Thêm dặn dò ở prompt chung** (`prompts/constitution.md`, điều 4): gặp văn bản hành chính thì nạp kỹ năng trước và **không tự vẽ đường kẻ / gạch chân chữ**.
- **Hai công cụ Word mới (ẩn, mở bằng kỹ năng)**:
  - `write_docx_nd30` — model chỉ đưa NỘI DUNG; mã dựng A4, lề 20/20/30/20 mm, Times New Roman, đầu trang hai cột, số trang từ trang 2, và **vẽ đủ đường kẻ** với độ dài đo bằng bảng độ rộng chữ Times: tiêu ngữ = đúng dòng chữ; tên cơ quan và trích yếu = 0,42 dòng chữ (trong khoảng 1/3–1/2); trên khối địa chỉ = hết chiều ngang; «V/v» **không** kẻ. Đường kẻ là **viền đoạn văn trống cao 3 pt**, không phải chữ gạch chân. Công cụ tự IN HOA, thêm «Số:», chuẩn số 0 ngày/tháng, thêm «V/v», rồi **tự kiểm lại chính tệp vừa ghi** và báo số đo từng đường kẻ.
  - `check_docx_nd30` — kiểm **tệp Word bất kỳ** (kể cả do model tự dựng bằng python-docx): đo trang/lề/phông/số trang, nhận diện tiêu ngữ, tên cơ quan, trích yếu, «V/v», khối địa chỉ và **chỉ rõ** lỗi «gạch chân cả dòng», «thiếu đường kẻ», «kẻ quá dài/ngắn», kèm số đo cm và %.
- **Tự kiểm nghĩa là đã kiểm chứng**: cờ `verifies` trên `ToolDef` cho cổng hoàn thành biết công cụ đã đo thật, nên model không bị bắt thêm một lượt «hãy chạy test» sau khi ghi tệp.
- Không ghi đè tệp Word người dùng đã sửa tay (`isPristineNd30Output`), trừ khi `overwrite: true`.
- Host có `writeBytes` (VS Code + CLI); tệp .docx vẫn vào «N tệp đã đổi» và Rewind xoá được tệp mới.

**Hai lỗi chỉ thấy khi mở bằng Word thật** (đã sửa, có test khoá):

1. `**đậm**` bị vẽ thành *nghiêng* kèm dấu sao thừa: mẫu nhấn mạnh cũ `(^|[^*])\*…` khớp sớm hơn mẫu đậm một ký tự nên luôn thắng. Nay dùng lookbehind; `2*3*4` không bị hiểu là nghiêng.
2. «ỦY BAN NHÂN DÂN TỈNH SƠN / LA» rớt lẻ một chữ và hai chữ ký lệch hàng: thêm `wrapBalanced` (ngắt cân bằng, biết cụm «NHÂN DÂN», «ĐÀO TẠO», ưu tiên ngắt trước «TỈNH / THÀNH PHỐ / HUYỆN / XÃ»), nới cột trái 6,7 cm, đệm dòng cho các cột chữ ký bằng số đoạn.

Quy định đường kẻ đối chiếu **bản gốc của Chính phủ** (PDF `datafiles.chinhphu.vn/.../30.signed.pdf`, OCR 77 trang): đúng 5 chỗ — tiêu ngữ, tên cơ quan, trích yếu (văn bản có tên loại), khối địa chỉ ô 13, và bản sao; «V/v» không có.

Kiểm chứng: 4 tệp mẫu (2 đúng, 2 sai kiểu ChatGPT/Gemini) do **Word thật mở và vẽ trang 1 ra PNG** (`scripts/nd30-word-render.ps1`), ảnh ở `c:\locaith\extension\shots-nd30\`.

## 2. Một lỗi đỏ không còn kéo cả khối sang đỏ

`extras.css` có luật hậu duệ `.task-group.has-fail .tool-label / .tool-meta-text { color: danger }` → **một** lệnh lỗi làm mọi chữ phụ của các lệnh thành công trong cùng khối đỏ theo. Đã bỏ, và đổi `.tool-row.state-error .tool-label` thành `> .tool-line .tool-label` (chỉ đầu dòng của chính nó); con số «N lỗi» tách ra `.cc-fail` để chỉ nó đỏ.

Chốt chặn: cảnh `cc-mixed-fail-*` trong `webview/dev/shoot.mjs` mở hết nhóm, duyệt **mọi** phần tử trong dòng thời gian, **tính màu thật** (chữ/nền/viền/bóng/fill) và chỉ cho đỏ theo danh sách phần tử cụ thể; đồng thời đòi dấu hiệu lỗi vẫn còn đỏ (không sửa quá tay). Trước khi sửa: **11 phần tử đỏ oan**; sau: 0, xanh ở cả nền tối / sáng / tương phản cao và khung 300 px.

## 3. Dải mức dùng đổi theo model

`Composer.tsx` vẽ dải hạn mức tài khoản Locaith **bất kể** model đang chọn. Nay:

- model **Locaith** → hạn mức tài khoản như cũ (5 giờ / tuần);
- model **khác** → `Tên model · 18,4k vào · 2,1k ra · ≈$0,09` — token của **đúng model đó** trong cuộc này, tiền chỉ hiện khi danh mục có giá và luôn kèm «≈» (ước tính);
- phiên cũ chưa có sổ cái theo model → «chưa có số liệu theo model», **không đoán**;
- `/usage` rẽ nhánh theo model và thêm bảng các model đã dùng trong cuộc (khi đổi qua lại);
- Remote locaith.ai cũng vậy (`rm-model-usage`), `sanitizeMeter` lọc `meter.model` trước khi gửi ra ngoài.

Sổ cái mới: `SessionState.usageByModel["<provider>/<model>"]`, ghi trong `recordUsage`; `setModel` dựng lại `meter` **cùng một lần patch** với `provider/model` (nếu thiếu, dải sẽ hiện số của model cũ dưới nhãn model mới); `usageByModelOf` làm sạch dữ liệu từ đĩa; nhánh phiên không thừa hưởng sổ cái.

## 4. Khung lệnh gọn hơn

Hộp IN/OUT: thẻ bo 8px, viền mảnh rõ hơn, bóng rất nhẹ, ô OUT ngăn bằng đường kẻ thay vì tô nền, nhãn **IN/OUT** thành «viên» nền xám (chữ đã in hoa sẵn, không dùng `text-transform`, cỡ ≥ 12px), nút sao chép **luôn hiện mờ** (trước đây ẩn hẳn nên không ai biết có). Thẻ xem trước tệp và thẻ diff dùng cùng kiểu. Không tô nền theo trạng thái.

## Kiểm chứng

- `npx vitest run --no-file-parallelism`: **4.209 test / 279 tệp xanh** (6 test bỏ qua có điều kiện).
- `npm run typecheck`: xanh cả 3 cấu hình.
- `ND_TEST_ONLY=usage node test/vscode/runTest.mjs` trong **VS Code thật**: `✔ Kiểm thử tích hợp VS Code thành công` — gồm ca đổi Locaith → model khác → Locaith, đọc chữ thật của dải; ảnh `xx-usage-strip`, `xx-usage-strip-limit`, `xx-usage-strip-other-model`.
- `node webview/dev/shoot.mjs` toàn bộ cảnh: xanh, không cảnh nào vi phạm kiểm DOM (gồm 6 cảnh `cc-mixed-fail-*`).
- Word thật: 4 tệp mẫu mở được, vẽ trang 1; bộ kiểm độc lập đọc lại 2 tệp đúng → ĐẠT.

## English (short)

- **ND30 skill was hidden from every provider except Locaith** (`providers: [locaith]`), so ChatGPT/Gemini wrote administrative documents from memory and got the rule lines wrong (whole-line underline instead of 1/3–1/2). The provider restriction is gone, the shared constitution tells every model to load the skill, and two hidden tools now do the layout: `write_docx_nd30` (content in, exact rules out, self-checks the file it just wrote) and `check_docx_nd30` (measures any .docx and names the defect in cm and %). Verified against the Government's own PDF (5 places only; no rule under "V/v") and by opening the files in **real Word**.
- **One failed command no longer reddens a whole group** (descendant `color: danger` rule removed; only the row, its dot and the "N lỗi" count stay red). Guarded by a harness scene that computes the real colour of every element: 11 stray red elements before, 0 after, across dark/light/high-contrast and 300 px.
- **The allowance strip follows the selected model**: Locaith → account limits; anything else → that model's tokens and an estimated cost. Per-model ledger `usageByModel`, rebuilt in the same patch as `provider/model` on `setModel`, sanitised before it leaves the machine; `/usage` and the locaith.ai Remote both branch the same way.
- Command boxes: rounded cards, refined hairline border, soft shadow, IN/OUT pills, copy button always faintly visible.
- 4.209 tests / 279 files green, three typecheck configs green, real VS Code suite green including the model-switch case, full UI harness green.
