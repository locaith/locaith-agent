import { useEffect, useRef, useState } from 'preact/hooks';
import { FEEDBACK_REASONS, type FeedbackReason, type FeedbackThumb } from '../../../../src/shared/protocol';
import { useApp } from '../../ctx';
import type { I18nKey } from '../../i18n';
import { cx } from '../../util';
import { post } from '../../vscode';
import { Icon } from '../Icons';
import { Button } from '../ui';

/** Gửi góp ý chi tiết xong → lời cảm ơn tự đóng sau chừng này (ms). */
const SENT_MS = 2500;
const TEXT_MAX = 500;

/**
 * (0.7.24, bản trình duyệt) Ô góp ý mở ngay dưới câu trả lời sau khi chạm 👍/👎 — như Claude.
 *
 * 👍/👎 ĐÃ được gửi lúc chạm; ô này là phần THÊM, tuỳ chọn: với 👎 chọn lý do và/hoặc gõ vài chữ, với 👍 gõ điều mình thích.
 * Ô chữ KHÔNG kiểm soát (không gán value khi đang gõ) để không làm hỏng bộ gõ Telex/VNI. Chỉ gửi lựa chọn và chữ người dùng gõ.
 */
export function FeedbackForm({ id, thumb, onClose }: { id: string; thumb: FeedbackThumb; onClose: () => void }) {
  const { t } = useApp();
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const [hasText, setHasText] = useState(false);
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const down = thumb === 'down';

  // Mở ô là đưa con trỏ vào ô chữ (gõ được ngay; không bắt buộc).
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [thumb]);
  // Đổi 👎 → 👍 lúc ô đang mở: lý do chỉ có nghĩa với 👎.
  useEffect(() => {
    if (!down) setReason(null);
  }, [down]);
  useEffect(() => {
    if (!sent) return;
    const h = window.setTimeout(onClose, SENT_MS);
    return () => window.clearTimeout(h);
  }, [sent]);

  if (sent) {
    return (
      <div class="fb-card is-sent" role="status" data-testid="feedback-sent">
        <Icon name="check" size={14} />
        <span>{t('fb.sent')}</span>
      </div>
    );
  }

  const title = t(down ? 'fb.down.title' : 'fb.up.title');
  const canSend = hasText || (down && reason !== null);
  const submit = (e: Event) => {
    e.preventDefault();
    const text = (input.current?.value ?? '').trim().slice(0, TEXT_MAX);
    const why = down && reason ? reason : undefined;
    if (!text && !why) return;
    post({ type: 'message_feedback_detail', id, ...(why ? { reason: why } : {}), ...(text ? { text } : {}) });
    setSent(true);
  };

  return (
    <form class={cx('fb-card', down ? 'is-down' : 'is-up')} onSubmit={submit} aria-label={title} data-testid="feedback-form">
      <div class="fb-head">
        <b>{title}</b>
        <button type="button" class="icon-btn" onClick={onClose} title={t('fb.close')} aria-label={t('fb.close')}>
          <Icon name="x" size={13} />
        </button>
      </div>
      {down && (
        <div class="fb-reasons" role="radiogroup" aria-label={title}>
          {FEEDBACK_REASONS.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} class={cx('fb-chip', reason === r && 'is-on')} onClick={() => setReason(reason === r ? null : r)}>
              {t(`fb.reason.${r}` as I18nKey)}
            </button>
          ))}
        </div>
      )}
      <input
        ref={input}
        type="text"
        class="fb-input"
        maxLength={TEXT_MAX}
        placeholder={t(down ? 'fb.down.ph' : 'fb.up.ph')}
        aria-label={t(down ? 'fb.down.ph' : 'fb.up.ph')}
        onInput={(e) => setHasText((e.currentTarget as HTMLInputElement).value.trim().length > 0)}
      />
      <div class="fb-foot">
        <span class="fb-note">{t('fb.note')}</span>
        <Button type="submit" variant="primary" small disabled={!canSend}>
          {t('fb.send')}
        </Button>
      </div>
    </form>
  );
}
