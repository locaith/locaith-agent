import { buildNd30Docx, prepareNd30Spec, type Nd30Result, type Nd30Spec } from '../../src/core/docx/nd30';

/** Giờ cố định để mọi lần dựng ra đúng từng byte. */
export const NOW = new Date(Date.UTC(2026, 11, 7, 3, 0, 0));

/** Kiểm tra XML đúng cú pháp: thẻ cân đối, không có "<" hay "&" trần trong chữ. Đủ để bắt lỗi thoát ký tự và thẻ thiếu. */
export function assertWellFormed(name: string, xml: string): void {
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const text = body.slice(last, m.index);
    if (text.includes('<')) throw new Error(`${name}: có "<" trần gần vị trí ${m.index}: ${text.slice(0, 60)}`);
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(text)) throw new Error(`${name}: có "&" trần trong chữ: ${text.slice(0, 60)}`);
    if (m[1]) {
      const top = stack.pop();
      if (top !== m[2]) throw new Error(`${name}: thẻ đóng </${m[2]}> không khớp thẻ mở <${top}>`);
    } else if (!m[4]) stack.push(m[2]);
    last = re.lastIndex;
  }
  if (body.slice(last).trim() !== '') throw new Error(`${name}: còn chữ ngoài thẻ gốc: ${body.slice(last, last + 60)}`);
  if (stack.length) throw new Error(`${name}: thẻ chưa đóng: ${stack.join(' > ')}`);
}

export const CONG_VAN: Nd30Spec = {
  parent_org: 'Ủy ban nhân dân tỉnh Sơn La',
  org: 'Sở Nội vụ',
  number: '05/SNV-VP',
  place_date: 'Sơn La, ngày 5 tháng 1 năm 2026',
  subject: 'Về việc đề xuất kế hoạch đào tạo cán bộ năm 2026',
  addressees: ['Ủy ban nhân dân tỉnh Sơn La'],
  body: [
    'Thực hiện chỉ đạo của Ủy ban nhân dân tỉnh tại Văn bản số [số văn bản — cần bổ sung], Sở Nội vụ báo cáo như sau:',
    '1. Kết quả đào tạo năm 2025: đạt **92%** kế hoạch.',
    'Sở Nội vụ kính đề nghị Ủy ban nhân dân tỉnh xem xét, quyết định. Trân trọng./.',
  ],
  signers: [{ title_lines: ['Giám đốc'], name: 'Nguyễn Văn A' }],
  recipients: ['Như trên', 'Lưu: VT, HC (2)'],
  office_address: ['Địa chỉ: Số 1 đường Chu Văn Thịnh, thành phố Sơn La', 'Điện thoại: 0212 3xxx xxx · Email: snv@sonla.gov.vn · Website: snv.sonla.gov.vn'],
};

export const QUYET_DINH: Nd30Spec = {
  parent_org: 'Ủy ban nhân dân tỉnh Sơn La',
  org: 'Sở Nội vụ',
  number: 'Số: 15/QĐ-SNV',
  place_date: 'Sơn La, ngày 12 tháng 3 năm 2026',
  doc_type: 'Quyết định',
  subject: 'Về việc ban hành Quy chế làm việc của cơ quan',
  body: [
    '## GIÁM ĐỐC SỞ NỘI VỤ',
    'Căn cứ Luật Tổ chức chính quyền địa phương [số, ngày — cần bổ sung];',
    'Theo đề nghị của Chánh Văn phòng Sở.',
    '## QUYẾT ĐỊNH:',
    'Điều 1. Ban hành kèm theo Quyết định này Quy chế làm việc của cơ quan.',
    'Quyết định này có hiệu lực kể từ ngày ký.',
  ],
  signers: [{ title_lines: ['Giám đốc'], name: 'Nguyễn Văn A' }],
  recipients: ['Như Điều 2', 'Lưu: VT, HC (2)'],
};

/** Chuẩn hoá + dựng; ném lỗi nếu thiếu dữ liệu bắt buộc. */
export function buildFull(raw: Nd30Spec): Nd30Result {
  const p = prepareNd30Spec(raw);
  if (typeof p === 'string') throw new Error(p);
  return buildNd30Docx(p, { now: NOW });
}

export const buildBytes = (raw: Nd30Spec): Uint8Array => buildFull(raw).bytes;
