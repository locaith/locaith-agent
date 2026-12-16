/**
 * Tên công cụ kiểu Claude Code ↔ tên công cụ của Locaith — phần THUẦN (không `vscode`, không `node:*`), dùng chung cho luật quyền
 * (shared/permissionRules.ts), hook (core/hooks/config.ts) và mọi bề mặt (VS Code, CLI, trình duyệt).
 *
 * Vì sao ở đây: README và `locaith help` dạy viết luật kiểu Claude Code (`Bash(npm test:*)`, `Read(.env*)`), nhưng trước 0.4.13 bộ luật chỉ so TÊN NỘI BỘ
 * (`run_command`, `read_file`…) — luật `deny Read(...)` người dùng viết theo hướng dẫn không chặn gì. Giờ cả hai kiểu tên đều được hiểu.
 */

/** Tên công cụ của Claude Code → tên công cụ của Locaith. */
export const CLAUDE_TO_LOCAITH_TOOL: Readonly<Record<string, string>> = {
  Bash: 'run_command',
  Edit: 'edit_file',
  MultiEdit: 'edit_file',
  Write: 'write_file',
  Read: 'read_file',
  Glob: 'glob',
  Grep: 'grep',
  LS: 'list_dir',
  WebFetch: 'fetch_url',
  WebSearch: 'web_search',
  TodoWrite: 'todo_write',
  Task: 'agent',
  ExitPlanMode: 'exit_plan_mode',
  Skill: 'load_skill',
};

/** Tên Claude Code (đúng chữ hoa/thường) → tên Locaith; tên khác giữ nguyên. */
export function locaithToolName(name: string): string {
  return Object.prototype.hasOwnProperty.call(CLAUDE_TO_LOCAITH_TOOL, name) ? CLAUDE_TO_LOCAITH_TOOL[name] : name;
}
