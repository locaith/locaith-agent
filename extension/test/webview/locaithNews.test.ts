import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * (0.7.33) Thông báo model mới Locaith-v5.1-flash / Locaith-v5.1-SI trong khung chat (VS Code và Chrome dùng chung webview):
 *  • màn chào có thẻ «Mới» (tới hết 31/01/2027), người đã đăng nhập mà đang dùng model khác có nút dùng thử;
 *  • bộ chọn model gắn nhãn «Mới» cho model Locaith vừa ra mắt;
 *  • chữ trên giao diện gọi đúng tên v5.1 (trừ thông báo dữ liệu — đổi chữ ở đó là phải hỏi đồng ý lại).
 */
const W = path.resolve(__dirname, '../../webview/src');
const read = (p: string) => fs.readFileSync(path.join(W, p), 'utf8');
const i18n = read('i18n.ts');
const defs = (k: string) => i18n.split(`'${k}':`).length - 1;

describe('thông báo model Locaith mới', () => {
  it('đủ chữ ở hai ngôn ngữ, đúng tên v5.1, không nêu tên hãng phía sau', () => {
    for (const k of ['model.new', 'welcome.news.title', 'welcome.news.body', 'welcome.news.try']) expect(defs(k), k).toBe(2);
    const vi = i18n.match(/'welcome\.news\.title': '([^']*)'/)![1]!;
    expect(vi).toBe('Mới: Locaith-v5.1-flash và Locaith-v5.1-SI');
    const bodies = [...i18n.matchAll(/'welcome\.news\.body': '([^']*)'/g)].map((m) => m[1]!);
    expect(bodies).toHaveLength(2);
    for (const b of bodies) {
      expect(b).toMatch(/1 triệu token|1-million-token/);
      expect(b.toLowerCase()).not.toMatch(/deepseek|1214|1017/);
    }
  });

  it('màn chào: thẻ «Mới» theo thời hạn, nút dùng thử gửi set_model tới Locaith-v5.1-flash', () => {
    const w = read('components/Welcome.tsx');
    expect(w).toContain("from '../../../src/shared/locaithModels'");
    expect(w).toContain('locaithNewsActive()');
    expect(w).toContain('data-testid="welcome-news"');
    expect(w).toContain("post({ type: 'set_model', provider: locaithProvider.id, model: LOCAITH_MODEL_FLASH })");
    expect(w).toContain('{newsCallout}');
  });

  it('bộ chọn model: nhãn «Mới» chỉ cho nhóm tài khoản Locaith, theo ngày ra mắt', () => {
    const p = read('components/composer/Pickers.tsx');
    expect(p).toContain("p.account && isNewLocaithModel(m) && <span class=\"tag tag-new\">{t('model.new')}</span>");
    expect(read('styles/components.css')).toMatch(/\.tag-new \{[^}]*font-weight: 600/);
  });

  it('không còn chữ Locaith-v5-flash / Locaith-v5-SI cũ trên giao diện, trừ khoá thông báo dữ liệu', () => {
    const stale = i18n.split('\n').filter((l) => /Locaith-v5(?![.\d])/.test(l) && !/^\s*'locaith\.notice\./.test(l) && !/'welcome\.news\.body'/.test(l));
    expect(stale).toEqual([]);
  });
});
