# 0.7.26 — Hết «lược lắt nhắt» làm mất bộ nhớ đệm prompt (đốt tiền khi dùng khoá API Claude)

Báo lỗi ngày 08/12/2026: dùng extension với khoá API Claude thì chi phí tăng vọt, và ngữ cảnh «cứ lắt nhắt giải phóng» vài trăm token một lần.

## 1. Số đo từ một phiên dài có thật

Năm lượt chạy bằng `anthropic/claude-sonnet-5-5` (07/12 → 08/12). Số token lấy từ `usage` của từng lượt (extension cộng dồn mọi lần gọi trong lượt). Giá Sonnet 5.5 theo trang giá Anthropic ngày 08/12/2026: đầu vào $2, ghi cache 5 phút $2,50, **đọc cache $0,10** (0,05×), đầu ra $10 / triệu token; không có giá riêng cho ngữ cảnh dài.

| Lượt | Đọc cache | Ghi cache | Đầu ra | Số dòng «Trimmed N old tool results» |
|---|---|---|---|---|
| 1 | 1,63M | 0,30M | 22k | 0 |
| 2 | 0,30M | 0,01M | 7k | 0 |
| 3 | 15,1M | 1,7M | 192k | 2 |
| 4 (77 phút, 491 lệnh công cụ) | 36,7M | **46,1M** | 325k | **97** |
| 5 | **0** | **8,1M** | 28k | 16 |
| Cộng | 53,8M | 56,3M | 574k | |

**~93% chi phí là tiền GHI cache.** Đầu ra (việc model thật sự làm) dưới 4%, đọc cache khoảng 3,5%. Lượt 4 chiếm ~80% chi phí; lượt 5 không đọc được chút cache nào: mọi lần gọi đều ghi lại toàn bộ ~400k token.

## 2. Nguyên nhân

Cuối phiên: 763 kết quả công cụ thì 718 đã bị lược; ước lượng tin nhắn 274k token, trong đó **60% là đối số của lệnh gọi công cụ** (nội dung `write_file`, `edit_file`… — bước lược không đụng tới), 22% là các dòng «đã lược», chỉ 8% là kết quả còn nguyên văn. Số token THẬT nhà cung cấp báo là ~398k (system + định nghĩa công cụ, và ước lượng hụt với mã).

Ở MỖI lần gọi trong vòng công cụ:

1. Ngữ cảnh thật ≥ ngưỡng nén 400k (trần của cửa sổ 1M) → `compactIfNeeded` bật nhánh nén.
2. Bậc 1 lược kết quả cũ, nhưng chỉ còn 1–3 kết quả vừa ra khỏi nhóm 8 kết quả gần nhất → giải phóng 223–1.765 token (thông báo «Trimmed 1 old tool results…»).
3. Bậc 2 so **ước lượng** sau lược (~275k) với **ngưỡng thật** (400k) → «đã dưới ngưỡng» → không tóm tắt.
4. Lịch sử đã đổi ở giữa hội thoại → điểm cache tự động ở cuối tin không còn khớp tiền tố cũ (API chỉ dò lùi khoảng 20 khối), và không có điểm cache nào ở system → **cả ~400k token ghi lại vào cache**, giá gấp 25 lần đọc.

Lần gọi sau: y hệt. Đó là «lắt nhắt» người dùng thấy, và là nơi tiền đi.

Bản 0.7.22 (đích lược 78% trần) chỉ chữa trường hợp còn nhiều kết quả để lược; khi kết quả cũ đã cạn thì vòng trên vẫn chạy mãi. `locaith-cli` dùng chung lõi này nên bị y như vậy.

## 3. Đã sửa

- **Lược tự động chỉ khi đáng** (`TRIM_MIN_FREED_RATIO = 0,15`, `ClearOptions.acceptAtMost`): một đợt lược phải giải phóng ≥ 15% ngữ cảnh hiện tại, không thì lịch sử để nguyên. Kết quả cũ đi cứ dồn lại tới khi đủ một đợt lớn.
- **Chạm ngưỡng mà lược không đủ → tóm tắt MỘT lần**: thay vì lược vụn mỗi lần gọi, phần hội thoại cũ được tóm tắt, giữ đuôi ≤ 30% ngưỡng → ngữ cảnh từ ~400k xuống dưới một nửa ngưỡng, rồi chạy tiếp hàng trăm lần gọi chỉ ĐỌC cache.
- **Cùng một thước đo**: hệ số `toEst = ước lượng / token thật` quy ngưỡng thật về thước ước lượng cho bậc 2 và cho ngân sách đuôi khi tóm tắt.
- **Không lược kết quả ngắn hơn dòng «đã lược»** («Đã ghi tệp.»…): trước đó lược chúng làm ngữ cảnh DÀI ra.
- **Điểm cache ở cuối system** (host chính thức của Anthropic): công cụ + system vẫn đọc từ cache khi lịch sử đổi (tóm tắt, bỏ suy luận cũ). Tổng 3 điểm cache/yêu cầu (giới hạn 4). Cổng trung gian không nhận `cache_control` thì system vẫn là chuỗi như cũ.
- `/compact` và tràn ngữ cảnh (force) giữ nguyên hành vi.

Ước tính trên đúng phiên này: chi phí giảm khoảng 5–6 lần (ghi cache chỉ còn phần mới của mỗi lần gọi và một hai lần tóm tắt).

## 4. Vì sao không để tới 1M rồi mới nén

Với Claude 5.5 không có giá riêng cho ngữ cảnh dài, nhưng mỗi lần gọi vẫn ĐỌC lại toàn bộ ngữ cảnh: 1M token × $0,10 = $0,10 một lần gọi (Sonnet), gấp 2,5 lần ở mức 400k; một lượt dài 300 lần gọi là ~$30 chỉ tiền đọc. Trần 400k giữ nguyên; thứ phải bỏ là lược vụn, không phải ngưỡng.

## 5. Kiểm chứng

- `test/compactNoNibble.test.ts` (8 ca) dựng đúng khuôn phiên thật (lệnh ghi nặng, kết quả cũ đã lược, số thật = 1,2 × ước lượng + 60k). **Chạy trên mã 0.7.25: 6/8 đỏ** — không tóm tắt; 71 lần sửa lịch sử trong 150 lần gọi; 60 lần lược vụn trong 60 lần gọi; lược cả 28 kết quả nhỏ làm ngữ cảnh dài ra. Trên mã mới: xanh, ≤ 3 lần sửa lịch sử / 150 lần gọi, mỗi lần giải phóng ≥ 15%.
- `test/providers/anthropicSystemCache.test.ts`: system có `cache_control` ở host chính thức, giống hệt từng byte giữa hai lần gọi khi lịch sử đổi; cổng trung gian không có `cache_control`.
- Các test nén cũ (hồi quy 0.7.7, 0.7.22, ctx-compaction, đối kháng) giữ nguyên và xanh.
