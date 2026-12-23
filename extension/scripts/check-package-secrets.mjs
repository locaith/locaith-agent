// Kiểm gói trước khi phát hành: không được có chuỗi trông như khoá bí mật, kể cả trong các .zip lồng bên trong (market/skills.zip).
//   node scripts/check-package-secrets.mjs                 → kiểm locaith-agent-<version>.vsix vừa đóng (npm run package gọi sẵn)
//   node scripts/check-package-secrets.mjs <a.vsix> [b.zip …]
// Có chỗ khớp → in «đường dẫn:dòng luật …4 ký tự cuối» rồi thoát mã 1. Lý do và danh sách luật: scripts/secret-scan.mjs.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { scanZipEntries } from './secret-scan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function checkPackage(file) {
  return scanZipEntries(unzipSync(new Uint8Array(readFileSync(file))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let files = process.argv.slice(2);
  if (!files.length) {
    const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    files = [path.join(root, `locaith-agent-${version}.vsix`)];
  }
  let bad = 0;
  for (const f of files) {
    if (!existsSync(f)) {
      console.error(`Không thấy ${f}`);
      process.exit(2);
    }
    const hits = checkPackage(f);
    if (!hits.length) {
      console.log(`${path.basename(f)}: không có chuỗi trông như khoá bí mật.`);
      continue;
    }
    bad += hits.length;
    console.error(`${path.basename(f)}: ${hits.length} chỗ trông như khoá bí mật — Marketplace sẽ không duyệt bản này:`);
    for (const h of hits) console.error(`  ${h.path}:${h.line}  ${h.rule}  …${h.tail}`);
  }
  process.exit(bad ? 1 : 0);
}
