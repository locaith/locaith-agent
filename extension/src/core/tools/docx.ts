/**
 * Công cụ Word cho VĂN BẢN HÀNH CHÍNH tiếng Việt (Nghị định 30/2020/NĐ-CP): `write_docx_nd30` và `check_docx_nd30`.
 *
 * Vì sao là công cụ chứ không phải đoạn mã mẫu trong kỹ năng: model yếu hơn Claude hay QUÊN hoặc VẼ SAI các đường kẻ ở đầu văn bản
 * (tiêu ngữ, tên cơ quan, trích yếu, địa chỉ cơ quan). Ở đây model chỉ đưa NỘI DUNG; mọi đường kẻ do mã vẽ đúng độ dài, rồi chính tệp
 * vừa sinh được kiểm lại bằng `checkNd30Docx` trước khi báo cho model. Công cụ `check_docx_nd30` kiểm TỆP BẤT KỲ (do model tự viết
 * bằng python-docx, docx-js…) và chỉ rõ chỗ sai.
 *
 * Cả hai là công cụ ẨN: chỉ mở khi kỹ năng `soan-thao-van-ban-nd30` được nạp (frontmatter `unlocks`).
 */

import * as path from 'node:path';
import { buildNd30Docx, isPristineNd30Output, prepareNd30Spec, type RuleReport } from '../docx/nd30';
import { checkNd30Docx, formatNd30Report } from '../docx/nd30Check';
import type { PermissionNeed, ToolContext, ToolDef } from '../engine/types';
import { resolveUserPathReal } from '../fsutil/paths';
import { describePath, differsFromReal, readPermission, writeIsElevated } from './fs';

const MAX_DOCX_BYTES = 25 * 1024 * 1024;

const RULE_VI: Record<RuleReport['role'], string> = {
  tieu_ngu: 'Dưới tiêu ngữ',
  co_quan: 'Dưới tên cơ quan ban hành',
  trich_yeu: 'Dưới trích yếu',
  dia_chi: 'Trên khối địa chỉ cơ quan (ô 13, cuối trang 1)',
};

interface WriteInput {
  path: string;
  org: string;
  parent_org?: string;
  number?: string;
  place_date?: string;
  doc_type?: string;
  subject?: string;
  addressees?: string[];
  body: string[];
  signers?: { title_lines: string[]; name?: string }[];
  recipients?: string[];
  office_address?: string[];
  overwrite?: boolean;
}

interface CheckInput {
  path: string;
}

const isDocx = (p: string): boolean => /\.docx$/i.test(p.trim());

/** Tệp đích đã có? Có thì bản có còn nguyên do bộ sinh này tạo không (được ghi đè không cần hỏi thêm)? */
async function existingState(ctx: ToolContext, abs: string): Promise<'none' | 'ours' | 'foreign'> {
  const st = await ctx.host.stat(abs);
  if (!st) return 'none';
  if (st.isDirectory) return 'foreign';
  try {
    return isPristineNd30Output(await ctx.host.readBytes(abs)) ? 'ours' : 'foreign';
  } catch {
    return 'foreign';
  }
}

function fmtRules(rules: RuleReport[]): string {
  return rules
    .map((r) => {
      const rel = r.ratio !== undefined && r.textCm !== undefined ? ` (= ${Math.round(r.ratio * 100)}% dòng chữ ${r.textCm} cm)` : '';
      return `- ${RULE_VI[r.role]}: ${r.lengthCm} cm${rel}`;
    })
    .join('\n');
}

export const writeDocxNd30Tool: ToolDef<WriteInput> = {
  name: 'write_docx_nd30',
  description:
    'Create a Word (.docx) administrative document laid out EXACTLY per Vietnam Decree 30/2020/NĐ-CP (công văn, quyết định, tờ trình, báo cáo, thông báo, kế hoạch, biên bản, giấy mời…). ' +
    'You give only the CONTENT; the tool builds A4, margins 20/20/30/20 mm, Times New Roman, the 2-column header (agency | national motto), the body, signature block, "Nơi nhận", page numbers from page 2, ' +
    'and DRAWS EVERY REQUIRED RULE LINE at the exact length — under the motto (= text length), under the issuing agency and under the "trích yếu" (1/3–1/2 of the text, centred), above the agency-address block (full width, bottom of page 1) — ' +
    'and NO rule under the "V/v" line of a công văn. Never underline text or draw lines yourself. ' +
    'It auto-fixes small things (UPPERCASE agency/type/signer titles, "Số:" prefix, zero-padded day/month) and reports what it changed, any [placeholders] left, and the measured rule lengths. ' +
    'Leave doc_type empty for a công văn (then use subject "V/v …" and addressees); otherwise doc_type is e.g. "QUYẾT ĐỊNH" with subject "Về việc …". ' +
    'body: one paragraph per element; "## Chương I|QUY ĐỊNH CHUNG" = centred bold heading (| = new line); lines starting "Căn cứ" are italic; "Điều N. Tiêu đề" (title alone on its line) is bold; **bold**, *italic* inline. ' +
    'Do NOT invent legal-document numbers, names or figures: put [bracketed placeholders] instead. Existing .docx files not made by this tool are never overwritten unless overwrite=true.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Output file, must end with .docx (workspace-relative or absolute).' },
      org: { type: 'string', description: 'Issuing agency/organisation, e.g. "Sở Nội vụ" (auto UPPERCASE).' },
      parent_org: { type: 'string', description: 'Parent agency, e.g. "Ủy ban nhân dân tỉnh A" (auto UPPERCASE). Optional.' },
      number: { type: 'string', description: '"Số: 15/QĐ-BNV" (the "Số:" prefix is added if missing). Unknown yet → "[số]/[ký hiệu]".' },
      place_date: { type: 'string', description: '"Hà Nội, ngày 05 tháng 01 năm 2026" (days <10 and months 1–2 get a leading 0; months 3–12 do not).' },
      doc_type: { type: 'string', description: 'Document type in caps, e.g. "QUYẾT ĐỊNH", "TỜ TRÌNH", "BÁO CÁO". EMPTY for a công văn.' },
      subject: { type: 'string', description: '"Về việc …" (with doc_type) or "V/v …" (công văn).' },
      addressees: { type: 'array', items: { type: 'string' }, description: '"Kính gửi" recipients: one → same line; several → one per line.' },
      body: { type: 'array', items: { type: 'string' }, description: 'Content, one paragraph per element (see tool description for the markers).' },
      signers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title_lines: { type: 'array', items: { type: 'string' }, description: 'Authority + position, one per line: ["TM. ỦY BAN NHÂN DÂN", "CHỦ TỊCH"].' },
            name: { type: 'string', description: 'Full name without academic title. Unknown → omit (shows "[Họ và tên]").' },
          },
          required: ['title_lines'],
        },
        description: 'One or more signers.',
      },
      recipients: { type: 'array', items: { type: 'string' }, description: '"Nơi nhận" entries without the leading "-"; the last should be "Lưu: VT, <unit> (<copies>)".' },
      office_address: { type: 'array', items: { type: 'string' }, description: 'Agency address / email / website / phone lines (ô 13), shown under a full-width rule at the bottom of page 1. Optional.' },
      overwrite: { type: 'boolean', description: 'Only true when the user explicitly wants to replace an existing .docx that this tool did not create.' },
    },
    required: ['path', 'org', 'body'],
  },
  risk: 'write',
  concurrencySafe: false,
  hidden: true, // mở bằng kỹ năng soan-thao-van-ban-nd30
  verifies: true, // tự kiểm lại chính tệp vừa ghi bằng checkNd30Docx và nêu kết quả trong chính lượt gọi
  async validate(input, ctx) {
    if (typeof input.path !== 'string' || !isDocx(input.path)) return '`path` phải là tên tệp kết thúc bằng .docx (ví dụ "van-ban/cong-van-so-15.docx").';
    if (!ctx.host.writeBytes) return 'Môi trường này không ghi được tệp nhị phân (không có hệ tệp), nên không tạo được .docx. Hãy đưa toàn văn trong chat theo thể thức.';
    const prepared = prepareNd30Spec(input);
    if (typeof prepared === 'string') return prepared;
    const r = await resolveUserPathReal(ctx.host, input.path);
    const state = await existingState(ctx, r.abs);
    if (state === 'foreign' && input.overwrite !== true) {
      return `Tệp "${r.rel}" đã có và KHÔNG phải do công cụ này tạo (hoặc đã được sửa tay) — sẽ không ghi đè khi chưa được phép. Chọn tên khác (ví dụ thêm hậu tố "-moi"), hoặc đặt overwrite=true nếu người dùng muốn thay thế tệp đó.`;
    }
    return null;
  },
  async permission(input, ctx): Promise<PermissionNeed | null> {
    const r = await resolveUserPathReal(ctx.host, input.path);
    const state = await existingState(ctx, r.abs);
    const what = [input.doc_type?.trim() || 'CÔNG VĂN', input.subject?.trim()].filter(Boolean).join(' — ');
    const extra = differsFromReal(r) || r.suspicious ? `\n${describePath(r)}` : '';
    return {
      kind: state === 'none' ? 'create' : 'edit',
      title: `${state === 'none' ? 'Tạo' : 'Ghi đè'} ${r.rel}?`,
      detail: `Văn bản hành chính theo Nghị định 30/2020: ${what}${extra}`,
      sessionKey: 'edit',
      sessionLabel: 'Cho phép mọi chỉnh sửa tệp trong phiên này',
      elevated: writeIsElevated(r),
    };
  },
  async execute(input, ctx) {
    const prepared = prepareNd30Spec(input);
    if (typeof prepared === 'string') return { content: prepared, isError: true };
    if (!ctx.host.writeBytes) return { content: 'Môi trường này không ghi được tệp nhị phân.', isError: true };
    const r = await resolveUserPathReal(ctx.host, input.path);
    const built = buildNd30Docx(prepared);
    await ctx.host.writeBytes(r.abs, built.bytes);

    // Kiểm lại chính tệp vừa ghi: nếu bộ sinh có lỗi (hoặc thể thức đổi), model/người dùng biết ngay thay vì tin mù.
    const self = checkNd30Docx(built.bytes);
    const lines: string[] = [];
    lines.push(`Đã tạo ${r.rel} (${(built.bytes.length / 1024).toFixed(1)} KB): A4, lề 20/20/30/20 mm, Times New Roman, ${built.isCongVan ? 'công văn' : `văn bản có tên loại (${prepared.spec.doc_type})`}.`);
    lines.push('Đường kẻ do công cụ vẽ (viền đoạn văn, KHÔNG phải chữ gạch chân):');
    lines.push(fmtRules(built.rules));
    if (built.isCongVan) lines.push('- Dòng "V/v": không có đường kẻ (đúng thể thức công văn).');
    if (!built.rules.some((x) => x.role === 'dia_chi')) lines.push('- Khối địa chỉ cơ quan (ô 13): chưa có (không đưa office_address) — nếu cần, truyền office_address.');
    lines.push(self.ok ? 'Tự kiểm lại tệp vừa tạo: ĐẠT, không lỗi thể thức.' : `Tự kiểm lại tệp vừa tạo: ${self.items.filter((i) => i.severity === 'error').length} LỖI — báo người dùng:\n${formatNd30Report(path.basename(r.rel), self)}`);
    if (built.notes.length > 0) lines.push(`Đã tự chuẩn hoá: ${built.notes.join(' ')}`);
    if (built.warnings.length > 0) lines.push(`Cần xem lại: ${built.warnings.join(' ')}`);
    if (built.placeholders.length > 0) lines.push(`Còn để trống (đưa vào "Cần điền/kiểm tra" khi báo người dùng): ${built.placeholders.join(' · ')}`);
    lines.push('Việc còn lại là của người dùng: ký tên, đóng dấu, và điền số/ngày chính thức. Phụ lục, bảng biểu, dấu độ khẩn/độ mật: thêm tay trong Word.');
    return {
      content: lines.join('\n'),
      summary: self.ok ? `${built.rules.length} đường kẻ · đạt` : `${self.items.filter((i) => i.severity === 'error').length} lỗi thể thức`,
      isError: false,
    };
  },
};

export const checkDocxNd30Tool: ToolDef<CheckInput> = {
  name: 'check_docx_nd30',
  description:
    'Inspect ANY .docx (made by this tool, python-docx, docx-js, Word…) against the Vietnam Decree 30/2020/NĐ-CP layout and report what is wrong — especially the horizontal rules / underlines at the top of the document: ' +
    'rule under the motto must equal the text length; under the issuing agency and under the "trích yếu" it must be 1/3–1/2 of the text, centred (NOT the whole text underlined); NO rule under "V/v" of a công văn; ' +
    'a full-width rule above the agency-address block. It also checks A4, margins, Times New Roman and that the page number is hidden on page 1. ' +
    'Run it on every Word file you produce for such a document before telling the user it is done, and fix what it reports.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: '.docx file to inspect (workspace-relative or absolute).' } },
    required: ['path'],
  },
  risk: 'read',
  concurrencySafe: true,
  hidden: true, // mở bằng kỹ năng soan-thao-van-ban-nd30
  verifies: true, // đo thật trên tệp: trả ĐẠT / CHƯA ĐẠT kèm số đo
  validate(input) {
    return typeof input.path === 'string' && isDocx(input.path) ? null : '`path` phải là tệp .docx.';
  },
  async permission(input, ctx) {
    return readPermission(await resolveUserPathReal(ctx.host, input.path));
  },
  async execute(input, ctx) {
    const r = await resolveUserPathReal(ctx.host, input.path);
    const st = await ctx.host.stat(r.abs);
    if (!st || !st.isFile) return { content: `Không thấy tệp ${r.rel}. Kiểm tra đường dẫn (tệp .docx phải tồn tại).`, isError: true };
    if (st.size > MAX_DOCX_BYTES) return { content: `Tệp ${r.rel} nặng ${(st.size / 1048576).toFixed(1)} MB, vượt trần ${MAX_DOCX_BYTES / 1048576} MB của bộ kiểm.`, isError: true };
    const report = checkNd30Docx(await ctx.host.readBytes(r.abs));
    const errors = report.items.filter((i) => i.severity === 'error').length;
    return {
      content: formatNd30Report(path.basename(r.rel), report),
      summary: report.ok ? 'đạt' : `${errors} lỗi`,
      // Báo không đạt KHÔNG phải lỗi công cụ: công cụ đã chạy đúng và trả kết quả kiểm.
      isError: false,
    };
  },
};

export const docxTools = [writeDocxNd30Tool, checkDocxNd30Tool] as const;
