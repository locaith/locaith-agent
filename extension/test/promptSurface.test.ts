import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, CLI_ADDENDUM_REPLACEMENTS, constitutionFor, locaithAddendumFor, type SystemPromptInput } from '../src/core/engine/context';
import type { ToolHost } from '../src/core/engine/types';

/**
 * (0.4.4) Bề mặt của lời nhắc hệ thống. Báo cáo đánh giá 08/11: `locaith -p "hi"` trả lời «Mình là Locaith AI Agent, đang chạy trong VS Code của bạn»
 * dù đang ở terminal — vì hiến pháp dùng chung với extension mở đầu bằng «works inside the user's VS Code».
 */
const host = { workspaceRoots: () => ['C:/dự-án'], platform: { os: 'windows', shellLabel: 'PowerShell' } } as unknown as ToolHost;
const base = (over: Partial<SystemPromptInput> = {}): SystemPromptInput => ({
  host,
  model: 'm',
  providerLabel: 'P',
  mode: 'default',
  language: 'vi',
  now: new Date('2026-11-08T10:00:00'),
  ...over,
});
const firstLine = (s: string) => s.split('\n')[0];

describe('system prompt — bề mặt terminal (CLI) so với VS Code', () => {
  it('VS Code (mặc định): hiến pháp GIỮ NGUYÊN TỪNG BYTE và vẫn nói đang ở VS Code — prompt-cache của extension không bị phá', () => {
    expect(constitutionFor('ide', 'vscode')).toBe(constitutionFor('ide'));
    expect(buildSystemPrompt(base({ surface: 'vscode' }))).toBe(buildSystemPrompt(base()));
    expect(firstLine(constitutionFor('ide'))).toContain("works inside the user's VS Code");
    expect(buildSystemPrompt(base())).not.toContain('Surface:');
  });

  it('CLI: câu mở đầu nói TERMINAL / Locaith CLI; bỏ đúng hai chỗ chỉ có ở VS Code (chẩn đoán trình soạn thảo, ảnh trước/sau trong khung chat), còn lại giống hệt', () => {
    const cli = constitutionFor('ide', 'cli');
    const ide = constitutionFor('ide', 'vscode');
    const head = firstLine(cli);
    expect(head).toContain("works in the user's terminal");
    expect(head).toContain('Locaith CLI');
    expect(head).not.toContain('VS Code');
    // phần còn lại của câu đầu (khả năng đọc/sửa tệp, chạy lệnh…) không bị mất
    expect(head).toContain('You can read and change files in their workspace, run commands');
    // (0.4.13) không còn công cụ/kỹ năng không tồn tại ở terminal
    expect(cli).not.toContain('get_diagnostics');
    expect(cli).not.toContain('ui-truoc-sau');
    expect(cli).not.toContain('show_before_after');
    expect(cli).toContain("run the project's own checks");
    // mọi dòng khác y hệt bản VS Code (đúng thứ tự)
    const ideRest = ide.split('\n').slice(1).filter((l) => !l.includes('`ui-truoc-sau`') && !l.startsWith("- **After editing code, check the editor's diagnostics.**"));
    const cliRest = cli.split('\n').slice(1).filter((l) => !l.startsWith("- **After editing code, run the project's own checks**"));
    expect(cliRest).toEqual(ideRest);
    expect(cli.length).toBeLessThan(ide.length);
  });

  it('(0.4.13) CLI + họ Locaith: không dặn nạp ghi-nho-memory ở đầu mỗi cuộc trò chuyện, không hứa tự lưu Bio-Memory khi nén; VS Code giữ nguyên', () => {
    for (const [from, to] of CLI_ADDENDUM_REPLACEMENTS) {
      expect(locaithAddendumFor('vscode')).toContain(from); // dòng gốc còn đó → phép thay thật sự áp được
      expect(locaithAddendumFor('cli')).not.toContain(from);
      expect(locaithAddendumFor('cli')).toContain(to);
    }
    expect(locaithAddendumFor('cli')).not.toContain('Nạp MỘT lần ở đầu mỗi cuộc trò chuyện mới');
    expect(locaithAddendumFor('cli')).toContain('`remember`');
    const vs = buildSystemPrompt(base({ providerId: 'locaith' }));
    expect(vs).toContain(`<locaith_model>\n${locaithAddendumFor('vscode')}\n</locaith_model>`);
  });

  it('CLI: khối <environment> có dòng «Surface» đứng đầu, nói rõ không phải VS Code; VS Code thì không có dòng đó', () => {
    const p = buildSystemPrompt(base({ surface: 'cli' }));
    const env = p.slice(p.indexOf('<environment>'), p.indexOf('</environment>'));
    expect(env).toContain("Surface: the user's terminal (the Locaith CLI), not VS Code");
    expect(env.indexOf('Surface:')).toBeLessThan(env.indexOf('Operating system:'));
    expect(p).not.toContain("works inside the user's VS Code");
    // các dòng môi trường còn lại không đổi
    const plain = buildSystemPrompt(base());
    const envPlain = plain.slice(plain.indexOf('<environment>'), plain.indexOf('</environment>'));
    expect(env.split('\n').filter((l) => !l.startsWith('Surface:'))).toEqual(envPlain.split('\n'));
  });

  it('họ mô hình Locaith ở CLI vẫn được thêm khối <locaith_model> ngay sau hiến pháp', () => {
    const p = buildSystemPrompt(base({ surface: 'cli', providerId: 'locaith' }));
    expect(p.startsWith(`${constitutionFor('ide', 'cli')}\n\n<locaith_model>\n`)).toBe(true);
  });

  it('hồ sơ trình duyệt không bị ảnh hưởng bởi surface', () => {
    expect(constitutionFor('browser', 'cli')).toBe(constitutionFor('browser'));
    expect(buildSystemPrompt(base({ profile: 'browser', surface: 'cli' }))).toBe(buildSystemPrompt(base({ profile: 'browser' })));
  });
});
