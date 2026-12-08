import { describe, expect, it } from 'vitest';
import {
  CHROME_STORE_ID,
  RATING_COMMENT_MAX,
  RATING_ENDPOINT,
  RATING_GIVEN_MAX,
  RATING_PENDING_DAYS,
  RATING_PENDING_MAX,
  RATING_URL,
  addDetail,
  buildRatingPayload,
  cleanModel,
  countRatingSend,
  giveThumb,
  givenMap,
  markSent,
  sanitizeRating,
  thumbFor,
} from '../../src/browser/rating';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_000_000;

describe('góp ý 👍/👎 dưới mỗi câu trả lời — chạm là ghi nhận và xếp hàng gửi NGAY, như Claude', () => {
  it('giveThumb: nhớ 👍/👎 theo id câu trả lời và xếp một mục chờ gửi (kèm tên mô hình, không nội dung)', () => {
    const s = giveThumb({ sends: 4 }, 'a_1', 'up', 'locaith-v5', NOW);
    expect(s).toEqual({ sends: 4, given: [{ id: 'a_1', thumb: 'up', at: NOW }], pending: [{ kind: 'thumb', thumb: 'up', at: NOW, model: 'locaith-v5' }] });
    expect(thumbFor(s, 'a_1')).toBe('up');
    expect(givenMap(s)).toEqual({ a_1: 'up' });
  });

  it('chạm lại đúng nút đã chọn: không đổi gì, không gửi trùng; đổi 👍 → 👎: nhớ lựa chọn mới và gửi lựa chọn mới', () => {
    const up = giveThumb({ sends: 1 }, 'a_1', 'up', undefined, NOW);
    expect(giveThumb(up, 'a_1', 'up', undefined, NOW + 5)).toBe(up);
    const down = giveThumb(up, 'a_1', 'down', undefined, NOW + 9);
    expect(down.given).toEqual([{ id: 'a_1', thumb: 'down', at: NOW + 9 }]);
    expect(down.pending?.map((p) => p.thumb)).toEqual(['up', 'down']);
    expect(givenMap(down)).toEqual({ a_1: 'down' });
  });

  it('id hoặc nút không hợp lệ → giữ nguyên (không nhận chuỗi dài, ký tự lạ, nút ngoài up/down)', () => {
    const s = { sends: 2 };
    for (const bad of ['', 'x'.repeat(81), 'a b', '<script>', 'a/b']) expect(giveThumb(s, bad, 'up', undefined, NOW)).toBe(s);
    for (const bad of ['', 'like', 'UP', 1, null]) expect(giveThumb(s, 'a_1', bad as unknown as 'up', undefined, NOW)).toBe(s);
  });

  it('nhớ tối đa RATING_GIVEN_MAX câu gần nhất; hàng chờ tối đa RATING_PENDING_MAX mục (bỏ mục cũ nhất)', () => {
    let s = { sends: 0 } as ReturnType<typeof giveThumb>;
    for (let i = 0; i < RATING_GIVEN_MAX + 5; i++) s = giveThumb(s, `a_${i}`, i % 2 ? 'up' : 'down', undefined, NOW + i);
    expect(s.given).toHaveLength(RATING_GIVEN_MAX);
    expect(s.given?.[0].id).toBe('a_5');
    expect(s.pending).toHaveLength(RATING_PENDING_MAX);
    expect(s.pending?.at(-1)?.at).toBe(NOW + RATING_GIVEN_MAX + 4);
  });

  it('addDetail: chỉ sau khi đã chấm câu đó; lý do chỉ có nghĩa sau 👎; cắt độ dài; không có gì để gửi thì bỏ qua', () => {
    expect(addDetail({ sends: 1 }, 'a_1', { text: 'hay' }, undefined, NOW)).toEqual({ sends: 1 }); // chưa chấm câu này
    const down = giveThumb({ sends: 1 }, 'a_1', 'down', 'gpt-x', NOW);
    expect(addDetail(down, 'a_1', { reason: 'bậy', text: '   ' }, 'gpt-x', NOW + 1)).toBe(down);
    const d = addDetail(down, 'a_1', { reason: 'wrong', text: `  ${'x'.repeat(RATING_COMMENT_MAX + 50)}  ` }, 'gpt-x', NOW + 1);
    expect(d.pending?.[1]).toMatchObject({ kind: 'detail', thumb: 'down', reason: 'wrong', model: 'gpt-x', at: NOW + 1 });
    expect(d.pending?.[1].comment).toHaveLength(RATING_COMMENT_MAX);
    const up = giveThumb({ sends: 1 }, 'a_2', 'up', undefined, NOW);
    const u = addDetail(up, 'a_2', { reason: 'wrong', text: 'Rất nhanh' }, undefined, NOW + 1);
    expect(u.pending?.[1]).toEqual({ kind: 'detail', thumb: 'up', comment: 'Rất nhanh', at: NOW + 1 }); // 👍: bỏ lý do
    expect(addDetail(up, 'a_2', { reason: 'wrong' }, undefined, NOW + 1)).toBe(up); // 👍 mà chỉ có lý do → không gửi gì
  });

  it('markSent: bỏ đúng mục đã gửi (theo loại + thời điểm), ghi thời điểm gửi, giữ mục còn lại; mục không còn thì giữ nguyên', () => {
    const s = addDetail(giveThumb({ sends: 1 }, 'a_1', 'down', undefined, NOW), 'a_1', { reason: 'bug' }, undefined, NOW + 1);
    const a = markSent(s, { kind: 'thumb', at: NOW }, NOW + 5);
    expect(a.sentAt).toBe(NOW + 5);
    expect(a.pending).toEqual([{ kind: 'detail', thumb: 'down', reason: 'bug', at: NOW + 1 }]);
    expect(a.given).toEqual(s.given); // gửi xong vẫn nhớ nút đã chọn
    const b = markSent(a, { kind: 'detail', at: NOW + 1 }, NOW + 6);
    expect(b.pending).toBeUndefined();
    expect(markSent(b, { kind: 'detail', at: NOW + 1 }, NOW + 7)).toBe(b);
  });

  it('đếm gửi tin là hàm thuần, không sửa bản gốc', () => {
    const s = { sends: 0 };
    expect(countRatingSend(s).sends).toBe(1);
    expect(s.sends).toBe(0);
  });

  it('tên mô hình gửi kèm chỉ giữ ký tự an toàn, tối đa 60 ký tự', () => {
    expect(cleanModel('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(cleanModel('anthropic/claude-3.5:beta')).toBe('anthropic/claude-3.5:beta');
    expect(cleanModel('model @ttacker.com <b>')).toBe('modelttacker.comb');
    expect(cleanModel('x'.repeat(90))).toHaveLength(60);
    expect(cleanModel('  ')).toBeUndefined();
    expect(cleanModel(42)).toBeUndefined();
  });
});

describe('đọc lại từ storage — chịu được dữ liệu hỏng và dữ liệu của bản cũ (dải chấm sao ≤ 0.7.23)', () => {
  it('dữ liệu hỏng không ném lỗi', () => {
    expect(sanitizeRating(null)).toEqual({ sends: 0 });
    expect(sanitizeRating('hỏng')).toEqual({ sends: 0 });
    expect(sanitizeRating({ sends: -5 })).toEqual({ sends: 0 });
    expect(sanitizeRating({ sends: 1e12 })).toEqual({ sends: 100_000 });
    expect(sanitizeRating({ sends: 4.7, given: 'x', pending: 'hỏng' })).toEqual({ sends: 5 });
  });

  it('bản cũ: bỏ các trường của dải mời (đã tắt / đã chấm / để sau / số sao), GIỮ số lần dùng và mục sao chưa gửi để gửi nốt', () => {
    const now = 10 * DAY;
    const old = { sends: 9, deniedAt: 1, ratedAt: 2, snoozedAt: 3, stars: 4, sentAt: 77, pending: [{ kind: 'stars', stars: 4, at: now - 1000 }, { kind: 'comment', stars: 4, comment: 'tốt', at: now - 900 }] };
    expect(sanitizeRating(old, now)).toEqual({ sends: 9, sentAt: 77, pending: [{ kind: 'stars', stars: 4, at: now - 1000 }, { kind: 'comment', stars: 4, comment: 'tốt', at: now - 900 }] });
  });

  it('mục chờ gửi: bỏ mục hỏng / quá cũ / thiếu thứ cần; giữ tối đa RATING_PENDING_MAX mục mới nhất', () => {
    const now = 10 * DAY;
    const good = { kind: 'thumb', thumb: 'down', at: now - 1000, model: 'locaith-v5' };
    const old = { kind: 'thumb', thumb: 'up', at: now - (RATING_PENDING_DAYS + 1) * DAY };
    const broken = [
      { kind: 'thumb', thumb: 'like', at: now - 5 },
      { kind: 'detail', thumb: 'down', at: now - 5 }, // không lý do, không chữ
      { kind: 'detail', thumb: 'up', reason: 'wrong', at: now - 5 }, // 👍 chỉ có lý do
      { kind: 'stars', stars: 9, at: now - 5 },
      { kind: 'comment', stars: 3, at: now - 5 }, // không chữ
      { kind: 'khác', at: now - 5 },
      'x',
      null,
    ];
    const r = sanitizeRating({ sends: 4, pending: [old, ...broken, ...Array.from({ length: RATING_PENDING_MAX + 3 }, (_, i) => ({ ...good, at: now - 100 + i }))] }, now);
    expect(r.pending).toHaveLength(RATING_PENDING_MAX);
    expect(r.pending?.every((p) => p.kind === 'thumb' && p.thumb === 'down' && p.model === 'locaith-v5')).toBe(true);
    expect(r.pending?.at(-1)?.at).toBe(now - 100 + RATING_PENDING_MAX + 2);
  });

  it('nút đã chấm: bỏ mục hỏng, mỗi câu giữ lần chấm sau cùng', () => {
    const r = sanitizeRating({ sends: 1, given: [{ id: 'a_1', thumb: 'up', at: 5 }, { id: 'a b', thumb: 'up', at: 6 }, { id: 'a_2', thumb: 'meh', at: 7 }, { id: 'a_1', thumb: 'down', at: 8 }, 3] });
    expect(r.given).toEqual([{ id: 'a_1', thumb: 'down', at: 8 }]);
  });
});

describe('nội dung gửi — đúng khuôn FeedbackRequest của backend, KHÔNG có danh tính hay nội dung trò chuyện', () => {
  const ctx = { version: '0.7.24', lang: 'vi', sends: 12, browser: 'chrome' } as const;

  it('👍 / 👎: chỉ message + page (không quy ra sao), page có tiện ích · phiên bản · ngôn ngữ · số lần dùng · mô hình', () => {
    const up = buildRatingPayload({ kind: 'thumb', thumb: 'up', at: 1, model: 'locaith-v5' }, ctx);
    expect(up).toEqual({ message: '👍 Câu trả lời tốt (tiện ích Chrome)', page: 'tiện ích Chrome · v0.7.24 · vi · 12 lượt dùng · mô hình locaith-v5' });
    const down = buildRatingPayload({ kind: 'thumb', thumb: 'down', at: 1 }, { ...ctx, browser: 'edge', lang: 'en' });
    expect(down).toEqual({ message: '👎 Câu trả lời chưa tốt (tiện ích Edge)', page: 'tiện ích Edge · v0.7.24 · en · 12 lượt dùng' });
    expect(Object.keys(up).sort()).toEqual(['message', 'page']);
    expect(up.page).not.toMatch(/https?:|@|key|token/i);
  });

  it('góp ý chi tiết: lý do (nhãn tiếng Việt cho đội) và chữ người dùng gõ; độ dài trong giới hạn backend', () => {
    expect(buildRatingPayload({ kind: 'detail', thumb: 'down', reason: 'ignored', comment: 'Không tóm tắt mà dịch', at: 1 }, ctx).message).toBe('👎 Góp ý thêm (tiện ích Chrome): Không làm đúng yêu cầu — Không tóm tắt mà dịch');
    expect(buildRatingPayload({ kind: 'detail', thumb: 'down', reason: 'bug', at: 1 }, ctx).message).toBe('👎 Góp ý thêm (tiện ích Chrome): Lỗi tiện ích');
    expect(buildRatingPayload({ kind: 'detail', thumb: 'up', comment: 'Rất nhanh', at: 1 }, ctx).message).toBe('👍 Góp ý thêm (tiện ích Chrome): Rất nhanh');
    const long = buildRatingPayload({ kind: 'detail', thumb: 'down', comment: 'x'.repeat(RATING_COMMENT_MAX), model: 'm'.repeat(60), at: 1 }, ctx);
    expect(long.message.length).toBeLessThanOrEqual(3500);
    expect(long.page.length).toBeLessThan(300);
    expect(long.rating).toBeUndefined();
  });

  it('mục sao của bản cũ vẫn gửi đúng như trước (kèm số sao)', () => {
    expect(buildRatingPayload({ kind: 'stars', stars: 5, at: 1 }, ctx)).toEqual({ message: 'Đánh giá tiện ích Chrome: 5★', rating: 5, page: 'tiện ích Chrome · v0.7.24 · vi · 12 lượt dùng' });
    expect(buildRatingPayload({ kind: 'comment', stars: 2, comment: 'Chưa gửi được ảnh', at: 1 }, ctx)).toMatchObject({ message: 'Nhận xét kèm đánh giá 2★ (tiện ích Chrome): Chưa gửi được ảnh', rating: 2 });
  });

  it('điểm nhận góp ý là máy chủ Locaith đã khai báo trong manifest (HTTPS, đúng đường /api/feedback)', () => {
    expect(RATING_ENDPOINT).toBe('https://studio-api.locaith.com/api/feedback');
  });
});

describe('trang đánh giá công khai trên Chrome Web Store (lối cố định ở Cài đặt)', () => {
  it('địa chỉ trỏ đúng trang đánh giá của mục, có tham số ngôn ngữ', () => {
    for (const u of [RATING_URL.vi, RATING_URL.en] as string[]) {
      expect(u.startsWith('https://chromewebstore.google.com/detail/')).toBe(true);
      expect(u).toContain(`${CHROME_STORE_ID}/reviews`);
      expect(u).toMatch(/[?&]hl=(vi|en)$/);
    }
  });

  // Bản 0.6.27 mang mã mục SAI (29 ký tự, không tồn tại) và test cũ chép đúng mã sai đó → nút «Đánh giá» mở trang không có thật.
  it('mã mục cửa hàng đúng định dạng Chrome: 32 chữ cái a–p, và đúng mục «Locaith AI — Trợ lý trình duyệt»', () => {
    expect(CHROME_STORE_ID).toMatch(/^[a-p]{32}$/);
    expect(CHROME_STORE_ID).toBe('amngiccgboohakecgdiadjkdfcablkjc'); // mục đã tạo 05/11/2026 (xem trang cửa hàng của chủ dự án)
  });
});
