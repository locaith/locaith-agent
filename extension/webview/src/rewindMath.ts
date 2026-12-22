/** (lane:checkpoints-rewind) Phần tính toán thuần của giao diện Quay lại (tách khỏi component để kiểm thử không cần DOM). */
import type { CheckpointTurn } from '../../src/shared/checkpoints';

/** Số tệp (rel) khác nhau mà các lượt từ `promptId` về sau đã sửa — số tệp «Khôi phục mã» sẽ chạm tới. */
export function filesFrom(checkpoints: readonly CheckpointTurn[], promptId: string): number {
  const i = checkpoints.findIndex((c) => c.promptId === promptId);
  if (i < 0) return 0;
  const seen = new Set<string>();
  for (const c of checkpoints.slice(i)) for (const f of c.files) seen.add(f.rel);
  return seen.size;
}

/** (0.7.43) Một tệp trong tổng thay đổi của cả phiên (chip «+1,7k −102» trên thanh tiêu đề, như Claude Code). */
export interface SessionFileChange {
  rel: string;
  added: number;
  removed: number;
  /** Lượt (chưa hoàn tác) ĐẦU TIÊN sửa tệp này: diff «bản gốc của lượt đó ↔ hiện tại trên đĩa» = toàn bộ thay đổi của phiên trên tệp. */
  promptId: string;
  /** Tệp do trợ lý tạo mới trong phiên. */
  created: boolean;
  /** Không có bản gốc để so (quá lớn, nhị phân…) → không mở được diff. */
  skipped: boolean;
}

export interface SessionChanges {
  added: number;
  removed: number;
  files: SessionFileChange[];
}

const lines = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/**
 * Cộng dồn thay đổi của mọi lượt CHƯA hoàn tác (thuần tuý, test được). Một tệp sửa ở nhiều lượt cộng dồn số dòng của từng lượt;
 * tệp xếp theo số dòng đổi nhiều nhất trước. Lượt đã hoàn tác không tính (mã đã trở về như trước lượt đó).
 */
export function sessionChanges(checkpoints: readonly CheckpointTurn[] | undefined): SessionChanges {
  const byRel = new Map<string, SessionFileChange>();
  let added = 0;
  let removed = 0;
  for (const c of checkpoints ?? []) {
    if (c.undone) continue;
    for (const f of c.files) {
      const a = lines(f.added);
      const r = lines(f.removed);
      added += a;
      removed += r;
      const e = byRel.get(f.rel);
      if (e) {
        e.added += a;
        e.removed += r;
      } else byRel.set(f.rel, { rel: f.rel, added: a, removed: r, promptId: c.promptId, created: f.kind === 'create', skipped: !!f.skipped });
    }
  }
  const files = [...byRel.values()].sort((x, y) => y.added + y.removed - (x.added + x.removed) || x.rel.localeCompare(y.rel));
  return { added, removed, files };
}
