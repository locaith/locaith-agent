import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CheckpointTurn } from '../../src/shared/checkpoints';
import { sessionChanges } from '../../webview/src/rewindMath';

/** (0.7.43) Chip «+1,7k −102» trên thanh tiêu đề: tổng thay đổi của cả phiên, từ checkpoint từng lượt. */
const turn = (promptId: string, files: CheckpointTurn['files'], undone = false): CheckpointTurn => ({ promptId, files, ...(undone ? { undone } : {}) });

describe('sessionChanges', () => {
  it('cộng dồn mọi lượt chưa hoàn tác; một tệp sửa nhiều lượt gộp một dòng, giữ lượt ĐẦU TIÊN để mở diff', () => {
    const r = sessionChanges([
      turn('u1', [
        { rel: 'src/a.ts', kind: 'edit', added: 10, removed: 2 },
        { rel: 'src/new.ts', kind: 'create', added: 58, removed: 0 },
      ]),
      turn('u2', [{ rel: 'src/a.ts', kind: 'edit', added: 3, removed: 5 }]),
    ]);
    expect(r.added).toBe(71);
    expect(r.removed).toBe(7);
    expect(r.files.map((f) => [f.rel, f.added, f.removed, f.promptId, f.created])).toEqual([
      ['src/new.ts', 58, 0, 'u1', true],
      ['src/a.ts', 13, 7, 'u1', false],
    ]);
  });

  it('lượt đã hoàn tác không tính; tệp không chụp được bản gốc thì đánh dấu skipped', () => {
    const r = sessionChanges([
      turn('u1', [{ rel: 'big.csv', kind: 'edit', added: 3, removed: 3, skipped: 'too_large' }]),
      turn('u2', [{ rel: 'src/a.ts', kind: 'edit', added: 100, removed: 100 }], true),
      turn('u3', [{ rel: 'src/a.ts', kind: 'edit', added: 1, removed: 0 }]),
    ]);
    expect(r.added).toBe(4);
    expect(r.removed).toBe(3);
    expect(r.files.find((f) => f.rel === 'src/a.ts')?.promptId).toBe('u3');
    expect(r.files.find((f) => f.rel === 'big.csv')?.skipped).toBe(true);
  });

  it('dữ liệu hỏng (NaN, âm, thiếu) không bao giờ lọt lên màn hình; không có checkpoint → rỗng', () => {
    const r = sessionChanges([turn('u1', [{ rel: 'x', kind: 'edit', added: Number.NaN, removed: -4 } as CheckpointTurn['files'][number]])]);
    expect(r).toMatchObject({ added: 0, removed: 0 });
    expect(sessionChanges(undefined)).toEqual({ added: 0, removed: 0, files: [] });
    expect(sessionChanges([])).toEqual({ added: 0, removed: 0, files: [] });
  });

  it('thanh tiêu đề vẽ chip từ view.checkpoints, mở diff bằng checkpoint_diff; chuỗi có đủ hai ngôn ngữ', () => {
    const root = path.join(__dirname, '../../webview/src');
    const header = fs.readFileSync(path.join(root, 'components/Header.tsx'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
    const chip = fs.readFileSync(path.join(root, 'components/SessionDiff.tsx'), 'utf8');
    const i18n = fs.readFileSync(path.join(root, 'i18n.ts'), 'utf8');
    expect(header).toContain('<SessionDiff checkpoints={checkpoints} />');
    expect(app).toContain('checkpoints={view.checkpoints}');
    expect(chip).toContain("type: 'checkpoint_diff'");
    expect(chip).toContain('formatCompact(ch.added, lang)');
    for (const key of ['sd.title', 'sd.aria', 'sd.more', 'sd.note']) expect(i18n.split(`"${key}":`).length - 1, key).toBe(2);
  });
});
