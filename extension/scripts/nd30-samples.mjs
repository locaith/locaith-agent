// Dựng các tệp .docx mẫu để cho Word THẬT vẽ ra ảnh (xem scripts/nd30-word-render.ps1):
//   node scripts/nd30-samples.mjs <thư-mục-đích>
// Gồm bản ĐÚNG do bộ sinh tạo, và các bản SAI mô phỏng đúng lỗi model khác hay mắc (gạch chân cả dòng, quên đường kẻ).
import { build } from 'esbuild';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'nd30-samples'));
fs.mkdirSync(outDir, { recursive: true });

const bundle = path.join(root, '.nd30-samples.cjs');
await build({
  stdin: {
    contents: `
      import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
      import { buildNd30Docx, prepareNd30Spec } from './src/core/docx/nd30';
      import { checkNd30Docx, formatNd30Report } from './src/core/docx/nd30Check';
      import { CONG_VAN, QUYET_DINH } from './test/docx/fixtures';
      import fs from 'node:fs';
      import path from 'node:path';

      const out = ${JSON.stringify(outDir)};
      const mk = (spec) => { const p = prepareNd30Spec(spec); if (typeof p === 'string') throw new Error(p); return buildNd30Docx(p, { now: new Date(Date.UTC(2026, 11, 7)) }).bytes; };
      const mutate = (bytes, fn) => { const f = unzipSync(bytes); const o = {}; for (const [n, d] of Object.entries(f)) o[n] = /\\.xml$/.test(n) ? strToU8(fn(n, strFromU8(d))) : d; return zipSync(o); };
      const RULE = /<w:p><w:pPr><w:pBdr><w:bottom w:val="single"[^]*?<\\/w:p>/g;
      const doc = (fn) => (n, x) => (n === 'word/document.xml' ? fn(x) : x);

      // Ca khó: tên cơ quan dài (phải ngắt dòng), trích yếu dài, hai người ký, "Điều" vừa tiêu đề vừa câu có nội dung, chữ **đậm**
      const DAI = {
        ...QUYET_DINH,
        org: 'Sở Giáo dục và Đào tạo',
        number: '87/QĐ-SGDĐT',
        subject: 'Về việc ban hành Quy chế phối hợp giữa các cơ quan trên địa bàn tỉnh trong công tác quản lý nhà nước về đào tạo, bồi dưỡng cán bộ, công chức giai đoạn 2026–2030',
        body: [
          '## GIÁM ĐỐC SỞ GIÁO DỤC VÀ ĐÀO TẠO',
          'Căn cứ Luật Tổ chức chính quyền địa phương [số, ngày — cần bổ sung];',
          'Theo đề nghị của Chánh Văn phòng Sở.',
          '## QUYẾT ĐỊNH:',
          'Điều 1. Ban hành kèm theo Quyết định này Quy chế phối hợp, kết quả đạt **92%** kế hoạch năm 2025.',
          'Điều 2. Hiệu lực thi hành',
          'Quyết định này có hiệu lực kể từ ngày ký.',
        ],
        signers: [
          { title_lines: ['TM. Ban chấp hành', 'Chủ tịch'], name: 'Trần Thị B' },
          { title_lines: ['Giám đốc'], name: 'Nguyễn Văn A' },
        ],
      };
      const files = {
        '1-cong-van-DUNG': mk(CONG_VAN),
        '2-quyet-dinh-DUNG': mk(QUYET_DINH),
        '5-quyet-dinh-ten-dai-DUNG': mk(DAI),
        // Lỗi kiểu ChatGPT/Gemini: bỏ đường kẻ, gạch chân CẢ DÒNG tên cơ quan và tiêu ngữ
        '3-quyet-dinh-SAI-gach-chan-ca-dong': mutate(mk(QUYET_DINH), doc((x) =>
          x.replace(RULE, '').replace(/(<w:r><w:rPr>(?:(?!<\\/w:rPr>).)*?)(<\\/w:rPr><w:t xml:space="preserve">(?:SỞ NỘI VỤ|Độc lập - Tự do - Hạnh phúc|Về việc [^<]*)<\\/w:t>)/g, '$1<w:u w:val="single"/>$2'))),
        // Lỗi kiểu "quên": không có đường kẻ nào
        '4-quyet-dinh-SAI-quen-duong-ke': mutate(mk(QUYET_DINH), doc((x) => x.replace(RULE, ''))),
      };
      for (const [name, bytes] of Object.entries(files)) {
        fs.writeFileSync(path.join(out, name + '.docx'), bytes);
        const rep = checkNd30Docx(bytes);
        fs.writeFileSync(path.join(out, name + '.check.txt'), formatNd30Report(name + '.docx', rep), 'utf8');
        console.log(name + ': ' + (rep.ok ? 'ĐẠT' : 'CHƯA ĐẠT (' + rep.items.filter((i) => i.severity === 'error').length + ' lỗi)'));
      }
    `,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  logLevel: 'error',
});
try {
  require(bundle);
} finally {
  fs.rmSync(bundle, { force: true });
}
