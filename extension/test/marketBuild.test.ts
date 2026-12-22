import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — script .mjs không có khai báo kiểu
import { classifyLicenseText, decideLicense } from '../scripts/build-market.mjs';
// @ts-expect-error — script .mjs không có khai báo kiểu
import { SOURCES, firstParagraph, parseFrontmatter, pathRank } from '../scripts/fetch-market-sources.mjs';

/**
 * (0.7.43) Chợ kỹ năng dựng lại từ nguồn mở: danh sách kho nằm trong scripts/fetch-market-sources.mjs, giấy phép quyết định bằng hàm thuần.
 * Các ca dưới đây là lỗi thật đã gặp khi dựng lại ngày 22–23/12/2026.
 */
const MPL = 'Mozilla Public License Version 2.0\n==================================\n\n1. Definitions\n--------------\n' + 'x'.repeat(200) + '\n3.3. Distribution of a Larger Work ... the GNU General Public License, Version 2.0, the GNU Lesser General Public License, Version 2.1, the GNU Affero General Public License, Version 3.0 ...';
const APACHE = '                                 Apache License\n                           Version 2.0, January 2004\n                        http://www.apache.org/licenses/\n';
const MIT = 'MIT License\n\nCopyright (c) 2026 Someone\n\nPermission is hereby granted, free of charge, to any person obtaining a copy';
const PROPRIETARY = 'Claude Security for Claude Code\n\nCopyright (c) 2026 Anthropic, PBC. All rights reserved.\n\nThis software ... is proprietary to Anthropic, PBC.';
const FIGMA = 'Use of these Figma skills and related files ("Materials") is governed by the Figma Developer Terms. All rights reserved.';
const lic = (label: string, file = 'LICENSE') => ({ label, file, ok: /^(MIT|Apache-2\.0|MPL-2\.0|BSD|ISC|Unlicense)$/.test(label) });
const none = { label: 'unknown', file: null, ok: false };

describe('classifyLicenseText', () => {
  it('MPL-2.0 nhắc «GNU Affero» trong thân bài vẫn là MPL-2.0 (cách dò cũ xếp nhầm vào AGPL, bỏ 13/20 kỹ năng HashiCorp)', () => {
    expect(classifyLicenseText(MPL)).toBe('MPL-2.0');
  });
  it('nhận đúng Apache-2.0, MIT, GPL, AGPL theo tiêu đề', () => {
    expect(classifyLicenseText(APACHE)).toBe('Apache-2.0');
    expect(classifyLicenseText(MIT)).toBe('MIT');
    expect(classifyLicenseText('GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007')).toBe('GPL');
    expect(classifyLicenseText('GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3')).toBe('AGPL-3.0');
  });
  it('bản quyền riêng («All rights reserved», không cấp quyền) → proprietary; MIT có dòng bản quyền vẫn là MIT', () => {
    expect(classifyLicenseText(PROPRIETARY)).toBe('proprietary');
    expect(classifyLicenseText(FIGMA)).toBe('proprietary');
    expect(classifyLicenseText('Copyright (c) 2026 X. All rights reserved.\n\nPermission is hereby granted, free of charge, to any person')).toBe('MIT');
    expect(classifyLicenseText('')).toBe('unknown');
  });
});

describe('decideLicense', () => {
  it('«Complete terms in LICENSE.txt» → đọc tệp của chính kỹ năng: Apache nhận, bản quyền riêng loại, không có tệp thì loại', () => {
    expect(decideLicense('Complete terms in LICENSE.txt', lic('Apache-2.0', 'skill/LICENSE.txt'), none)).toEqual({ license: 'Apache-2.0' });
    expect(decideLicense('Complete terms in LICENSE.txt', lic('proprietary', 'skill/LICENSE.txt'), lic('MIT'))).toEqual({ skip: 'restricted' });
    expect(decideLicense('Complete terms in LICENSE.txt', none, none)).toEqual({ skip: 'unlicensed' });
  });
  it('frontmatter ghi rõ giấy phép mở → dùng luôn; ghi bản quyền riêng/GPL → loại', () => {
    expect(decideLicense('MIT', none, none)).toEqual({ license: 'MIT' });
    expect(decideLicense('Apache-2.0', none, none)).toEqual({ license: 'Apache-2.0' });
    expect(decideLicense('MPL-2.0', none, lic('MPL-2.0'))).toEqual({ license: 'MPL-2.0' });
    expect(decideLicense('Proprietary. LICENSE.txt has complete terms', lic('Apache-2.0'), lic('MIT'))).toEqual({ skip: 'restricted' });
    expect(decideLicense('GPL-3.0', none, lic('MIT'))).toEqual({ skip: 'restricted' });
  });
  it('tệp giấy phép của kỹ năng/plugin THẮNG giấy phép kho (plugin bản quyền riêng trong kho Apache bị loại)', () => {
    expect(decideLicense('', lic('proprietary', 'plugins/claude-security/LICENSE'), lic('Apache-2.0'))).toEqual({ skip: 'restricted' });
    expect(decideLicense('', lic('MIT', 'plugins/x/LICENSE'), lic('Apache-2.0'))).toEqual({ license: 'MIT' });
    expect(decideLicense('', none, lic('Apache-2.0'))).toEqual({ license: 'Apache-2.0' });
    expect(decideLicense('', none, lic('unknown'))).toEqual({ skip: 'unlicensed' });
  });
});

describe('fetch-market-sources', () => {
  it('danh sách nguồn: tên thư mục duy nhất, an toàn; giữ tên 18 kho cũ để id kỹ năng không đổi', () => {
    const dirs = SOURCES.map((s: { dir: string }) => s.dir);
    expect(new Set(dirs).size).toBe(dirs.length);
    for (const s of SOURCES as { group: string; dir: string; repo: string }[]) {
      expect(['official-anthropic', 'official-vendors', 'community']).toContain(s.group);
      expect(s.dir).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(s.repo).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    }
    for (const old of ['airtable-skills', 'anthropic-claude-plugins-official', 'cloudflare-skills', 'docker-skills', 'elevenlabs-skills', 'expo-skills', 'firebase-skills', 'getsentry-skills', 'google-skills', 'hashicorp-agent-skills', 'microsoft-skills', 'mongodb-agent-skills', 'obra-superpowers', 'planetscale-skills', 'prisma-skills', 'supabase-agent-skills', 'twilio-skills', 'wshobson-agents']) {
      expect(dirs, old).toContain(old);
    }
    // nguồn dựng web mới
    for (const web of ['anthropic-skills', 'shadcn-ui', 'web-quality-skills', 'ui-ux-pro-max', 'impeccable', 'google-stitch-skills']) expect(dirs, web).toContain(web);
  });

  it('frontmatter: chuỗi trong nháy, chuỗi nhiều dòng, khối > và |, bỏ qua bản đồ lồng nhau; giữ dấu # trong nội dung', () => {
    expect(parseFrontmatter('---\nname: docx\ndescription: "Use this skill whenever the user wants Word documents (.docx files)."\nlicense: Complete terms in LICENSE.txt\n---\n# x')).toEqual({
      name: 'docx',
      description: 'Use this skill whenever the user wants Word documents (.docx files).',
      license: 'Complete terms in LICENSE.txt',
    });
    expect(parseFrontmatter('---\nname: a\ndescription: Dòng một\n  dòng hai\nmetadata:\n  author: x\n  version: 1\n---\n').description).toBe('Dòng một dòng hai');
    expect(parseFrontmatter('---\nname: b\ndescription: >\n  gập\n  thành một dòng\n---\n').description).toBe('gập thành một dòng');
    expect(parseFrontmatter('---\nname: c\ndescription: Fix issue #123 in C# code\n---\n').description).toBe('Fix issue #123 in C# code');
    expect(parseFrontmatter('---\r\nname: d\r\ndescription: CRLF\r\n---\r\n').name).toBe('d');
    expect(parseFrontmatter('không có frontmatter')).toEqual({});
  });

  it('thiếu description → đoạn chữ đầu tiên của thân (bỏ tiêu đề, khối mã)', () => {
    expect(firstParagraph('---\nname: x\n---\n# Tiêu đề\n\n```bash\nnpm i\n```\n\nĐoạn mô tả thật\nnối dòng.\n\nĐoạn sau.')).toBe('Đoạn mô tả thật nối dòng.');
  });

  it('nhiều bản sao cùng kỹ năng (cho .cursor/, .gemini/…): ưu tiên bản gốc skills/ → plugins/ → .claude/ → còn lại', () => {
    const paths = ['.gemini/skills/x/SKILL.md', '.claude/skills/x/SKILL.md', 'plugin/skills/x/SKILL.md', 'skills/x/SKILL.md', 'cli/assets/skills/x/SKILL.md'];
    expect(paths.slice().sort((a, b) => pathRank(a) - pathRank(b))[0]).toBe('skills/x/SKILL.md');
    expect(pathRank('plugin/skills/x/SKILL.md')).toBeLessThan(pathRank('.claude/skills/x/SKILL.md'));
    expect(pathRank('.claude/skills/x/SKILL.md')).toBeLessThan(pathRank('.gemini/skills/x/SKILL.md'));
  });

  it('Chợ đã dựng (nếu có trên máy): không còn kỹ năng bản quyền riêng đã biết; giấy phép đều là giấy phép mở', () => {
    const idx = path.join(__dirname, '../market/index.json');
    if (!fs.existsSync(idx)) return; // market/ không nằm trong kho công khai
    const list = JSON.parse(fs.readFileSync(idx, 'utf8')) as { id: string; license: string; repo: string }[];
    const ids = new Set(list.map((s) => s.id));
    expect(ids.has('claude-security')).toBe(false); // plugin bản quyền riêng của Anthropic (bản 03/11 đóng gói nhầm)
    expect(ids.has('figma-use')).toBe(false); // Figma Developer Terms
    for (const s of list) expect(['MIT', 'Apache-2.0', 'MPL-2.0', 'BSD', 'ISC', 'UNLICENSE', 'Unlicense', 'CC0', '0BSD', 'ZLIB'], `${s.repo}/${s.id}`).toContain(s.license);
  });
});
