/**
 * (0.7.44) «Nói để nhập»: nút micro cạnh nút gửi + dải trạng thái ngay trên ô nhập (đang mở micro / đang nghe + mức to + đồng hồ / lỗi).
 * Chữ nghe được chảy thẳng vào ô nhập (Composer chèn tại con trỏ). Logic nghe ở host (core/voice) — giao diện chỉ hiện và gửi `voice_toggle`.
 */
import { useEffect, useState } from 'preact/hooks';
import type { VoiceView } from '../../../../src/shared/protocol';
import { useApp } from '../../ctx';
import { cx } from '../../util';
import { voiceClock } from '../../voiceInsert';
import { post } from '../../vscode';
import { Icon } from '../Icons';

const busy = (v: VoiceView | null): boolean => !!v && (v.state === 'starting' || v.state === 'listening' || v.state === 'stopping');

export function VoiceButton({ voice }: { voice: VoiceView }) {
  const { t } = useApp();
  const on = busy(voice);
  const label = on ? t('voice.stop') : t('voice.start');
  return (
    <button
      type="button"
      class={cx('icon-btn', 'voice-btn', on && 'is-on', voice.state === 'listening' && 'is-listening', voice.state === 'error' && 'is-error')}
      aria-pressed={on}
      aria-label={label}
      title={label}
      disabled={voice.state === 'stopping'}
      onClick={() => post({ type: 'voice_toggle' })}
    >
      <Icon name="mic" size={16} />
    </button>
  );
}

/** Đồng hồ chạy mỗi giây khi đang nghe. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function VoiceStrip({ voice, onDismiss }: { voice: VoiceView; onDismiss(): void }) {
  const { t } = useApp();
  const listening = voice.state === 'listening';
  const now = useNow(listening);
  const elapsed = listening && voice.since ? voiceClock(now - voice.since) : '';
  const label =
    voice.state === 'starting'
      ? t('voice.starting')
      : voice.state === 'stopping'
        ? t('voice.stopping')
        : voice.state === 'error'
          ? t('voice.error')
          : voice.method === 'browser'
            ? t('voice.listeningBrowser')
            : t('voice.listening');
  const level = Math.max(0, Math.min(1, voice.level ?? 0));
  return (
    <div class={cx('voice-strip', `is-${voice.state}`, voice.method === 'browser' && 'is-browser')} role="status" aria-live="polite">
      <span class="voice-dot" aria-hidden="true" />
      <span class="voice-main">
        <span class="voice-label">
          {label}
          {elapsed && <span class="voice-time">{elapsed}</span>}
        </span>
      </span>
      {listening && voice.method === 'native' && (
        <span class="voice-level" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} style={{ transform: `scaleY(${Math.max(0.18, Math.min(1, level * (1.6 - Math.abs(i - 2) * 0.35)))})` }} />
          ))}
        </span>
      )}
      {listening && voice.method === 'browser' && voice.url && (
        <button type="button" class="link-btn voice-act" onClick={() => post({ type: 'open_external', url: voice.url! })}>
          {t('voice.openPage')}
        </button>
      )}
      {(listening || voice.state === 'starting') && (
        <button type="button" class="link-btn voice-act" onClick={() => post({ type: 'voice_stop' })}>
          {t('voice.stopBtn')}
        </button>
      )}
      {voice.state === 'error' && (
        <button type="button" class="icon-btn icon-btn-sm voice-x" aria-label={t('voice.dismiss')} title={t('voice.dismiss')} onClick={onDismiss}>
          <Icon name="x" size={13} />
        </button>
      )}
      {/* lời nhắn / lỗi: một dòng riêng, cả bề ngang (không ép phần chữ chính thành cột hẹp) */}
      {voice.state === 'error' && voice.message && <span class="voice-msg">{voice.message}</span>}
      {voice.state !== 'error' && voice.note && <span class="voice-note">{voice.note}</span>}
    </div>
  );
}
