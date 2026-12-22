import { describe, expect, it } from 'vitest';
import { constitutionFor } from '../src/core/engine/context';
import { builtinSkills } from '../src/core/skills/builtin';
import { SkillRegistry } from '../src/core/skills/registry';

/**
 * (0.7.42) Kỹ năng dựng sẵn «thiet-ke-website». Anh dặn 22/12/2026: model làm website còn kém vì thiếu kỹ năng.
 * Kỹ năng dùng được với MỌI model, không mở khoá công cụ; hiến pháp nhắc nạp nó trước khi dựng hoặc làm lại một trang web.
 */
describe('kỹ năng thiet-ke-website', () => {
  const skill = builtinSkills().find((s) => s.name === 'thiet-ke-website');

  it('có trong kỹ năng dựng sẵn, cho mọi model, không mở khoá công cụ', () => {
    expect(skill).toBeDefined();
    expect(skill!.providers ?? []).toEqual([]);
    expect(skill!.unlocks).toEqual([]);
    expect(skill!.description.length).toBeLessThanOrEqual(400);
    expect(skill!.description).toMatch(/website/);
    expect(skill!.description).toMatch(/landing page/);
  });

  it('đủ các phần cốt lõi: hướng thiết kế, tránh giao diện đại trà, chữ tiếng Việt, ảnh thật, tự kiểm ở ba bề rộng', () => {
    const body = skill!.body;
    for (const h of [
      '## 2. Chốt hướng thiết kế',
      '## 3. Tránh «giao diện AI đại trà»',
      '## 4. Token trước, giao diện sau',
      '## 5. Chữ tiếng Việt',
      '## 6. Bố cục và responsive',
      '## 8. Ảnh, icon, minh hoạ',
      '## 12. Tự kiểm',
    ]) {
      expect(body).toContain(h);
    }
    expect(body).toContain('390×844');
    expect(body).toContain('1440×900');
    expect(body).toContain('source.unsplash.com'); // cảnh báo đường dẫn ảnh đã chết
    expect(body).toContain('lang="vi"');
  });

  it('tìm thấy bằng từ khoá tiếng Việt và tiếng Anh', () => {
    const reg = new SkillRegistry(builtinSkills());
    expect(reg.search('làm website bán hàng', 3).map((s) => s.name)).toContain('thiet-ke-website');
    expect(reg.search('landing page', 3).map((s) => s.name)).toContain('thiet-ke-website');
    expect(reg.search('thiết kế giao diện trang chủ', 3).map((s) => s.name)).toContain('thiet-ke-website');
  });

  it('hiến pháp nhắc nạp kỹ năng ở VS Code và terminal; điều lệ dùng chung nên bản trình duyệt cũng có dòng này, kèm «nếu có trong danh sách kỹ năng»', () => {
    const line = 'load the `thiet-ke-website` skill first if it is in your skill list';
    for (const surface of ['vscode', 'cli'] as const) expect(constitutionFor('ide', surface)).toContain(line);
    expect(constitutionFor('browser')).toContain(line);
  });
});
