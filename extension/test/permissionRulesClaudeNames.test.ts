import { describe, expect, it } from 'vitest';
import { CLAUDE_TO_LOCAITH_TOOL as HOOK_MAP } from '../src/core/hooks/config';
import { buildRules, claudeAbsoluteSpec, evaluateRules, parseRule, type Rule, type RuleSubject } from '../src/shared/permissionRules';
import { CLAUDE_TO_LOCAITH_TOOL, locaithToolName } from '../src/shared/toolNames';

/**
 * (0.4.13) README và `locaith help` dạy viết luật kiểu Claude Code (`Bash(npm test:*)`, `Read(.env*)`), nhưng trước bản này bộ luật chỉ so TÊN NỘI BỘ: luật
 * `--disallowedTools "Read(...)"` hay `permissions.deny: ["Read(./secrets/**)"]` không chặn gì (phát hiện 16/12/2026 khi một bot chạy locaith-cli 0.4.12).
 */
const rules = (spec: Partial<Record<'allow' | 'ask' | 'deny', string[]>>): Rule[] =>
  buildRules((['deny', 'ask', 'allow'] as const).filter((a) => spec[a]).map((a) => ({ action: a, source: 'user' as const, items: spec[a]! })));
const cmd = (command: string): RuleSubject => ({ kind: 'command', command });
const file = (rel: string, abs: string, inWorkspace = true): RuleSubject => ({ kind: 'path', rel, abs, inWorkspace });

describe('luật quyền nhận tên công cụ kiểu Claude Code', () => {
  it('Bash/Read/Edit/MultiEdit/Write/LS/WebFetch… → tên nội bộ; tên nội bộ và mcp__ giữ nguyên', () => {
    expect(parseRule('Bash(npm test:*)')).toEqual({ tool: 'run_command', spec: 'npm test:*' });
    expect(parseRule('Read')).toEqual({ tool: 'read_file' });
    expect(parseRule('Edit(src/**)')).toEqual({ tool: 'edit_file', spec: 'src/**' });
    expect(parseRule('MultiEdit(src/**)')).toEqual({ tool: 'edit_file', spec: 'src/**' });
    expect(parseRule('Write(dist/**)')).toEqual({ tool: 'write_file', spec: 'dist/**' });
    expect(parseRule('LS')).toEqual({ tool: 'list_dir' });
    expect(parseRule('WebFetch(domain:github.com)')).toEqual({ tool: 'fetch_url', spec: 'domain:github.com' });
    expect(parseRule('run_command(git status)')).toEqual({ tool: 'run_command', spec: 'git status' });
    expect(parseRule('mcp__github__*')).toEqual({ tool: 'mcp__github__*' });
    // chữ hoa/thường phải đúng như Claude Code: «bash» không phải tên công cụ nào
    expect(parseRule('bash(ls)')).toEqual({ tool: 'bash', spec: 'ls' });
    // `..` trong đặc tả đường dẫn vẫn bị từ chối, kể cả khi viết bằng tên Claude
    expect(parseRule('Read(../secret)')).toBeNull();
  });

  it('deny viết kiểu Claude chặn thật: Read(.env*), Bash(rm:*), Edit(…) — deny thắng allow', () => {
    const r = rules({ deny: ['Read(.env*)', 'Bash(rm:*)', 'Edit(secrets/**)'], allow: ['Bash(npm test:*)', 'Read'] });
    expect(evaluateRules(r, 'read_file', file('.env.local', '/ws/.env.local'))?.action).toBe('deny');
    expect(evaluateRules(r, 'read_file', file('src/a.ts', '/ws/src/a.ts'))?.action).toBe('allow');
    expect(evaluateRules(r, 'run_command', cmd('rm -rf build'))?.action).toBe('deny');
    expect(evaluateRules(r, 'run_command', cmd('npm test -- --watch'))?.action).toBe('allow');
    expect(evaluateRules(r, 'edit_file', file('secrets/k.txt', '/ws/secrets/k.txt'))?.action).toBe('deny');
    // luật được lưu và hiện bằng tên nội bộ
    expect(r.map((x) => x.text)).toContain('read_file(.env*)');
    expect(r.map((x) => x.text)).toContain('run_command(npm test:*)');
  });

  it('cùng một luật viết hai kiểu chỉ là MỘT luật (không trùng)', () => {
    expect(rules({ deny: ['Bash(rm:*)', 'run_command(rm:*)'] })).toHaveLength(1);
  });

  it('đường dẫn kiểu Claude Code: //tuyệt-đối (kể cả ổ đĩa Windows), ~/ (thư mục người dùng), /tính-từ-gốc-dự-án', () => {
    expect(claudeAbsoluteSpec('//home/a/**')).toBe('/home/a/**');
    expect(claudeAbsoluteSpec('//E:/secrets/**')).toBe('E:/secrets/**');
    expect(claudeAbsoluteSpec('~/.ssh/**', 'C:/Users/u')).toBe('C:/Users/u/.ssh/**');
    expect(claudeAbsoluteSpec('~/.ssh/**')).toBeNull();
    expect(claudeAbsoluteSpec('src/**')).toBeUndefined();

    const r = rules({ deny: ['Read(//E:/secrets/**)', 'Read(~/.ssh/**)'], allow: ['Edit(/src/**)'] });
    const opts = { caseInsensitivePaths: true, homeDir: 'C:/Users/u' };
    // ngoài workspace: deny theo đường dẫn tuyệt đối (không phân biệt hoa/thường trên Windows)
    expect(evaluateRules(r, 'read_file', file('', 'e:/Secrets/api.txt', false), opts)?.action).toBe('deny');
    expect(evaluateRules(r, 'read_file', file('', 'C:/Users/u/.ssh/id_ed25519', false), opts)?.action).toBe('deny');
    expect(evaluateRules(r, 'read_file', file('', 'C:/Users/u/notes.txt', false), opts)).toBeNull();
    // `/src/**` = tính từ gốc dự án → cho phép sửa trong src của workspace
    expect(evaluateRules(r, 'edit_file', file('src/x.ts', 'D:/ws/src/x.ts'), opts)?.action).toBe('allow');
    expect(evaluateRules(r, 'edit_file', file('lib/x.ts', 'D:/ws/lib/x.ts'), opts)).toBeNull();
    // luật allow tuyệt đối không bao giờ cho phép đường dẫn NGOÀI workspace
    const a = rules({ allow: ['Edit(//E:/data/**)'] });
    expect(evaluateRules(a, 'edit_file', file('', 'E:/data/x.csv', false), opts)).toBeNull();
    expect(evaluateRules(a, 'edit_file', file('x.csv', 'E:/data/x.csv', true), opts)?.action).toBe('allow');
  });

  it('một bảng tên cho cả luật quyền lẫn hook', () => {
    expect(HOOK_MAP).toBe(CLAUDE_TO_LOCAITH_TOOL);
    expect(locaithToolName('Bash')).toBe('run_command');
    expect(locaithToolName('toString')).toBe('toString'); // không lấy nhầm thuộc tính của Object
  });
});
