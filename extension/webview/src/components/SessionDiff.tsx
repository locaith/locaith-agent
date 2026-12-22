/**
 * (0.7.43) Chip «+1,7k −102» trên thanh tiêu đề — tổng số dòng trợ lý đã thêm/bớt trong phiên, như Claude Code.
 * Bấm để xem từng tệp (nhiều dòng đổi nhất trước); bấm tên tệp mở diff của VS Code «trước khi trợ lý sửa ↔ hiện tại».
 * Dữ liệu là `view.checkpoints` (giao thức chung với Remote); bản không có điểm quay lại (trình duyệt) thì không hiện gì.
 */
import { useMemo, useRef, useState } from 'preact/hooks';
import type { CheckpointTurn } from '../../../src/shared/checkpoints';
import { useApp } from '../ctx';
import { formatCompact, formatInt } from '../format';
import { sessionChanges } from '../rewindMath';
import { cx, useDismiss } from '../util';
import { post } from '../vscode';

const LIST_MAX = 40;

function splitPath(rel: string): { name: string; dir: string } {
  const i = rel.lastIndexOf('/');
  return i < 0 ? { name: rel, dir: '' } : { name: rel.slice(i + 1), dir: rel.slice(0, i) };
}

export function SessionDiff({ checkpoints }: { checkpoints?: CheckpointTurn[] }) {
  const { t, lang } = useApp();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useDismiss(rootRef, open, () => setOpen(false));
  const ch = useMemo(() => sessionChanges(checkpoints), [checkpoints]);
  if (ch.files.length === 0 || ch.added + ch.removed === 0) return null;

  const files = t(ch.files.length === 1 ? 'rw.files.one' : 'rw.files.other', { n: formatInt(ch.files.length, lang) });
  const aria = t('sd.aria', { files, added: formatInt(ch.added, lang), removed: formatInt(ch.removed, lang) });
  const more = ch.files.length - LIST_MAX;

  return (
    <div class="sd-wrap" ref={rootRef}>
      <button type="button" class={cx('sd-chip', open && 'is-open')} aria-haspopup="dialog" aria-expanded={open} title={aria} aria-label={aria} onClick={() => setOpen((o) => !o)}>
        {ch.added > 0 && <span class="sd-add">+{formatCompact(ch.added, lang)}</span>}
        {ch.removed > 0 && <span class="sd-del">−{formatCompact(ch.removed, lang)}</span>}
      </button>
      {open && (
        <div class="sd-pop" role="dialog" aria-label={t('sd.title')}>
          <div class="sd-head">
            <span class="sd-title">{t('sd.title')}</span>
            <span class="sd-sub">
              {files} · <span class="cp-add">+{formatInt(ch.added, lang)}</span> <span class="cp-del">−{formatInt(ch.removed, lang)}</span>
            </span>
          </div>
          <ul class="sd-list">
            {ch.files.slice(0, LIST_MAX).map((f) => {
              const p = splitPath(f.rel);
              return (
                <li key={f.rel} class="sd-file">
                  <button
                    type="button"
                    class="sd-path"
                    title={f.skipped ? `${f.rel} — ${t('cp.noUndo')}` : `${t('cp.diff')}: ${f.rel}`}
                    disabled={f.skipped}
                    onClick={() => post({ type: 'checkpoint_diff', promptId: f.promptId, rel: f.rel })}
                  >
                    <span class="sd-name">{p.name}</span>
                    {p.dir && <span class="sd-dir">{p.dir}</span>}
                  </button>
                  {f.created && <span class="cp-tag">{t('cp.created')}</span>}
                  <span class="sd-stat">
                    {f.added > 0 && <span class="cp-add">+{formatInt(f.added, lang)}</span>} {f.removed > 0 && <span class="cp-del">−{formatInt(f.removed, lang)}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {more > 0 && <div class="sd-more">{t('sd.more', { n: formatInt(more, lang) })}</div>}
          <p class="sd-note">{t('sd.note')}</p>
        </div>
      )}
    </div>
  );
}
