// Dựng Chợ kỹ năng đóng gói sẵn từ thư mục nguồn kỹ năng.
//   node scripts/fetch-market-sources.mjs --dest <thư mục nguồn>   (0.7.43: tải các kho mã nguồn mở + sinh _index/skills-manifest.csv)
//   node scripts/build-market.mjs --src <thư mục nguồn>            (hoặc đặt biến môi trường LOCAITH_SKILLS_SRC; không có đường dẫn mặc định)
// Kết quả: market/index.json, market/skills.zip (mỗi kỹ năng một thư mục <id>/…), market/licenses/<repo>/LICENSE, market/NOTICE.md.
//
// Bộ lọc (để phân phối công khai trên Marketplace):
//   • chỉ lấy kỹ năng có giấy phép cho phép phân phối lại (MIT, Apache-2.0, BSD, ISC, MPL-2.0, Unlicense, CC0);
//     giấy phép của chính kỹ năng (frontmatter) thắng; frontmatter chỉ trỏ sang tệp («Complete terms in LICENSE.txt») thì đọc tệp LICENSE của
//     chính kỹ năng (0.7.43: các kỹ năng Apache-2.0 của anthropics/skills nay được nhận, bản quyền riêng vẫn bị loại); không có thì lấy giấy phép của repo;
//   • loại kỹ năng "proprietary / xem LICENSE.txt / (A)GPL / phi thương mại";
//   • loại ~830 wrapper tự sinh của Composio ("Automate X tasks via Rube MCP") — không phải kỹ năng thật;
//   • chỉ chép tệp văn bản ≤150 KB (SKILL.md, tài liệu, script nhỏ, LICENSE), tối đa 600 KB mỗi kỹ năng; bỏ ảnh/PDF/font/nhị phân;
//   • (0.7.45) bỏ tệp có chuỗi trông như khoá bí mật (secret-scan.mjs; khớp ở SKILL.md thì bỏ cả kỹ năng): Marketplace quét cả bên trong
//     skills.zip và không duyệt cả bản nếu thấy — 0.7.43/0.7.44 bị chặn vì SAS giả trong một tệp test của kỹ năng.
import { zipSync, strToU8 } from 'fflate';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSecrets, looksBinary } from './secret-scan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PERMISSIVE = /(^|[^a-z])(mit|apache|bsd|isc|mpl|unlicense|cc0|0bsd|zlib)([^a-z]|$)/i;
const RESTRICTED = /proprietary|all rights reserved|agpl|gpl|non-?commercial|cc-by-nc|unlicensed/i;
/** Frontmatter không ghi tên giấy phép mà trỏ sang tệp: phải đọc tệp đó. */
const DEFERS = /complete terms in|see license|license\.(txt|md)|license file/i;
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.toml', '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.sh', '.ps1', '.bat', '.html', '.css', '.csv', '.xml', '.sql', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.cs', '.php', '.ini', '.cfg', '.tex', '.rst', '.tf', '.dockerfile']);
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', 'dist', 'build', '.venv', 'venv', '.next', 'coverage', '.idea', '.vscode']);
const MAX_FILE = 150 * 1024;
const MAX_SKILL = 600 * 1024;
const GROUP = { 'official-anthropic': 'anthropic', 'official-vendors': 'vendor', community: 'community' };
const GROUP_RANK = { anthropic: 0, vendor: 1, community: 2 };

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length >= head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const repoLicCache = new Map();
/** Giấy phép đọc từ tệp LICENSE/COPYING trong `repoDir` (gốc kho, hoặc thư mục của một kỹ năng). Không có tệp → file = null. */
function repoLicense(repoDir) {
  if (repoLicCache.has(repoDir)) return repoLicCache.get(repoDir);
  let label = 'unknown';
  let file = null;
  for (const n of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'COPYING', 'license', 'License.txt']) {
    const p = path.join(repoDir, n);
    if (existsSync(p) && statSync(p).isFile()) { file = p; break; }
  }
  if (file) label = classifyLicenseText(readFileSync(file, 'utf8'));
  const v = { label, file, ok: PERMISSIVE.test(label) };
  repoLicCache.set(repoDir, v);
  return v;
}

/** Tên giấy phép từ nội dung tệp LICENSE (thuần tuý, test được). Không nhận ra → 'unknown'; bản quyền riêng không cấp quyền → 'proprietary'. */
export function classifyLicenseText(text) {
  let label = 'unknown';
  {
    const t = String(text ?? '').slice(0, 6000);
    // (0.7.43) Nhận diện theo TIÊU ĐỀ trước: văn bản MPL-2.0 nhắc tới «GNU Affero General Public License» ở mục 3.3 nên cách dò cũ
    // (tìm chữ GNU trước) xếp nhầm cả kho MPL-2.0 (hashicorp/agent-skills) vào AGPL và bỏ 13/20 kỹ năng.
    const head = t.slice(0, 600);
    const grants = /Permission is hereby granted|Licensed under the Apache License|Redistribution and use|Permission to use, copy, modify/i.test(t);
    if (/Mozilla Public License/i.test(head)) label = 'MPL-2.0';
    else if (/Apache License/i.test(head)) label = 'Apache-2.0';
    else if (/GNU AFFERO/i.test(head)) label = 'AGPL-3.0';
    else if (/GNU (GENERAL|LESSER) PUBLIC/i.test(head)) label = 'GPL';
    else if (/all rights reserved|proprietary/i.test(t) && !grants) label = 'proprietary';
    else if (/Permission is hereby granted, free of charge|MIT License/i.test(t)) label = 'MIT';
    else if (/ISC License|Permission to use, copy, modify, and\/or distribute/i.test(t)) label = 'ISC';
    else if (/BSD/i.test(t) && /Redistribution and use/i.test(t)) label = 'BSD';
    else if (/This is free and unencumbered software/i.test(t)) label = 'Unlicense';
    else if (/Apache License/i.test(t) && /Version 2\.0/i.test(t)) label = 'Apache-2.0';
    else if (/Mozilla Public License/i.test(t)) label = 'MPL-2.0';
    else if (/GNU AFFERO/i.test(t)) label = 'AGPL-3.0';
    else if (/GNU GENERAL PUBLIC|GNU LESSER/i.test(t)) label = 'GPL';
  }
  return label;
}

/**
 * Quyết định giấy phép của một kỹ năng (thuần tuý, test được). `own` = trường license trong frontmatter; `skillLic` = tệp giấy phép gần nhất
 * phía trên SKILL.md (thư mục kỹ năng hoặc thư mục cha, trước gốc kho); `repo` = tệp ở gốc kho. Kết quả: `{ license }` hoặc `{ skip }`.
 */
export function decideLicense(own, skillLic, repo) {
  own = String(own ?? '').trim();
  if (own && RESTRICTED.test(own)) return { skip: 'restricted' };
  if (own && DEFERS.test(own)) {
    // «Complete terms in LICENSE.txt»: giấy phép là nội dung tệp của chính kỹ năng (không có thì tệp của kho).
    const lic = skillLic.file ? skillLic : repo;
    if (!lic.file) return { skip: 'unlicensed' };
    return lic.ok ? { license: lic.label } : { skip: 'restricted' };
  }
  if (own && PERMISSIVE.test(own)) return { license: own.match(PERMISSIVE)[2].toUpperCase().replace('APACHE', 'Apache-2.0').replace('MPL', 'MPL-2.0') };
  // Kỹ năng (hoặc plugin chứa nó) có tệp giấy phép riêng: tệp đó thắng giấy phép của kho (kể cả khi nó hạn chế hơn).
  if (skillLic.file) return skillLic.ok ? { license: skillLic.label } : { skip: 'restricted' };
  if (repo.ok) return { license: repo.label };
  return { skip: 'unlicensed' };
}

function collectFiles(skillDir) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        if (existsSync(path.join(abs, 'SKILL.md'))) continue; // kỹ năng lồng nhau: tự nó là một mục riêng
        walk(abs, r);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        const isLicense = /^(license|licence|copying|notice)(\.|$)/i.test(e.name);
        if (!isLicense && !TEXT_EXT.has(ext) && e.name !== 'Dockerfile') continue;
        const size = statSync(abs).size;
        if (size > MAX_FILE || size === 0) continue;
        out.push({ abs, rel: r, size, pri: r === 'SKILL.md' ? 0 : isLicense ? 1 : /\.md$/i.test(r) ? 2 : 3 });
      }
    }
  };
  walk(skillDir, '');
  out.sort((a, b) => a.pri - b.pri || a.size - b.size);
  const keep = [];
  let total = 0;
  for (const f of out) {
    if (f.pri > 0 && total + f.size > MAX_SKILL) continue;
    keep.push(f);
    total += f.size;
  }
  return { keep, total };
}

/**
 * (0.7.45) Tách các tệp trông như chứa khoá bí mật ra khỏi danh sách đóng gói của một kỹ năng (thuần tuý trừ `read`, test được).
 * `read(f)` trả bytes của tệp. Khớp ở SKILL.md → `dropSkill` (bỏ cả kỹ năng: không sửa nội dung của người khác).
 */
export function dropSecretFiles(keep, read) {
  const clean = [];
  const flagged = [];
  for (const f of keep) {
    const bytes = read(f);
    const hits = looksBinary(bytes) ? [] : findSecrets(Buffer.from(bytes).toString('utf8'));
    if (hits.length) flagged.push({ rel: f.rel, rules: [...new Set(hits.map((h) => h.rule))] });
    else clean.push(f);
  }
  return { clean, flagged, dropSkill: flagged.some((f) => f.rel === 'SKILL.md') };
}

const slug =(s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 100);

// ── chạy ───────────────────────────────────────────────────────────────────────
export function main(args = process.argv.slice(2)) {
const argSrc = args.indexOf('--src') >= 0 ? args[args.indexOf('--src') + 1] : undefined;
// Nguồn kỹ năng nằm ngoài kho này: không có đường dẫn mặc định — phải nói rõ (0.7.43: tải bằng scripts/fetch-market-sources.mjs).
const srcInput = argSrc ?? process.env.LOCAITH_SKILLS_SRC;
if (!srcInput) {
  console.error('Thiếu thư mục nguồn kỹ năng.\nDùng: node scripts/build-market.mjs --src <thư mục nguồn> (tải nguồn bằng scripts/fetch-market-sources.mjs)\nhoặc đặt biến môi trường LOCAITH_SKILLS_SRC.');
  process.exit(2);
}
const SRC = path.resolve(srcInput);
const OUT = path.join(root, 'market');
const manifestPath = path.join(SRC, '_index', 'skills-manifest.csv');
if (!existsSync(manifestPath)) throw new Error(`Không thấy ${manifestPath}. Dùng --src <thư mục AI-Skills>.`);
const rows = parseCsv(readFileSync(manifestPath, 'utf8'));
console.log(`Manifest: ${rows.length} dòng từ ${SRC}`);

const stats = { total: rows.length, noDir: 0, composio: 0, restricted: 0, unlicensed: 0, noLicenseText: 0, dup: 0, secretSkills: 0, secretFiles: 0, ok: 0 };
const secretDropped = [];
const picked = [];
for (const r of rows) {
  const parts = r.DuongDan.split(/[\\/]/);
  const skillDir = path.join(SRC, ...parts.slice(0, -1));
  if (!existsSync(path.join(skillDir, 'SKILL.md'))) { stats.noDir++; continue; }
  const desc = String(r.MoTa ?? '').replace(/\s+/g, ' ').trim();
  if (r.Repo === 'awesome-claude-skills-composio' && /Rube MCP|\(Composio\)/i.test(desc)) { stats.composio++; continue; }
  const repoDir = path.join(SRC, parts[0], parts[1]);
  const repo = repoLicense(repoDir);
  // Giấy phép gần nhất phía trên SKILL.md: thư mục kỹ năng, rồi các thư mục cha (một plugin trong kho có thể mang giấy phép riêng), dừng trước gốc kho.
  let skillLic = { file: null, ok: false, label: 'unknown' };
  for (let d = skillDir; d !== repoDir && d.startsWith(repoDir + path.sep); d = path.dirname(d)) {
    const l = repoLicense(d);
    if (l.file) { skillLic = l; break; }
  }
  const decided = decideLicense(r.License, skillLic, repo);
  if (decided.skip) { stats[decided.skip]++; continue; }
  const license = decided.license;
  // MIT/Apache/BSD yêu cầu đi kèm văn bản giấy phép khi phân phối lại: không có tệp LICENSE (ở repo, thư mục cha hoặc thư mục kỹ năng) thì không đóng gói.
  const hasLicenseText = !!repo.file || !!skillLic.file;
  if (!hasLicenseText) { stats.noLicenseText++; continue; }
  const id = slug(r.Ten || parts[parts.length - 2]);
  if (!id) continue;
  // Giấy phép nằm ở thư mục CHA (không phải thư mục kỹ năng, không phải gốc kho đã chép vào market/licenses/): chép kèm vào gói của kỹ năng.
  const extraLicense = skillLic.file && path.dirname(skillLic.file) !== skillDir ? skillLic.file : null;
  picked.push({ id, name: id, description: desc.slice(0, 300), group: GROUP[parts[0]] ?? 'community', repo: r.Repo || parts[1], license, skillDir, repoDir, extraLicense });
}
picked.sort((a, b) => GROUP_RANK[a.group] - GROUP_RANK[b.group] || a.repo.localeCompare(b.repo) || a.id.localeCompare(b.id));
const seen = new Set();
const finalList = [];
for (const p of picked) {
  if (seen.has(p.id)) { stats.dup++; continue; }
  seen.add(p.id);
  finalList.push(p);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const zipEntries = {};
const index = [];
const reposUsed = new Map();
for (const p of finalList) {
  const collected = collectFiles(p.skillDir);
  if (!collected.keep.some((f) => f.rel === 'SKILL.md')) continue;
  const { clean: keep, flagged, dropSkill } = dropSecretFiles(collected.keep, (f) => readFileSync(f.abs));
  for (const f of flagged) secretDropped.push(`${p.id}/${f.rel} (${f.rules.join(', ')})${dropSkill ? ' → bỏ cả kỹ năng' : ''}`);
  if (dropSkill) { stats.secretSkills++; continue; }
  stats.secretFiles += flagged.length;
  const total = keep.reduce((n, f) => n + f.size, 0);
  for (const f of keep) zipEntries[`${p.id}/${f.rel}`] = [new Uint8Array(readFileSync(f.abs)), { level: 9, mtime: new Date('2026-01-01T00:00:00Z') }];
  if (p.extraLicense && !keep.some((f) => /^(license|licence|copying)(\.|$)/i.test(f.rel))) {
    zipEntries[`${p.id}/LICENSE`] = [new Uint8Array(readFileSync(p.extraLicense)), { level: 9, mtime: new Date('2026-01-01T00:00:00Z') }];
  }
  index.push({ id: p.id, name: p.name, description: p.description, group: p.group, repo: p.repo, license: p.license, files: keep.length, bytes: total });
  const u = reposUsed.get(p.repo) ?? { count: 0, license: p.license, file: repoLicense(p.repoDir).file };
  u.count++;
  reposUsed.set(p.repo, u);
  stats.ok++;
}
writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
writeFileSync(path.join(OUT, 'skills.zip'), zipSync(zipEntries, { level: 9 }));

// (0.7.43) Nguồn chính xác của từng kho (địa chỉ + commit) do fetch-market-sources.mjs ghi lại.
const srcInfo = new Map();
try {
  const j = JSON.parse(readFileSync(path.join(SRC, '_index', 'sources.json'), 'utf8'));
  for (const x of j.sources ?? []) srcInfo.set(x.dir, x);
} catch {
  /* nguồn cũ không có sources.json */
}
const notice = ['# Kỹ năng trong Chợ — nguồn và giấy phép', '', 'Các kỹ năng đóng gói sẵn được tổng hợp từ các kho mã nguồn mở dưới đây. Mỗi kỹ năng giữ nguyên giấy phép của nơi nó đến;', 'bản sao giấy phép của từng kho nằm ở `market/licenses/<kho>/`, và tệp LICENSE/NOTICE riêng của kỹ năng (nếu có) nằm cùng thư mục kỹ năng.', '', '| Kho | Nguồn | Giấy phép | Số kỹ năng |', '| --- | --- | --- | ---: |'];
for (const [repo, u] of [...reposUsed].sort((a, b) => a[0].localeCompare(b[0]))) {
  const si = srcInfo.get(repo);
  const where = si ? `[${si.repo}@${String(si.commit).slice(0, 7)}](${si.url}/tree/${si.commit})` : '—';
  notice.push(`| ${repo} | ${where} | ${u.license} | ${u.count} |`);
  if (u.file) {
    const dir = path.join(OUT, 'licenses', repo);
    mkdirSync(dir, { recursive: true });
    copyFileSync(u.file, path.join(dir, 'LICENSE'));
  }
}
writeFileSync(path.join(OUT, 'NOTICE.md'), `${notice.join('\n')}\n`);

if (secretDropped.length) console.log(`Không đóng gói vì trông như khoá bí mật (${secretDropped.length}):\n  ${secretDropped.join('\n  ')}`);
const zipSize = statSync(path.join(OUT, 'skills.zip')).size;
console.log(JSON.stringify({ ...stats, packaged: index.length, zipMB: +(zipSize / 1048576).toFixed(2), indexKB: +(statSync(path.join(OUT, 'index.json')).size / 1024).toFixed(0), repos: reposUsed.size }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
