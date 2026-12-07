import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { isPristineNd30Output, normalizeDate, prepareNd30Spec, RULE_RATIO, TEXT_WIDTH_TW } from '../../src/core/docx/nd30';
import { textWidthCm, wrapBalanced } from '../../src/core/docx/fontMetrics';
import { checkNd30Docx } from '../../src/core/docx/nd30Check';
import { assertWellFormed, buildFull as build, CONG_VAN, QUYET_DINH } from './fixtures';

describe('normalizeDate — quy tắc số 0 của Phụ lục I', () => {
  it('ngày <10 và tháng 1, 2 thêm 0; tháng 3–12 KHÔNG thêm 0', () => {
    expect(normalizeDate('Hà Nội, ngày 5 tháng 1 năm 2026')).toBe('Hà Nội, ngày 05 tháng 01 năm 2026');
    expect(normalizeDate('Hà Nội, ngày 29 tháng 06 năm 2026')).toBe('Hà Nội, ngày 29 tháng 6 năm 2026');
    expect(normalizeDate('Hà Nội, ngày 9 tháng 2 năm 2026')).toBe('Hà Nội, ngày 09 tháng 02 năm 2026');
    expect(normalizeDate('Hà Nội, ngày 3 tháng 12 năm 2026')).toBe('Hà Nội, ngày 03 tháng 12 năm 2026');
    expect(normalizeDate('Hà Nội, 5/1/2026')).toBeNull();
  });
});

describe('prepareNd30Spec — chuẩn hoá và báo lỗi', () => {
  it('thiếu org hoặc body → trả chuỗi lỗi rõ ràng', () => {
    expect(prepareNd30Spec({ body: ['x'] })).toMatch(/org/);
    expect(prepareNd30Spec({ org: 'Sở A', body: [] })).toMatch(/body/);
    expect(prepareNd30Spec(null)).toMatch(/Thiếu/);
  });

  it('IN HOA cơ quan / tên loại / chức vụ người ký, thêm "Số:", chuẩn ngày, thêm "V/v" cho công văn — và GHI LẠI những gì đã đổi', () => {
    const p = prepareNd30Spec({ ...CONG_VAN, subject: 'đề nghị cấp kinh phí' });
    if (typeof p === 'string') throw new Error(p);
    expect(p.spec.org).toBe('SỞ NỘI VỤ');
    expect(p.spec.parent_org).toBe('ỦY BAN NHÂN DÂN TỈNH SƠN LA');
    expect(p.spec.number).toBe('Số: 05/SNV-VP');
    expect(p.spec.place_date).toBe('Sơn La, ngày 05 tháng 01 năm 2026');
    expect(p.spec.subject).toBe('V/v đề nghị cấp kinh phí');
    expect(p.spec.signers![0].title_lines).toEqual(['GIÁM ĐỐC']);
    expect(p.notes.join(' ')).toMatch(/IN HOA/);
    expect(p.notes.join(' ')).toMatch(/Số:/);
    expect(p.notes.join(' ')).toMatch(/số 0/);
    expect(p.notes.join(' ')).toMatch(/V\/v/);
  });

  it('nơi nhận: gạch đầu dòng cũ bị bỏ, dấu ";" giữa các dòng và "." ở dòng cuối', () => {
    const p = prepareNd30Spec({ ...QUYET_DINH, recipients: ['- Như Điều 2;', '- Lưu: VT, HC (2).'] });
    if (typeof p === 'string') throw new Error(p);
    expect(p.spec.recipients).toEqual(['Như Điều 2;', 'Lưu: VT, HC (2).']);
  });

  it('cảnh báo: công văn thiếu "Kính gửi", nơi nhận thiếu "Lưu", ngày sai dạng', () => {
    const p = prepareNd30Spec({ org: 'Sở A', body: ['x'], number: '1/CV', place_date: 'ngày mai', recipients: ['Như trên'] });
    if (typeof p === 'string') throw new Error(p);
    const w = p.warnings.join(' ');
    expect(w).toMatch(/Kính gửi/);
    expect(w).toMatch(/Lưu/);
    expect(w).toMatch(/ngày tháng/);
  });

  it('chữ có dấu dạng tổ hợp (NFD) được đưa về NFC', () => {
    const nfd = 'Sở Nội vụ'.normalize('NFD');
    const p = prepareNd30Spec({ org: nfd, body: [nfd] });
    if (typeof p === 'string') throw new Error(p);
    expect(p.spec.org).toBe('SỞ NỘI VỤ'.normalize('NFC'));
    expect(p.spec.body[0]).toBe('Sở Nội vụ'.normalize('NFC'));
  });
});

describe('buildNd30Docx — gói .docx đúng cấu trúc', () => {
  it('đủ các phần bắt buộc, XML đúng cú pháp, zip đọc lại được', () => {
    const r = build(CONG_VAN);
    const files = unzipSync(r.bytes);
    for (const must of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/settings.xml', 'word/header1.xml', 'word/header2.xml', 'word/footer1.xml', 'docProps/core.xml']) {
      expect(files[must], `thiếu ${must}`).toBeDefined();
    }
    for (const [name, data] of Object.entries(files)) assertWellFormed(name, strFromU8(data));
    expect(Object.keys(files)[0]).toBe('[Content_Types].xml'); // Word đòi phần này đứng đầu gói
  });

  it('xác định: cùng đầu vào + cùng giờ → cùng từng byte', () => {
    expect(Buffer.from(build(CONG_VAN).bytes).equals(Buffer.from(build(CONG_VAN).bytes))).toBe(true);
  });

  it('A4 dọc, lề 20/20/30/20 mm, Times New Roman, chữ đen, số trang từ trang 2 (titlePg)', () => {
    const doc = build(CONG_VAN).parts['word/document.xml'];
    expect(doc).toContain('w:w="11906" w:h="16838"');
    expect(doc).toContain('w:top="1134" w:right="1134" w:bottom="1134" w:left="1701"');
    expect(doc).toContain('<w:titlePg/>');
    expect(doc).toContain('w:ascii="Times New Roman"');
    expect(doc).not.toMatch(/w:ascii="(?!Times New Roman)/);
    expect(build(CONG_VAN).parts['word/header1.xml']).toContain(' PAGE ');
    expect(build(CONG_VAN).parts['word/header2.xml']).not.toContain('PAGE'); // trang đầu: không số trang
  });

  it('KHÔNG có gạch chân chữ nào trừ khi nội dung tự yêu cầu __chữ__ (đường kẻ là viền đoạn, không phải <w:u>)', () => {
    expect(build(CONG_VAN).parts['word/document.xml']).not.toContain('<w:u ');
    expect(build(QUYET_DINH).parts['word/document.xml']).not.toContain('<w:u ');
    const withU = build({ ...CONG_VAN, body: ['Chữ __nhấn mạnh có chủ ý__ trong câu.'] }).parts['word/document.xml'];
    expect(withU).toContain('<w:u w:val="single"/>');
  });

  it('ký tự đặc biệt (&, <, >, ") được thoát — tệp vẫn đúng cú pháp XML', () => {
    const r = build({ ...CONG_VAN, org: 'Sở A & B', body: ['Điều kiện: a < b và b > c, "trích dẫn" & hết.'] });
    for (const [name, xml] of Object.entries(r.parts)) assertWellFormed(name, xml);
    expect(r.parts['word/document.xml']).toContain('SỞ A &amp; B');
  });
});

describe('ĐƯỜNG KẺ — đúng độ dài theo Phụ lục I (chỗ model hay làm sai nhất)', () => {
  it('công văn: kẻ dưới tiêu ngữ BẰNG dòng chữ; kẻ dưới tên cơ quan 1/3–1/2; KHÔNG kẻ dưới "V/v"; kẻ trên địa chỉ cơ quan hết chiều ngang', () => {
    const r = build(CONG_VAN);
    const byRole = Object.fromEntries(r.rules.map((x) => [x.role, x]));
    expect(r.isCongVan).toBe(true);

    const tn = byRole.tieu_ngu;
    expect(tn.ratio).toBe(1);
    // bằng chính độ rộng dòng "Độc lập - Tự do - Hạnh phúc" đậm 13 pt (±3%)
    const expected = textWidthCm('Độc lập - Tự do - Hạnh phúc', 13, 'bold');
    expect(Math.abs(tn.lengthCm - expected) / expected).toBeLessThan(0.03);
    expect(tn.lengthCm).toBeGreaterThan(4.5);
    expect(tn.lengthCm).toBeLessThan(6.5);

    const cq = byRole.co_quan;
    expect(cq.ratio).toBeGreaterThanOrEqual(1 / 3);
    expect(cq.ratio).toBeLessThanOrEqual(1 / 2);
    expect(cq.ratio).toBe(RULE_RATIO);

    expect(byRole.trich_yeu).toBeUndefined(); // công văn: "V/v" KHÔNG có đường kẻ
    expect(byRole.dia_chi.lengthCm).toBeCloseTo(TEXT_WIDTH_TW / (1440 / 2.54), 1);
    expect(r.rules).toHaveLength(3);
  });

  it('văn bản có tên loại: thêm kẻ dưới trích yếu 1/3–1/2; không có địa chỉ cơ quan thì không có footer', () => {
    const r = build(QUYET_DINH);
    const ty = r.rules.find((x) => x.role === 'trich_yeu')!;
    expect(r.isCongVan).toBe(false);
    expect(ty.ratio).toBeGreaterThanOrEqual(1 / 3);
    expect(ty.ratio).toBeLessThanOrEqual(1 / 2);
    expect(r.rules.some((x) => x.role === 'dia_chi')).toBe(false);
    expect(r.parts['word/footer1.xml']).toBeUndefined();
  });

  it('trích yếu DÀI xuống nhiều dòng vẫn kẻ 1/3–1/2 (không lấy độ dài cả câu)', () => {
    const long = 'Về việc ban hành Quy chế phối hợp giữa các cơ quan, đơn vị trên địa bàn tỉnh trong công tác quản lý nhà nước về đào tạo, bồi dưỡng cán bộ, công chức, viên chức giai đoạn 2026–2030';
    const r = build({ ...QUYET_DINH, subject: long });
    const ty = r.rules.find((x) => x.role === 'trich_yeu')!;
    expect(ty.ratio).toBeGreaterThanOrEqual(1 / 3);
    expect(ty.ratio).toBeLessThanOrEqual(1 / 2);
    expect(ty.lengthCm).toBeLessThan(8); // không bao giờ dài hơn nửa bề rộng 12 cm
    // và bộ kiểm độc lập đọc lại tệp cũng thấy đúng như vậy
    expect(checkNd30Docx(r.bytes).items.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('tên cơ quan rất dài (xuống dòng trong ô 6,2 cm) vẫn kẻ 1/3–1/2 và qua bộ kiểm', () => {
    const r = build({ ...CONG_VAN, org: 'Sở Giáo dục và Đào tạo tỉnh Sơn La', parent_org: 'Ủy ban nhân dân tỉnh Sơn La' });
    const cq = r.rules.find((x) => x.role === 'co_quan')!;
    expect(cq.ratio).toBeGreaterThanOrEqual(1 / 3);
    expect(cq.ratio).toBeLessThanOrEqual(1 / 2);
    expect(checkNd30Docx(r.bytes).items.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('đường kẻ là viền ĐOẠN VĂN trống cao đúng 3 pt, canh giữa trong khung — không phải chữ gạch chân', () => {
    const doc = build(QUYET_DINH).parts['word/document.xml'];
    const rules = doc.match(/<w:p><w:pPr><w:pBdr><w:bottom w:val="single"[^]*?<\/w:p>/g) ?? [];
    expect(rules.length).toBe(3); // tiêu ngữ, cơ quan, trích yếu
    for (const x of rules) {
      expect(x).toContain('w:line="60" w:lineRule="exact"'); // 3 pt
      expect(x).toContain('<w:jc w:val="center"/>');
      expect(x).not.toContain('<w:t'); // đoạn trống
    }
  });
});

describe('ký hiệu nhấn mạnh — lỗi thấy trên Word THẬT: **92%** bị vẽ thành *92%* nghiêng kèm dấu sao thừa', () => {
  const docOf = (body: string[]): string => build({ ...CONG_VAN, body }).parts['word/document.xml'];
  /** Cờ đậm/nghiêng/gạch chân của run chứa đúng đoạn chữ `text`; null nếu không có run nào như vậy. */
  const flagsOf = (xml: string, text: string): { b: boolean; i: boolean; u: boolean } | null => {
    const m = new RegExp(`<w:r><w:rPr>((?:(?!</w:rPr>).)*)</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`).exec(xml);
    return m ? { b: m[1].includes('<w:b/>'), i: m[1].includes('<w:i/>'), u: m[1].includes('<w:u ') } : null;
  };

  it('**đậm** → run đậm, không nghiêng, không còn dấu sao nào trong chữ', () => {
    const xml = docOf(['Kết quả đạt **92%** kế hoạch.']);
    expect(flagsOf(xml, '92%')).toEqual({ b: true, i: false, u: false });
    expect(xml).not.toMatch(/<w:t[^>]*>[^<]*\*[^<]*<\/w:t>/); // không có "*" nào lọt vào chữ
  });

  it('*nghiêng* và __gạch chân__ đúng như tên; ba loại đứng cạnh nhau không lấn nhau', () => {
    const xml = docOf(['A **đậm** B *nghiêng* C __gạch__ D.']);
    expect(flagsOf(xml, 'đậm')).toEqual({ b: true, i: false, u: false });
    expect(flagsOf(xml, 'nghiêng')).toEqual({ b: false, i: true, u: false });
    expect(flagsOf(xml, 'gạch')).toEqual({ b: false, i: false, u: true });
  });

  it('dấu * kẹp giữa số/chữ ("2*3*4") và dấu * đứng riêng KHÔNG phải ký hiệu nghiêng', () => {
    const xml = docOf(['Phép tính 2*3*4 và a * b * c giữ nguyên.']);
    // cả câu vẫn nằm trong MỘT run thường (không bị tách ra thành run nghiêng); các run khác của tài liệu (ngày tháng, "Nơi nhận") vốn nghiêng nên không kiểm toàn tài liệu
    expect(flagsOf(xml, 'Phép tính 2\\*3\\*4 và a \\* b \\* c giữ nguyên\\.')).toEqual({ b: false, i: false, u: false });
    expect(xml).toContain('Phép tính 2*3*4 và a * b * c giữ nguyên.');
  });

  it('chữ in đậm trong dòng "Căn cứ" (đã nghiêng) vẫn đậm VÀ nghiêng', () => {
    const xml = docOf(['Căn cứ **Luật Tổ chức** chính quyền;']);
    expect(flagsOf(xml, 'Luật Tổ chức')).toEqual({ b: true, i: true, u: false });
  });

  it('ô tiêu đề: ký hiệu markdown bị bỏ sạch (cơ quan, trích yếu không mang dấu sao)', () => {
    const p = prepareNd30Spec({ org: 'Sở **Nội vụ**', body: ['x'], subject: 'V/v *đề xuất* __kế hoạch__' });
    if (typeof p === 'string') throw new Error(p);
    expect(p.spec.org).toBe('SỞ NỘI VỤ');
    expect(p.spec.subject).toBe('V/v đề xuất kế hoạch');
  });
});

describe('ngắt dòng cân bằng — lỗi thấy trên Word THẬT: «ỦY BAN NHÂN DÂN TỈNH SƠN / LA» rớt lẻ một chữ', () => {
  it('ngắt đúng chỗ tự nhiên của tên cơ quan: trước «TỈNH / THÀNH PHỐ / HUYỆN / XÃ», không cắt giữa cụm «NHÂN DÂN», «ĐÀO TẠO»', () => {
    const cases: [string, 'regular' | 'bold', string[]][] = [
      ['ỦY BAN NHÂN DÂN TỈNH SƠN LA', 'regular', ['ỦY BAN NHÂN DÂN', 'TỈNH SƠN LA']],
      ['SỞ GIÁO DỤC VÀ ĐÀO TẠO TỈNH SƠN LA', 'bold', ['SỞ GIÁO DỤC VÀ ĐÀO TẠO', 'TỈNH SƠN LA']],
      ['ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH', 'regular', ['ỦY BAN NHÂN DÂN', 'THÀNH PHỐ HỒ CHÍ MINH']],
      ['ỦY BAN NHÂN DÂN HUYỆN MƯỜNG LA', 'regular', ['ỦY BAN NHÂN DÂN', 'HUYỆN MƯỜNG LA']],
    ];
    for (const [text, style, want] of cases) expect(wrapBalanced(text, 6.55, 12, style), text).toEqual(want);
  });

  it('wrapBalanced chia đều, không để một từ rớt lẻ; mọi dòng vừa khung', () => {
    const lines = wrapBalanced('ỦY BAN NHÂN DÂN TỈNH SƠN LA', 6.55, 12, 'regular');
    expect(lines).toHaveLength(2);
    expect(lines.join(' ')).toBe('ỦY BAN NHÂN DÂN TỈNH SƠN LA');
    expect(lines.every((l) => l.split(' ').length >= 2)).toBe(true); // không dòng nào chỉ một từ
    expect(lines.every((l) => textWidthCm(l, 12, 'regular') <= 6.55)).toBe(true);
    // trích yếu dài (14 pt đậm, khung 12 cm) chia đều thành 2–3 dòng và không mất chữ
    const subj = 'Về việc ban hành Quy chế phối hợp giữa các cơ quan trên địa bàn tỉnh trong công tác quản lý nhà nước về đào tạo, bồi dưỡng cán bộ, công chức';
    const sl = wrapBalanced(subj, 12, 14, 'bold');
    expect(sl.length).toBeGreaterThanOrEqual(2);
    expect(sl.join(' ')).toBe(subj);
    expect(sl.every((l) => textWidthCm(l, 14, 'bold') <= 12)).toBe(true);
    // chữ ngắn thì không ngắt
    expect(wrapBalanced('SỞ NỘI VỤ', 6.55, 12, 'bold')).toEqual(['SỞ NỘI VỤ']);
    // một từ quá dài vẫn trả về nguyên từ (để Word tự xử lý), không ném lỗi, không mất chữ
    expect(wrapBalanced('Siêuđộcdàikhôngkhoảngtrắngnàogiữacácchữ', 2, 12, 'regular')).toEqual(['Siêuđộcdàikhôngkhoảngtrắngnàogiữacácchữ']);
  });

  it('tên cơ quan dài được chèn <w:br/> đúng chỗ; đường kẻ bám theo dòng DÀI NHẤT và vẫn 1/3–1/2', () => {
    const r = build({ ...CONG_VAN, parent_org: 'Ủy ban nhân dân tỉnh Sơn La', org: 'Sở Giáo dục và Đào tạo tỉnh Sơn La' });
    const doc = r.parts['word/document.xml'];
    expect(doc).toMatch(/ỦY BAN NHÂN DÂN<\/w:t><w:br\/><w:t xml:space="preserve">TỈNH SƠN LA/);
    const cq = r.rules.find((x) => x.role === 'co_quan')!;
    expect(cq.ratio).toBeGreaterThanOrEqual(1 / 3);
    expect(cq.ratio).toBeLessThanOrEqual(1 / 2);
    const rep = checkNd30Docx(r.bytes);
    expect(rep.items.filter((i) => i.severity === 'error')).toEqual([]);
    // bộ kiểm đo cùng một số với bộ sinh (±3%) dù dòng bị ngắt thủ công
    const found = rep.rules.find((x) => x.where === 'co_quan')!;
    expect(Math.abs(found.textCm! - cq.textCm!) / cq.textCm!).toBeLessThan(0.03);
  });

  it('cột phải đủ rộng cho quốc hiệu: quốc hiệu IN HOA đậm 12 pt không bị ngắt dòng', () => {
    const need = textWidthCm('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 12, 'bold');
    const right = (TEXT_WIDTH_TW - 6.7 * (1440 / 2.54)) / (1440 / 2.54);
    expect(right - need).toBeGreaterThan(0.3); // còn dư ≥ 3 mm
  });
});

describe('khối chữ ký nhiều người — lỗi thấy trên Word THẬT: «TM. BAN CHẤP / HÀNH» bẻ lẻ, hai họ tên lệch hàng', () => {
  const two = (): string =>
    build({
      ...CONG_VAN,
      signers: [
        { title_lines: ['TM. Ban chấp hành', 'Chủ tịch'], name: 'Trần Thị B' },
        { title_lines: ['Giám đốc'], name: 'Nguyễn Văn A' },
      ],
    }).parts['word/document.xml'];

  /** Các đoạn trong từng ô của bảng chữ ký (bảng cuối cùng), theo thứ tự ô. */
  const sigCells = (xml: string): string[][] => {
    const tbl = xml.slice(xml.lastIndexOf('<w:tbl>'));
    return [...tbl.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map((c) => [...c[1].matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((p) => p[0]));
  };

  it('mỗi dòng chức vụ vừa cột: «TM. BAN CHẤP HÀNH» không bị bẻ đôi', () => {
    const cells = sigCells(two());
    const text = (ps: string[]): string[] => ps.map((p) => [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(''));
    expect(text(cells[1])).toContain('TM. BAN CHẤP HÀNH');
    expect(text(cells[1]).every((t) => t === '' || textWidthCm(t, 14, 'bold') <= 5.6)).toBe(true);
  });

  it('các cột chữ ký có SỐ ĐOẠN BẰNG NHAU (đệm dòng trống) → họ tên thẳng hàng', () => {
    const cells = sigCells(two());
    expect(cells[1].length).toBe(cells[2].length); // cột 0 là «Nơi nhận»
    // họ tên luôn là đoạn cuối, có khoảng cách trước 60 pt dành cho chữ ký và con dấu
    for (const c of [cells[1], cells[2]]) expect(c[c.length - 1]).toContain('w:before="1200"');
  });

  it('bộ kiểm vẫn ĐẠT với nhiều người ký', () => {
    const r = build({ ...CONG_VAN, signers: [{ title_lines: ['TM. Ban chấp hành', 'Chủ tịch'], name: 'B' }, { title_lines: ['Giám đốc'], name: 'A' }] });
    expect(checkNd30Docx(r.bytes).ok).toBe(true);
  });
});

describe('«Điều N.» — đậm đúng chỗ', () => {
  const doc = (line: string): string => build({ ...QUYET_DINH, body: [line] }).parts['word/document.xml'];

  it('tiêu đề đứng một mình («Điều 2. Hiệu lực thi hành») → đậm cả dòng', () => {
    const x = doc('Điều 2. Hiệu lực thi hành');
    expect(x).toMatch(/<w:b\/><w:bCs\/><w:color[^>]*>[^]*?<w:t xml:space="preserve">Điều 2\. Hiệu lực thi hành<\/w:t>/);
  });

  it('câu có nội dung kết thúc bằng dấu câu → chỉ «Điều 1.» đậm, phần sau in thường', () => {
    const x = doc('Điều 1. Ban hành kèm theo Quyết định này Quy chế làm việc.');
    const head = /<w:r><w:rPr>((?:(?!<\/w:rPr>).)*)<\/w:rPr><w:t xml:space="preserve">Điều 1\. <\/w:t><\/w:r>/.exec(x);
    expect(head?.[1]).toContain('<w:b/>');
    const rest = /<w:r><w:rPr>((?:(?!<\/w:rPr>).)*)<\/w:rPr><w:t xml:space="preserve">Ban hành kèm theo Quyết định này Quy chế làm việc\.<\/w:t><\/w:r>/.exec(x);
    expect(rest).not.toBeNull();
    expect(rest![1]).not.toContain('<w:b/>');
  });
});

describe('Bộ kiểm độc lập đọc lại tệp vừa sinh → ĐẠT (sinh và kiểm không lệch nhau)', () => {
  for (const [name, spec] of [['công văn', CONG_VAN], ['quyết định', QUYET_DINH]] as const) {
    it(`${name}: không lỗi nào`, () => {
      const rep = checkNd30Docx(build(spec).bytes);
      expect(rep.items.filter((i) => i.severity === 'error')).toEqual([]);
      expect(rep.ok).toBe(true);
      expect(rep.kind).toBe(name === 'công văn' ? 'cong_van' : 'co_ten_loai');
    });
  }

  it('hai chữ ký (TM./KT. chia cột) và nhiều nơi nhận "Kính gửi" vẫn qua', () => {
    const r = build({
      ...CONG_VAN,
      addressees: ['Ủy ban nhân dân tỉnh Sơn La', 'Sở Tài chính'],
      signers: [
        { title_lines: ['TM. Ban chấp hành', 'Chủ tịch'], name: 'Trần Thị B' },
        { title_lines: ['Giám đốc'], name: 'Nguyễn Văn A' },
      ],
    });
    expect(checkNd30Docx(r.bytes).ok).toBe(true);
  });

  it('còn chỗ [trong ngoặc vuông] → được liệt kê để đưa vào "Cần điền/kiểm tra"', () => {
    const r = build(CONG_VAN);
    expect(r.placeholders).toContain('[số văn bản — cần bổ sung]');
  });
});

describe('isPristineNd30Output — không ghi đè tệp Word người dùng đã sửa tay', () => {
  it('bản nguyên gốc → true; thêm lastModifiedBy (Word lưu lại) → false; zip lạ / không phải zip → false', () => {
    const bytes = build(CONG_VAN).bytes;
    expect(isPristineNd30Output(bytes)).toBe(true);

    const files = unzipSync(bytes);
    const core = strFromU8(files['docProps/core.xml']).replace('</cp:coreProperties>', '<cp:lastModifiedBy>Anh Tuấn</cp:lastModifiedBy></cp:coreProperties>');
    const edited = zipSync({ ...files, 'docProps/core.xml': strToU8(core) });
    expect(isPristineNd30Output(edited)).toBe(false);

    expect(isPristineNd30Output(zipSync({ 'a.txt': strToU8('x') }))).toBe(false);
    expect(isPristineNd30Output(new Uint8Array([1, 2, 3]))).toBe(false);
  });
});
