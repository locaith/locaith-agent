/**
 * (0.4.24) `locaith dictate` — nói để nhập ở terminal: nghe micro (hoặc đọc một tệp WAV) rồi in chữ chép được ra stdout, chữ tạm hiện dần ở
 * stderr. Dùng chung lõi với nút micro của extension VS Code (core/voice): khoá Gemini riêng nếu có, không thì tài khoản Locaith có gói trả phí
 * (tính vào hạn mức), không được nữa thì trang nhận giọng nói của trình duyệt.
 *
 *   locaith dictate                 nói, Enter để dừng (tối đa 5 phút)
 *   locaith dictate --seconds 20    dừng sau 20 giây
 *   locaith dictate --file a.wav    chép lời một tệp WAV (PCM 16 bit, mono, 16 kHz)
 *   locaith dictate --json          {"ok":true,"text":"…","method":"native"}
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { nodeSocket } from '../core/remote/wsNode';
import { gatewayDiagnosticHeaders } from '../core/providers/gatewayDiagnostics';
import { LOCAITH_GATEWAY_URL } from '../core/providers/locaithGateway';
import { Dictation, type DictationState } from '../core/voice/dictation';
import { readWavPcm16k, type MicOptions, type MicRecorder } from '../core/voice/mic';
import { openInBrowser } from './browserLogin';
import { homeDir, readApiKey } from './credentials';
import { storedKeyFor } from './providerStore';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface DictateOptions {
  file?: string;
  seconds?: number;
  json: boolean;
  lang: 'vi' | 'en';
  baseUrl?: string;
  version: string;
  env: NodeJS.ProcessEnv;
}

/** «Micro» đọc từ tệp WAV: đẩy từng khúc 100 ms, nhanh gấp đôi thời gian thật, rồi tự dừng. */
export function fileMic(pcm: Uint8Array, o: MicOptions, onDone: () => void, speed = 2): MicRecorder {
  let timer: ReturnType<typeof setInterval> | null = null;
  let off = 0;
  const CHUNK = 3200;
  return {
    async start() {
      timer = setInterval(() => {
        if (off >= pcm.byteLength) {
          if (timer) clearInterval(timer);
          timer = null;
          onDone();
          return;
        }
        o.onChunk(pcm.subarray(off, Math.min(pcm.byteLength, off + CHUNK)));
        off += CHUNK;
      }, Math.max(10, Math.round(100 / speed)));
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    kill() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

function geminiKey(env: NodeJS.ProcessEnv): string | undefined {
  const fromEnv = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const s = storedKeyFor(homeDir(env), 'gemini', GEMINI_BASE);
  return 'key' in s ? s.key : undefined;
}

export async function dictateCmd(o: DictateOptions): Promise<number> {
  const vi = o.lang !== 'en';
  let pcm: Uint8Array | null = null;
  if (o.file) {
    try {
      pcm = readWavPcm16k(new Uint8Array(readFileSync(path.resolve(o.file))));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (o.json) console.log(JSON.stringify({ ok: false, error: msg }));
      else console.error(`✘ ${msg}`);
      return 2;
    }
  }
  let text = '';
  let last: DictationState = { state: 'idle' };
  let finished!: () => void;
  const done = new Promise<void>((r) => (finished = r));
  const tty = !!process.stderr.isTTY && !o.json;
  const token = readApiKey(o.env);
  const d: Dictation = new Dictation(
    {
      platform: process.platform,
      lang: o.lang,
      scriptDir: path.join(homeDir(o.env), '.locaith', 'voice'),
      geminiKey: () => geminiKey(o.env),
      gateway: () => (token ? { baseUrl: o.baseUrl ?? LOCAITH_GATEWAY_URL, token, headers: gatewayDiagnosticHeaders({ family: 'cli', version: o.version }) } : undefined),
      // Tệp WAV: không có cách «trình duyệt» (trình duyệt chỉ nghe micro).
      openBrowser: pcm ? undefined : async (url) => {
        const ok = openInBrowser(url);
        if (!o.json) console.error(vi ? `Mở trang nhận giọng nói: ${url}` : `Open the dictation page: ${url}`);
        return ok;
      },
      createSocket: nodeSocket,
      ...(pcm ? { micAvailable: true, createMic: (m: MicOptions) => fileMic(pcm!, m, () => void d.stop()) } : {}),
      maxSeconds: o.seconds ?? 300,
      log: o.env.LOCAITH_DEBUG ? (lvl, msg) => console.error(`[${lvl}] ${msg}`) : undefined,
    },
    {
      onText: (delta) => {
        text += delta;
        if (tty) process.stderr.write(delta);
      },
      onState: (s) => {
        last = s;
        if (s.state === 'listening' && !o.json) {
          const how = s.method === 'browser' ? (vi ? 'trình duyệt' : 'browser') : 'Gemini Live';
          console.error(vi ? `● Đang nghe (${how})${pcm ? '' : ' — Enter để dừng'}…` : `● Listening (${how})${pcm ? '' : ' — press Enter to stop'}…`);
          if (s.note) console.error(`  ${s.note}`);
        }
        if (s.state === 'idle' || s.state === 'error') finished();
      },
    },
  );
  let rl: ReturnType<typeof createInterface> | null = null;
  if (!pcm && process.stdin.isTTY) {
    rl = createInterface({ input: process.stdin });
    rl.once('line', () => void d.stop());
  }
  const timer = o.seconds && !pcm ? setTimeout(() => void d.stop(), o.seconds * 1000) : null;
  await d.start();
  await done;
  if (timer) clearTimeout(timer);
  rl?.close();
  const out = text.replace(/\s+/g, ' ').trim();
  if (tty) process.stderr.write(os.EOL);
  if (last.state === 'error') {
    if (o.json) console.log(JSON.stringify({ ok: false, error: last.message ?? 'error', method: last.method }));
    else console.error(`✘ ${last.message ?? (vi ? 'Không nghe được.' : 'Could not listen.')}`);
    return 1;
  }
  if (o.json) console.log(JSON.stringify({ ok: true, text: out, method: last.method }));
  else console.log(out);
  return 0;
}
