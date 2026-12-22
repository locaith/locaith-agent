/**
 * (0.7.44) «Nói để nhập» trong VS Code: MỘT lần nói tại một thời điểm cho mọi khung chat (micro chỉ có một). Khung chat nào bấm micro thì
 * nhận chữ; khung khác bấm thì lần nói cũ dừng trước. Logic chung (chọn cách nghe, thu âm, chép lời) ở core/voice/dictation.ts.
 */

import { nodeSocket } from '../core/remote/wsNode';
import { Dictation, type DictationDeps, type DictationState } from '../core/voice/dictation';

export interface VoiceSink {
  text(delta: string): void;
  state(s: DictationState): void;
}

export type VoiceDeps = Omit<DictationDeps, 'createSocket' | 'lang'> & { lang(): 'vi' | 'en'; createSocket?: DictationDeps['createSocket'] };

export class VoiceService {
  private current: { owner: object; sink: VoiceSink; dictation: Dictation } | null = null;

  constructor(private readonly d: VoiceDeps) {}

  /** Khung chat `owner` đang nói? */
  activeFor(owner: object): boolean {
    return this.current?.owner === owner && this.current.dictation.state.state !== 'idle' && this.current.dictation.state.state !== 'error';
  }

  async toggle(owner: object, sink: VoiceSink): Promise<void> {
    if (this.activeFor(owner)) return this.stop(owner);
    return this.start(owner, sink);
  }

  async start(owner: object, sink: VoiceSink): Promise<void> {
    if (this.current && this.current.owner !== owner) {
      const prev = this.current;
      this.current = null;
      await prev.dictation.stop().catch(() => undefined);
      prev.sink.state({ state: 'idle' });
    }
    if (this.activeFor(owner)) return;
    const dictation = new Dictation(
      { ...this.d, lang: this.d.lang(), createSocket: this.d.createSocket ?? nodeSocket },
      {
        onText: (t) => sink.text(t),
        onState: (s) => {
          sink.state(s);
          if ((s.state === 'idle' || s.state === 'error') && this.current?.dictation === dictation) this.current = null;
        },
      },
    );
    this.current = { owner, sink, dictation };
    await dictation.start();
  }

  async stop(owner: object): Promise<void> {
    const c = this.current;
    if (!c || c.owner !== owner) return;
    await c.dictation.stop();
  }

  /** Khung chat đóng / extension tắt. */
  cancel(owner?: object): void {
    const c = this.current;
    if (!c || (owner && c.owner !== owner)) return;
    this.current = null;
    c.dictation.cancel();
  }
}
