// Tải bộ kit xem trước Compose Word của locaith.ai (nd30.css + nd30-kit.js) về src/core/compose/kit.generated.ts.
//
// Kit được ĐÓNG GÓI cùng extension / CLI: lúc chạy không tải mã nào từ internet (khung xem trước artifact chặn mạng, và bản Chrome Web Store
// cấm mã tải từ xa). Chạy lại khi GET https://studio-api.locaith.com/api/compose/v1/kit báo `version` mới:
//
//   node scripts/fetch-compose-kit.mjs            # tải bản đang chạy trên locaith.ai
//   node scripts/fetch-compose-kit.mjs --check    # chỉ so phiên bản, thoát mã 1 nếu bản đóng gói đã cũ
//
// Mọi ký tự ngoài ASCII trong tệp sinh ra được viết dạng thoát (\uXXXX) để tệp TS chỉ có ASCII.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src', 'core', 'compose', 'kit.generated.ts');
const KIT = process.env.LOCAITH_COMPOSE_KIT_URL || 'https://studio-api.locaith.com/api/compose/v1/kit';

async function get(url, kind) {
  const res = await fetch(url, { headers: { 'user-agent': 'locaith-agent-build' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return kind === 'json' ? res.json() : res.text();
}

const BACKSLASH = String.fromCharCode(92);
/** Chuỗi JS chỉ gồm ASCII: JSON.stringify rồi thoát mọi đơn vị UTF-16 ngoài 0x20–0x7e. */
function asciiLiteral(s) {
  return JSON.stringify(s).replace(/[^\x20-\x7e]/g, (c) => BACKSLASH + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

const meta = await get(KIT, 'json');
if (!meta || typeof meta.version !== 'string' || typeof meta.css !== 'string' || typeof meta.js !== 'string') throw new Error('Phản hồi /kit không đúng dạng.');

if (process.argv.includes('--check')) {
  const cur = /COMPOSE_KIT_VERSION = '([^']+)'/.exec(readFileSync(out, 'utf8'))?.[1];
  const hash = /COMPOSE_KIT_SOURCE_HASH = '([^']*)'/.exec(readFileSync(out, 'utf8'))?.[1];
  const same = cur === meta.version && (!meta.sourceHash || hash === meta.sourceHash);
  console.log(same ? `Kit đóng gói ${cur} (${hash}) khớp locaith.ai.` : `Kit đóng gói ${cur} (${hash}) KHÁC locaith.ai ${meta.version} (${meta.sourceHash}) — chạy lại không có --check.`);
  process.exitCode = same ? 0 : 1; // (không gọi process.exit: Node trên Windows báo lỗi khi còn kết nối fetch đang đóng)
} else {
const [css, js] = await Promise.all([get(meta.css, 'text'), get(meta.js, 'text')]);
if (!js.includes('LocaithCompose')) throw new Error('nd30-kit.js không có window.LocaithCompose.');

const body = [
  '// TỆP SINH TỰ ĐỘNG bởi scripts/fetch-compose-kit.mjs — đừng sửa tay. Nguồn: ' + KIT,
  '// Bộ kit xem trước Compose Word của locaith.ai (chia trang A4 đúng chỗ Word chia). Đóng gói sẵn: lúc chạy không tải mã từ internet.',
  '/* eslint-disable */',
  `export const COMPOSE_KIT_VERSION = '${meta.version}';`,
  `export const COMPOSE_KIT_SOURCE_HASH = '${String(meta.sourceHash ?? '').replace(/[^A-Za-z0-9]/g, '')}';`,
  `export const COMPOSE_KIT_CSS: string = ${asciiLiteral(css)};`,
  `export const COMPOSE_KIT_JS: string = ${asciiLiteral(js)};`,
  '',
].join('\n');
writeFileSync(out, body);
console.log(`Đã ghi ${path.relative(root, out)}: kit ${meta.version} (${meta.sourceHash}), css ${css.length} ký tự, js ${js.length} ký tự.`);
}
