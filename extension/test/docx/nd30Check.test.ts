import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Nd30Spec } from '../../src/core/docx/nd30';
import { checkNd30Docx, formatNd30Report, fold, type Nd30CheckReport } from '../../src/core/docx/nd30Check';
import { buildBytes as build, CONG_VAN, QUYET_DINH } from './fixtures';

/** Sửa các phần XML của một .docx rồi đóng gói lại — để dựng đúng kiểu tệp sai mà model khác hay tạo ra. */
function mutate(bytes: Uint8Array, fn: (part: string, xml: string) => string): Uint8Array {
  const files = unzipSync(bytes);
  const out: Record<string, Uint8Array> = {};
  let changed = 0;
  for (const [name, data] of Object.entries(files)) {
    if (!/\.xml$/.test(name)) {
      out[name] = data;
      continue;
    }
    const before = strFromU8(data);
    const after = fn(name, before);
    if (after !== before) changed++;
    out[name] = strToU8(after);
  }
  // Chốt chặn "xanh giả": nếu regex không khớp thì phép thử không còn kiểm gì cả — phải ồn ào chứ không được lặng lẽ qua.
  if (changed === 0) throw new Error('mutate(): phép biến đổi không đổi phần XML nào — regex của phép thử không khớp.');
  return zipSync(out);
}

const doc = (fnDoc: (xml: string) => string) => (part: string, xml: string): string => (part === 'word/document.xml' ? fnDoc(xml) : xml);
const codes = (r: Nd30CheckReport, severity: 'error' | 'warn' | 'info' = 'error'): string[] => r.items.filter((i) => i.severity === severity).map((i) => i.code);

/** Đoạn "đường kẻ" do bộ sinh vẽ: đoạn trống có viền dưới. */
const RULE_RE = /<w:p><w:pPr><w:pBdr><w:bottom w:val="single"[^]*?<\/w:p>/g;

describe('bộ kiểm có RĂNG — bắt đúng kiểu sai của model khác', () => {
  it('chuẩn: tệp đúng → ĐẠT, không lỗi, không cảnh báo', () => {
    const r = checkNd30Docx(build(CONG_VAN));
    expect(r.ok).toBe(true);
    expect(codes(r)).toEqual([]);
    expect(codes(r, 'warn')).toEqual([]);
  });

  it('QUÊN HẾT đường kẻ → 3 lỗi: tiêu ngữ, tên cơ quan, trích yếu (văn bản có tên loại)', () => {
    const bytes = mutate(build(QUYET_DINH), doc((x) => x.replace(RULE_RE, '')));
    const r = checkNd30Docx(bytes);
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(expect.arrayContaining(['KE_TIEU_NGU', 'KE_CO_QUAN', 'KE_TRICH_YEU']));
    expect(r.rules).toHaveLength(0);
  });

  it('GẠCH CHÂN CẢ DÒNG tên cơ quan (cách làm hay gặp của ChatGPT/Gemini) → lỗi "gạch chân cả dòng"; gạch chân tiêu ngữ thì chấp nhận (chỉ ghi chú)', () => {
    const bytes = mutate(
      build(CONG_VAN),
      doc((x) => {
        const noRules = x.replace(RULE_RE, '');
        // gạch chân mọi run có chữ của tên cơ quan và tiêu ngữ
        return noRules.replace(/(<w:r><w:rPr>(?:(?!<\/w:rPr>).)*?)(<\/w:rPr><w:t xml:space="preserve">(?:SỞ NỘI VỤ|Độc lập - Tự do - Hạnh phúc)<\/w:t>)/g, '$1<w:u w:val="single"/>$2');
      }),
    );
    const r = checkNd30Docx(bytes);
    const ke = r.items.find((i) => i.code === 'KE_CO_QUAN');
    expect(ke?.severity).toBe('error');
    expect(ke?.message).toMatch(/GẠCH CHÂN CẢ DÒNG/);
    expect(r.rules.find((x) => x.where === 'co_quan')).toMatchObject({ kind: 'text-underline', ratio: 1 });
    // tiêu ngữ gạch chân: độ dài đúng nên KHÔNG là lỗi
    expect(codes(r)).not.toContain('KE_TIEU_NGU');
    expect(r.items.find((i) => i.code === 'KE_TIEU_NGU')?.severity).toBe('info');
  });

  it('kẻ dưới tên cơ quan DÀI BẰNG CẢ Ô (không còn 1/3–1/2) → lỗi kèm số đo', () => {
    // đoạn kẻ thứ hai là của tên cơ quan: bỏ thụt lề → dài suốt chiều rộng ô 6,2 cm
    let n = 0;
    const bytes = mutate(
      build(CONG_VAN),
      doc((x) =>
        x.replace(RULE_RE, (m) => {
          n++;
          return n === 1 ? m.replace(/<w:ind w:left="\d+" w:right="\d+"\/>/, '<w:ind w:left="0" w:right="0"/>') : m;
        }),
      ),
    );
    // đoạn kẻ đầu tiên trong tài liệu thuộc ô trái (tên cơ quan) vì bảng dựng ô trái trước
    const r = checkNd30Docx(bytes);
    expect(codes(r)).toContain('KE_CO_QUAN');
    const msg = r.items.find((i) => i.code === 'KE_CO_QUAN')!.message;
    expect(msg).toMatch(/\d+% dòng chữ/);
    expect(msg).toMatch(/1\/3–1\/2/);
  });

  it('kẻ dưới tiêu ngữ NGẮN (chỉ 30% dòng chữ) → lỗi, phải bằng dòng chữ', () => {
    let n = 0;
    const bytes = mutate(
      build(CONG_VAN),
      doc((x) =>
        x.replace(RULE_RE, (m) => {
          n++;
          return n === 2 ? m.replace(/<w:ind w:left="(\d+)" w:right="(\d+)"\/>/, (_, a: string) => `<w:ind w:left="${Number(a) + 1500}" w:right="${Number(a) + 1500}"/>`) : m;
        }),
      ),
    );
    const r = checkNd30Docx(bytes);
    expect(codes(r)).toContain('KE_TIEU_NGU');
    expect(r.items.find((i) => i.code === 'KE_TIEU_NGU')!.message).toMatch(/BẰNG độ dài dòng chữ/);
  });

  it('công văn có đường kẻ dưới "V/v" → lỗi KE_VV (thể thức không kẻ ở đó)', () => {
    const bytes = mutate(
      build(CONG_VAN),
      doc((x) => {
        // dòng "V/v …" có thể bị ngắt dòng cân bằng → tìm đoạn văn CHỨA "V/v" rồi chèn đoạn có viền ngay sau nó
        const at = x.indexOf('V/v');
        if (at < 0) throw new Error('bộ sinh không còn dòng V/v để làm phép thử');
        const end = x.indexOf('</w:p>', at) + '</w:p>'.length;
        return x.slice(0, end) + '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="0" w:color="000000"/></w:pBdr></w:pPr></w:p>' + x.slice(end);
      }),
    );
    expect(codes(checkNd30Docx(bytes))).toContain('KE_VV');
  });

  it('dùng HÀNG KÝ TỰ GẠCH ("- - - - -") làm đường kẻ → lỗi: không phải nét liền', () => {
    const bytes = mutate(
      build(CONG_VAN),
      doc((x) => {
        let n = 0;
        // thay đường kẻ của tên cơ quan (cái đầu tiên) bằng một đoạn chữ toàn dấu gạch
        return x.replace(RULE_RE, (m) => (++n === 1 ? '<w:p><w:r><w:t xml:space="preserve">-----------</w:t></w:r></w:p>' : m));
      }),
    );
    const r = checkNd30Docx(bytes);
    expect(codes(r)).toContain('KE_CO_QUAN');
    expect(r.items.find((i) => i.code === 'KE_CO_QUAN')!.message).toMatch(/hàng ký tự gạch/);
  });

  it('địa chỉ cơ quan (ô 13) KHÔNG có đường kẻ phía trên → lỗi KE_DIA_CHI; kẻ ngắn hơn chiều ngang → lỗi', () => {
    const noLine = mutate(build(CONG_VAN), (part, xml) => (part === 'word/footer1.xml' ? xml.replace(/<w:pBdr>[^]*?<\/w:pBdr>/, '') : xml));
    expect(codes(checkNd30Docx(noLine))).toContain('KE_DIA_CHI');

    const short = mutate(build(CONG_VAN), (part, xml) => (part === 'word/footer1.xml' ? xml.replace('<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>', '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="2000" w:right="2000"/>') : xml));
    const r = checkNd30Docx(short);
    expect(codes(r)).toContain('KE_DIA_CHI');
    expect(r.items.find((i) => i.code === 'KE_DIA_CHI')!.message).toMatch(/HẾT chiều ngang/);
  });

  it('địa chỉ viết bằng tiếng Việt CÓ DẤU ("Điện thoại:") vẫn được nhận ra (không dính lỗi \\b của JS)', () => {
    const spec: Nd30Spec = { ...CONG_VAN, office_address: ['Điện thoại: 0212 3xxx xxx'] };
    const noLine = mutate(build(spec), (part, xml) => (part === 'word/footer1.xml' ? xml.replace(/<w:pBdr>[^]*?<\/w:pBdr>/, '') : xml));
    expect(codes(checkNd30Docx(noLine))).toContain('KE_DIA_CHI');
  });

  it('dòng "Địa chỉ: …" trong NỘI DUNG (giấy mời) không bị nhầm là ô 13', () => {
    const spec: Nd30Spec = { ...QUYET_DINH, doc_type: 'Giấy mời', subject: 'Về việc dự họp', body: ['Địa chỉ: Phòng họp 2, tầng 3.', 'Thời gian: 8 giờ 00.'], office_address: [] };
    expect(codes(checkNd30Docx(build(spec)))).not.toContain('KE_DIA_CHI');
  });

  it('sai phông, sai khổ giấy, sai lề → lỗi riêng từng chỗ', () => {
    const bad = mutate(build(CONG_VAN), (part, xml) => {
      if (part !== 'word/document.xml') return xml;
      return xml
        .replace(/w:ascii="Times New Roman"/g, 'w:ascii="Arial"')
        .replace('w:w="11906" w:h="16838"', 'w:w="12240" w:h="15840"') // Letter
        .replace('w:left="1701"', 'w:left="1134"'); // lề trái 20 mm
    });
    const r = checkNd30Docx(bad);
    expect(codes(r)).toEqual(expect.arrayContaining(['FONT', 'KHO_GIAY', 'LE_TRANG']));
    expect(r.items.find((i) => i.code === 'FONT')!.message).toMatch(/Arial/);
  });

  it('số trang hiện cả ở trang 1 (thiếu titlePg) → lỗi SO_TRANG', () => {
    const bad = mutate(build(CONG_VAN), doc((x) => x.replace('<w:titlePg/>', '')));
    expect(codes(checkNd30Docx(bad))).toContain('SO_TRANG');
  });

  it('chữ gạch chân ở chỗ khác (không phải đường kẻ) → CẢNH BÁO, không phải lỗi', () => {
    const bad = mutate(
      build(CONG_VAN),
      // run đầu của đoạn nội dung thứ hai ("1. Kết quả đào tạo năm 2025: đạt ")
      doc((x) => x.replace(/(<w:r><w:rPr>(?:(?!<\/w:rPr>).)*?)(<\/w:rPr><w:t xml:space="preserve">1\. Kết quả)/, '$1<w:u w:val="single"/>$2')),
    );
    const r = checkNd30Docx(bad);
    expect(codes(r, 'warn')).toContain('GACH_CHAN');
    expect(codes(r)).not.toContain('GACH_CHAN');
  });

  it('không phải .docx → báo lỗi rõ ràng, KHÔNG ném ngoại lệ', () => {
    expect(codes(checkNd30Docx(new Uint8Array([1, 2, 3, 4])))).toEqual(['KHONG_DOC_DUOC']);
    expect(codes(checkNd30Docx(zipSync({ 'a.txt': strToU8('x') })))).toEqual(['KHONG_DOC_DUOC']);
  });

  it('tệp do công cụ khác tạo, không khai báo phông/không có bảng: không sập, chỉ cảnh báo những gì không đo được', () => {
    const minimal =
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:r><w:t>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</w:t></w:r></w:p><w:p><w:r><w:t>Độc lập - Tự do - Hạnh phúc</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Nội dung.</w:t></w:r></w:p></w:body></w:document>';
    const r = checkNd30Docx(zipSync({ 'word/document.xml': strToU8(minimal) }));
    expect(codes(r)).toContain('KE_TIEU_NGU'); // không có đường kẻ nào dưới tiêu ngữ
    expect(codes(r, 'warn')).toEqual(expect.arrayContaining(['FONT'])); // chưa khai báo phông → cảnh báo, không đoán
  });
});

describe('formatNd30Report — đọc được, nêu số đo thật', () => {
  it('tệp đạt: nêu từng đường kẻ kèm tỉ lệ; tệp sai: liệt kê LỖI kèm mã', () => {
    const okTxt = formatNd30Report('a.docx', checkNd30Docx(build(QUYET_DINH)));
    expect(okTxt).toMatch(/ĐẠT/);
    expect(okTxt).toMatch(/Tiêu ngữ: [\d.]+ cm = 100% dòng chữ/);
    expect(okTxt).toMatch(/Tên cơ quan ban hành: [\d.]+ cm = 4\d% dòng chữ/);
    expect(okTxt).toMatch(/Trích yếu: [\d.]+ cm = 4\d% dòng chữ/);
    expect(okTxt).toMatch(/viền đoạn văn/);

    const badTxt = formatNd30Report('b.docx', checkNd30Docx(mutate(build(QUYET_DINH), doc((x) => x.replace(RULE_RE, '')))));
    expect(badTxt).toMatch(/CHƯA ĐẠT/);
    expect(badTxt).toMatch(/✘ \[KE_TIEU_NGU\]/);
    expect(badTxt).toMatch(/KHÔNG thay cho việc đọc lại nội dung/); // nói rõ phạm vi, không tự nhận đã kiểm hết
  });
});

describe('fold', () => {
  it('bỏ dấu, hạ chữ thường, chuẩn gạch ngang', () => {
    expect(fold('Độc lập – Tự do — Hạnh phúc')).toBe('doc lap - tu do - hanh phuc');
    expect(fold('  ĐIỆN   THOẠI ')).toBe('dien thoai');
  });
});
