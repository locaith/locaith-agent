import { describe, expect, it } from 'vitest';
import type { ABlock, ToolBlock } from '../../src/shared/protocol';
import { addKind, buildSegments, kindsOf, splitWork, summarizeTools, toolKind, type KindCount } from '../../webview/src/timeline';
import { describeKinds } from '../../webview/src/timelineCc';

/**
 * (0.7.43) Dòng nhóm kể việc đã làm như Claude Code — «Đọc 19 tệp, chạy 33 lệnh, sửa 3 tệp» — thay vì «55 lệnh gọi công cụ».
 * Bảng đếm theo loại phải khớp đúng số lệnh, giữ thứ tự xuất hiện, và nhãn ngắn gọn (tối đa 3 loại có tên + «N lệnh khác»).
 */
const tool = (id: string, name: string, extra: Partial<ToolBlock> = {}): ToolBlock => ({ type: 'tool', id, name, args: {}, state: 'done', startedAt: 0, ...extra });
const k = (kind: KindCount['kind'], n: number): KindCount => ({ kind, n });

describe('toolKind / kindsOf', () => {
  it('xếp loại theo tên công cụ; sửa/tạo tệp (kể cả lệnh nào có diff) luôn là «edit»', () => {
    expect(toolKind(tool('a', 'read_file'))).toBe('read');
    expect(toolKind(tool('a', 'grep'))).toBe('search');
    expect(toolKind(tool('a', 'glob'))).toBe('search');
    expect(toolKind(tool('a', 'list_dir'))).toBe('list');
    expect(toolKind(tool('a', 'run_command'))).toBe('run');
    expect(toolKind(tool('a', 'command_output'))).toBe('run');
    expect(toolKind(tool('a', 'edit_file'))).toBe('edit');
    expect(toolKind(tool('a', 'write_file'))).toBe('edit');
    expect(toolKind(tool('a', 'some_tool', { diff: { path: 'x', added: 1, removed: 0, hunks: [] } }))).toBe('edit');
    expect(toolKind(tool('a', 'web_search'))).toBe('web');
    expect(toolKind(tool('a', 'fetch_url'))).toBe('fetch');
    expect(toolKind(tool('a', 'agent'))).toBe('agent');
    expect(toolKind(tool('a', 'workflow_run'))).toBe('agent');
    expect(toolKind(tool('a', 'load_skill'))).toBe('skill');
    expect(toolKind(tool('a', 'page_click'))).toBe('page');
    expect(toolKind(tool('a', 'tab_open'))).toBe('page');
    expect(toolKind(tool('a', 'mcp__supabase__execute_sql'))).toBe('mcp');
    expect(toolKind(tool('a', 'scratchpad'))).toBe('other');
  });

  it('giữ thứ tự xuất hiện đầu tiên của từng loại và cộng dồn', () => {
    const list = kindsOf([tool('1', 'run_command'), tool('2', 'read_file'), tool('3', 'run_command'), tool('4', 'grep'), tool('5', 'read_file')]);
    expect(list).toEqual([k('run', 2), k('read', 2), k('search', 1)]);
    addKind(list, 'search', 0); // n = 0 không thêm gì
    addKind(list, 'edit', 3);
    expect(list).toEqual([k('run', 2), k('read', 2), k('search', 1), k('edit', 3)]);
  });

  it('dòng tóm tắt (toolsum) mang bảng đếm, tổng = số lệnh kể cả agent đang chạy', () => {
    const info = summarizeTools([tool('a', 'read_file'), tool('b', 'grep'), tool('c', 'read_file')], [tool('g', 'agent', { state: 'running' })]);
    expect(info.total).toBe(4);
    expect(info.kinds).toEqual([k('read', 2), k('search', 1), k('agent', 1)]);
  });

  it('thống kê cả lượt (splitWork) có bảng đếm khớp đúng số lệnh, kể cả nhóm cùng tên và nhóm sửa tệp', () => {
    const blocks: ABlock[] = [
      tool('c0', 'run_command'),
      ...Array.from({ length: 5 }, (_, i) => tool(`r${i}`, 'read_file')),
      tool('e1', 'edit_file', { diff: { path: 'a.ts', added: 3, removed: 1, hunks: [] } }),
      tool('e2', 'write_file', { diff: { path: 'b.ts', added: 9, removed: 0, hunks: [] } }),
      tool('g1', 'grep'),
      { type: 'text', id: 't', text: 'Xong.' },
    ];
    const s = splitWork(buildSegments(blocks, true, true), blocks, 0)!;
    expect(s.stats.calls).toBe(9);
    expect(s.stats.kinds).toEqual([k('run', 1), k('read', 5), k('edit', 2), k('search', 1)]);
    expect((s.stats.kinds ?? []).reduce((a, x) => a + x.n, 0)).toBe(s.stats.calls);
  });
});

describe('describeKinds', () => {
  it('tiếng Việt: kể theo thứ tự xuất hiện, viết hoa chữ đầu', () => {
    expect(describeKinds('vi', [k('run', 2), k('read', 7), k('search', 13)])).toBe('Chạy 2 lệnh, đọc 7 tệp, tìm kiếm 13 lần');
    expect(describeKinds('vi', [k('read', 19), k('run', 33)])).toBe('Đọc 19 tệp, chạy 33 lệnh');
  });

  it('tiếng Anh: số ít đúng ngữ pháp («read 1 file», «searched once»)', () => {
    expect(describeKinds('en', [k('read', 1), k('search', 1), k('run', 1)])).toBe('Read 1 file, searched once, ran 1 command');
    expect(describeKinds('en', [k('read', 19), k('run', 33), k('edit', 3)])).toBe('Read 19 files, ran 33 commands, edited 3 files');
  });

  it('nhiều loại: giữ 3 loại nhiều nhất (sửa tệp luôn được nêu), phần còn lại gộp «N lệnh khác»', () => {
    // 5 loại có tên → giữ search(20), read(11) và edit(3, bắt buộc); run(2) + web(1) gộp thành «3 lệnh khác»
    expect(describeKinds('vi', [k('read', 11), k('search', 20), k('edit', 3), k('run', 2), k('web', 1)])).toBe('Đọc 11 tệp, tìm kiếm 20 lần, sửa 3 tệp, 3 lệnh khác');
    // dư đúng MỘT loại có tên và không có lệnh lạ → nêu tên luôn thay vì «2 lệnh khác»
    expect(describeKinds('vi', [k('read', 11), k('search', 20), k('edit', 3), k('run', 2)])).toBe('Đọc 11 tệp, tìm kiếm 20 lần, sửa 3 tệp, chạy 2 lệnh');
    // lệnh lạ (other) luôn đứng cuối
    expect(describeKinds('vi', [k('other', 4), k('read', 2)])).toBe('Đọc 2 tệp, 4 lệnh khác');
  });

  it('chỉ toàn lệnh lạ / rỗng → chuỗi rỗng (nơi gọi giữ nhãn chung «N lệnh gọi công cụ»)', () => {
    expect(describeKinds('vi', [k('other', 5)])).toBe('');
    expect(describeKinds('vi', [])).toBe('');
    expect(describeKinds('vi', undefined)).toBe('');
  });

  it('số lớn có phân cách hàng nghìn theo ngôn ngữ', () => {
    expect(describeKinds('vi', [k('read', 1234)])).toBe('Đọc 1.234 tệp');
    expect(describeKinds('en', [k('read', 1234)])).toBe('Read 1,234 files');
  });

  it('maxNamed lớn → kể đủ mọi loại (dùng cho chú thích khi rê chuột)', () => {
    expect(describeKinds('vi', [k('read', 1), k('search', 1), k('run', 1), k('web', 1), k('fetch', 1)], 99)).toBe('Đọc 1 tệp, tìm kiếm 1 lần, chạy 1 lệnh, tìm trên web 1 lần, đọc 1 trang web');
  });
});
