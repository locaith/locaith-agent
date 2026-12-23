import { unzipSync } from 'fflate';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SkillMarket } from '../src/core/market/market';
// @ts-expect-error — script .mjs không có khai báo kiểu
import { scanZipEntries } from '../scripts/secret-scan.mjs';

/**
 * (0.7.43) Chợ kỹ năng THẬT đóng trong gói (market/ do scripts/build-market.mjs sinh, không nằm trong kho công khai — thiếu thì bỏ qua):
 * mọi mục trong index.json có SKILL.md trong skills.zip, id duy nhất, không đường dẫn «..»; tìm được kỹ năng làm web và đọc được chúng.
 */
const DIR = path.join(__dirname, '../market');
const HAS_MARKET = fs.existsSync(path.join(DIR, 'index.json')) && fs.existsSync(path.join(DIR, 'skills.zip'));

describe.skipIf(!HAS_MARKET)('Chợ kỹ năng đóng gói', () => {
  it('index.json khớp skills.zip: mỗi mục có SKILL.md, id duy nhất, không có đường dẫn «..» hay tuyệt đối', () => {
    const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')) as { id: string; name: string; description: string }[];
    expect(index.length).toBeGreaterThan(1500);
    const ids = index.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(path.join(DIR, 'skills.zip'))), { filter: () => true }));
    const files = new Set(names);
    for (const id of ids) expect(files.has(`${id}/SKILL.md`), id).toBe(true);
    for (const n of names) {
      expect(n.split('/'), n).not.toContain('..');
      expect(n.startsWith('/') || /^[A-Za-z]:/.test(n), n).toBe(false);
    }
    expect(fs.readFileSync(path.join(DIR, 'NOTICE.md'), 'utf8')).toMatch(/\| Kho \| Nguồn \| Giấy phép \| Số kỹ năng \|/);
  }, 60_000);

  it('(0.7.45) không có chuỗi trông như khoá bí mật trong skills.zip / index.json — Marketplace quét cả bên trong và không duyệt CẢ bản (0.7.43, 0.7.44)', () => {
    const hits = scanZipEntries({
      'extension/market/skills.zip': new Uint8Array(fs.readFileSync(path.join(DIR, 'skills.zip'))),
      'extension/market/index.json': new Uint8Array(fs.readFileSync(path.join(DIR, 'index.json'))),
    }) as { path: string; line: number; rule: string }[];
    expect(hits.map((h) => `${h.path}:${h.line} ${h.rule}`)).toEqual([]);
  }, 120_000);

  it('tìm «landing page website responsive» ra kỹ năng làm web; đọc được frontend-design, shadcn, web-quality-audit', async () => {
    const m = new SkillMarket(DIR, fs.mkdtempSync(path.join(os.tmpdir(), 'nd-mk-real-')));
    const hits = (await m.search('frontend design website landing page', 10)).map((s) => s.id);
    expect(hits).toContain('frontend-design');
    for (const id of ['frontend-design', 'shadcn', 'web-quality-audit', 'ui-ux-pro-max', 'impeccable']) {
      const r = await m.read(id);
      expect(r, id).not.toBeNull();
      expect(r!.body.length, id).toBeGreaterThan(200);
      expect(r!.body.startsWith('---'), id).toBe(false); // frontmatter đã bỏ
    }
  }, 60_000);
});
