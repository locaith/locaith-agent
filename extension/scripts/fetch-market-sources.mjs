// Tải các kho kỹ năng mã nguồn mở làm nguồn cho Chợ kỹ năng, rồi sinh `_index/skills-manifest.csv` + `_index/sources.json` cho build-market.mjs.
//   node scripts/fetch-market-sources.mjs --dest <thư mục nguồn>  [--only dirA,dirB]  [--offline]
//   node scripts/build-market.mjs --src <cùng thư mục>
//
// (0.7.43) Trước đây nguồn là một bộ sưu tập dựng tay nằm trên ổ của một máy (03/11/2026, không tái tạo được). Giờ danh sách kho nằm ngay đây
// (SOURCES) nên ai cũng dựng lại được, và NOTICE.md ghi rõ kho + commit của từng nguồn.
//
// Cách tải: clone NÔNG (--depth 1), KHÔNG tải nội dung tệp (--filter=blob:none), không checkout; đọc cây thư mục để tìm các SKILL.md rồi chỉ
// checkout đúng thư mục của từng kỹ năng + tệp giấy phép ở gốc (sparse checkout). Kho rất lớn (ảnh, video, lịch sử dài) vẫn chỉ tốn vài MB.
// Không chạy bất cứ thứ gì trong kho đã tải: chỉ đọc tệp. Mỗi kho nằm trong thư mục riêng <dest>/<nhóm>/<tên>.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Nhóm: `official-anthropic` (Anthropic), `official-vendors` (kho chính thức của chính hãng), `community` (cộng đồng).
 * `dir` là tên kho hiện trong Chợ và NOTICE.md — giữ nguyên tên cũ cho 18 kho có từ 03/11/2026 để id kỹ năng ổn định.
 * `skip`: đường dẫn SKILL.md khớp thì bỏ (mẫu, bản thử, bản sao cho công cụ khác).
 */
export const SOURCES = [
  { group: 'official-anthropic', dir: 'anthropic-claude-plugins-official', repo: 'anthropics/claude-plugins-official' },
  { group: 'official-anthropic', dir: 'anthropic-skills', repo: 'anthropics/skills' },
  { group: 'official-anthropic', dir: 'anthropic-knowledge-work-plugins', repo: 'anthropics/knowledge-work-plugins' },
  { group: 'official-vendors', dir: 'airtable-skills', repo: 'Airtable/skills' },
  { group: 'official-vendors', dir: 'callstack-agent-skills', repo: 'callstackincubator/agent-skills' },
  { group: 'official-vendors', dir: 'cloudflare-skills', repo: 'cloudflare/skills' },
  { group: 'official-vendors', dir: 'docker-skills', repo: 'docker/skills' },
  { group: 'official-vendors', dir: 'elevenlabs-skills', repo: 'elevenlabs/skills' },
  { group: 'official-vendors', dir: 'expo-skills', repo: 'expo/skills' },
  { group: 'official-vendors', dir: 'firebase-skills', repo: 'firebase/agent-skills' },
  { group: 'official-vendors', dir: 'getsentry-skills', repo: 'getsentry/skills' },
  { group: 'official-vendors', dir: 'google-skills', repo: 'google/skills' },
  { group: 'official-vendors', dir: 'google-stitch-skills', repo: 'google-labs-code/stitch-skills' },
  { group: 'official-vendors', dir: 'hashicorp-agent-skills', repo: 'hashicorp/agent-skills' },
  { group: 'official-vendors', dir: 'huggingface-skills', repo: 'huggingface/skills' },
  { group: 'official-vendors', dir: 'microsoft-skills', repo: 'microsoft/skills' },
  { group: 'official-vendors', dir: 'mongodb-agent-skills', repo: 'mongodb/agent-skills' },
  { group: 'official-vendors', dir: 'neon-agent-skills', repo: 'neondatabase/agent-skills' },
  { group: 'official-vendors', dir: 'openai-skills', repo: 'openai/skills' },
  { group: 'official-vendors', dir: 'planetscale-skills', repo: 'planetscale/skills' },
  { group: 'official-vendors', dir: 'prisma-skills', repo: 'prisma/skills' },
  { group: 'official-vendors', dir: 'shadcn-ui', repo: 'shadcn-ui/ui' },
  { group: 'official-vendors', dir: 'stripe-skills', repo: 'stripe/ai' },
  { group: 'official-vendors', dir: 'supabase-agent-skills', repo: 'supabase/agent-skills' },
  { group: 'official-vendors', dir: 'twilio-skills', repo: 'twilio/ai' },
  { group: 'official-vendors', dir: 'vercel-skills', repo: 'vercel-labs/skills' },
  { group: 'community', dir: 'github-awesome-copilot', repo: 'github/awesome-copilot' },
  { group: 'community', dir: 'impeccable', repo: 'pbakaus/impeccable' },
  { group: 'community', dir: 'obra-superpowers', repo: 'obra/superpowers' },
  { group: 'community', dir: 'ui-ux-pro-max', repo: 'nextlevelbuilder/ui-ux-pro-max-skill' },
  { group: 'community', dir: 'web-quality-skills', repo: 'addyosmani/web-quality-skills' },
  { group: 'community', dir: 'wshobson-agents', repo: 'wshobson/agents' },
];

/** Thư mục mẫu / thử nghiệm / tự động hoá nội bộ của kho: không phải kỹ năng để phát hành. */
export const SKIP_ALWAYS = /(^|\/)(tests?|__tests__|fixtures?|examples?|templates?|template|node_modules|\.vc|\.automations|\.github\/workflows)\//i;

/** Ưu tiên bản «gốc» khi một kỹ năng có nhiều bản sao cho các công cụ khác nhau (.claude/, .cursor/, .gemini/…). */
export function pathRank(p) {
  if (/^skills\//.test(p)) return 0;
  if (/^(plugins?|packages)\//.test(p)) return 1;
  if (/^\.claude\//.test(p)) return 2;
  if (!p.startsWith('.')) return 3;
  return 4;
}

let DEST = '';
let offline = false; // --offline: chỉ sinh lại manifest từ các kho đã tải

const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GCM_INTERACTIVE: 'never' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'advice.detachedHead=false', ...a], { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

function stripQuotes(s) {
  const t = s.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const inner = t.slice(1, -1);
    return t.startsWith("'") ? inner.replace(/''/g, "'") : inner.replace(/\\"/g, '"').replace(/\\n/g, ' ');
  }
  return t;
}

/** Frontmatter YAML tối giản, đủ cho name / description / license ở cấp đầu: chuỗi thường (kể cả nhiều dòng), chuỗi trong nháy, khối `>` / `|`. */
export function parseFrontmatter(text) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(src);
  if (!m) return {};
  const lines = m[1].split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let raw = kv[2].trim();
    const cont = [];
    while (i + 1 < lines.length && (/^[ \t]+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
      i++;
      cont.push(lines[i]);
    }
    while (cont.length && cont[cont.length - 1].trim() === '') cont.pop();
    if (/^[>|][+-]?\d*$/.test(raw)) {
      const folded = raw.startsWith('>');
      raw = cont.map((l) => l.trim()).join(folded ? ' ' : '\n');
    } else if (raw === '') {
      // Bản đồ lồng nhau (metadata:) hoặc danh sách: không phải chuỗi cần lấy.
      if (cont.some((l) => /^\s+[A-Za-z0-9_-]+:/.test(l) || /^\s*-\s/.test(l))) continue;
      raw = cont.map((l) => l.trim()).join(' ');
    } else if (cont.length) {
      raw = [raw, ...cont.map((l) => l.trim())].join(' ');
    }
    out[key] = stripQuotes(raw).replace(/\s+/g, ' ').trim();
  }
  return out;
}

/** Không có `description`: lấy đoạn chữ đầu tiên của thân (bỏ frontmatter, tiêu đề, khối mã). */
export function firstParagraph(text) {
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---[ \t]*(\n|$)/, '');
  for (const block of body.split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t || /^(#|```|<|\||-{3})/.test(t)) continue;
    return t.replace(/\s+/g, ' ').slice(0, 300);
  }
  return '';
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function fetchRepo(s) {
  const dir = path.join(DEST, s.group, s.dir);
  if (!offline) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(path.dirname(dir), { recursive: true });
    git(path.dirname(dir), 'clone', '--depth', '1', '--filter=blob:none', '--no-checkout', '--quiet', `https://github.com/${s.repo}.git`, s.dir);
  }
  if (!existsSync(path.join(dir, '.git'))) throw new Error(`chưa có ${dir} (bỏ --offline để tải)`);
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  const tree = git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').filter(Boolean);
  const skillFiles = tree.filter((p) => /(^|\/)SKILL\.md$/.test(p) && !SKIP_ALWAYS.test(p) && !(s.skip ?? []).some((re) => re.test(p)));
  // Một tên thư mục kỹ năng chỉ lấy một bản: bản «gốc» theo pathRank, rồi đường ngắn nhất.
  const best = new Map();
  for (const p of skillFiles.sort((a, b) => pathRank(a) - pathRank(b) || a.length - b.length || a.localeCompare(b))) {
    const parts = p.split('/');
    const name = parts.length >= 2 ? parts[parts.length - 2] : s.dir;
    if (!best.has(name)) best.set(name, p);
  }
  const kept = [...best.values()];
  if (!offline) {
    // Thư mục của từng kỹ năng + tệp giấy phép ở gốc VÀ ở mọi thư mục cha (một plugin trong kho có thể mang giấy phép riêng).
    const lic = (dir) => ['LICENSE', 'LICENSE.*', 'LICENCE*', 'COPYING*', 'NOTICE*', 'license*'].map((n) => `${dir}/${n}`);
    const ancestors = new Set();
    for (const p of kept) {
      const segs = p.split('/').slice(0, -2);
      for (let k = 1; k <= segs.length; k++) ancestors.add(segs.slice(0, k).join('/'));
    }
    const patterns = [...lic(''), ...[...ancestors].flatMap((d) => lic(`/${d}`)), ...kept.map((p) => `/${path.posix.dirname(p) === '.' ? '' : `${path.posix.dirname(p)}/`}`)];
    git(dir, 'config', 'core.sparseCheckout', 'true');
    git(dir, 'config', 'core.longpaths', 'true');
    writeFileSync(path.join(dir, '.git', 'info', 'sparse-checkout'), `${patterns.join('\n')}\n`);
    git(dir, 'read-tree', '-mu', 'HEAD');
  }
  const rows = [];
  for (const p of kept) {
    const abs = path.join(dir, ...p.split('/'));
    if (!existsSync(abs)) continue;
    const fm = parseFrontmatter(readFileSync(abs, 'utf8'));
    const folder = p.split('/').slice(-2, -1)[0] ?? s.dir;
    const text = readFileSync(abs, 'utf8');
    const desc = fm.description || firstParagraph(text);
    rows.push({ Ten: fm.name || folder, MoTa: desc, Repo: s.dir, License: fm.license || '', DuongDan: [s.group, s.dir, ...p.split('/')].join('/') });
  }
  return { rows, commit, total: skillFiles.length };
}

export function main(args = process.argv.slice(2)) {
const opt = (name) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
const destArg = opt('--dest') ?? process.env.LOCAITH_SKILLS_SRC;
if (!destArg) {
  console.error('Thiếu thư mục đích.\nDùng: node scripts/fetch-market-sources.mjs --dest <thư mục nguồn> [--only dirA,dirB] [--offline]');
  process.exit(2);
}
DEST = path.resolve(destArg);
offline = args.includes('--offline');
const only = new Set((opt('--only') ?? '').split(',').map((x) => x.trim()).filter(Boolean));
mkdirSync(path.join(DEST, '_index'), { recursive: true });
const manifest = [];
const sources = [];
for (const s of SOURCES) {
  if (only.size && !only.has(s.dir)) continue;
  const t0 = Date.now();
  try {
    const r = fetchRepo(s);
    manifest.push(...r.rows);
    sources.push({ dir: s.dir, group: s.group, repo: s.repo, url: `https://github.com/${s.repo}`, commit: r.commit, skills: r.rows.length });
    console.log(`${s.dir.padEnd(36)} ${String(r.rows.length).padStart(4)} kỹ năng (${r.total} SKILL.md) · ${r.commit.slice(0, 12)} · ${((Date.now() - t0) / 1000).toFixed(1)} giây`);
  } catch (err) {
    console.error(`${s.dir}: LỖI ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    process.exitCode = 1;
  }
}
if (only.size === 0) {
  const head = ['Ten', 'MoTa', 'Repo', 'License', 'DuongDan'];
  writeFileSync(path.join(DEST, '_index', 'skills-manifest.csv'), `${[head.join(','), ...manifest.map((r) => head.map((h) => csvCell(r[h])).join(','))].join('\n')}\n`);
  writeFileSync(path.join(DEST, '_index', 'sources.json'), `${JSON.stringify({ fetchedAt: new Date().toISOString(), sources }, null, 2)}\n`);
  console.log(`Manifest: ${manifest.length} kỹ năng từ ${sources.length} kho → ${path.join(DEST, '_index')}`);
}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
