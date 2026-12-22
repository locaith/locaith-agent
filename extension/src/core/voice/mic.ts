/**
 * (0.7.44) Thu âm micro trên máy người dùng thành PCM 16 kHz, mono, 16 bit — không cần cài gì thêm:
 *  - Windows: PowerShell có sẵn + API waveIn của Windows (mã C# nhỏ, Add-Type dịch lúc chạy). Mỗi ~100 ms in một dòng «A <base64>».
 *    Khung webview của VS Code không được dùng micro (thuộc tính `allow` của iframe không có microphone — đã thử trên VS Code 1.151),
 *    nên phải thu ở phía extension, như Claude Code thu bằng chương trình của nó.
 *  - Linux: `arecord` (alsa-utils) hoặc `parecord` (PulseAudio/PipeWire) nếu có.
 *  - macOS và máy không có các công cụ trên: không thu được ở đây — nơi gọi dùng cách nhận giọng của trình duyệt.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SAMPLE_RATE = 16000;
const BOM = String.fromCharCode(0xfeff);

/** Mã PowerShell thu âm (ghi ra tệp .ps1 trong thư mục dữ liệu của extension/CLI rồi chạy bằng -File). */
export const WINDOWS_MIC_PS1 = String.raw`# Locaith: thu âm micro mặc định (16 kHz, mono, 16 bit) bằng waveIn của Windows.
# Mỗi ~100 ms in một dòng «A <base64 PCM>». Dừng khi stdin nhận một dòng hoặc bị đóng. «READY» khi bắt đầu, «ERR <việc> <mã>» khi lỗi, «END» khi xong.
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class LocaithMic {
  [StructLayout(LayoutKind.Sequential)] public struct WAVEFORMATEX { public ushort wFormatTag; public ushort nChannels; public uint nSamplesPerSec; public uint nAvgBytesPerSec; public ushort nBlockAlign; public ushort wBitsPerSample; public ushort cbSize; }
  [StructLayout(LayoutKind.Sequential)] public struct WAVEHDR { public IntPtr lpData; public uint dwBufferLength; public uint dwBytesRecorded; public IntPtr dwUser; public uint dwFlags; public uint dwLoops; public IntPtr lpNext; public IntPtr reserved; }
  [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, uint dev, ref WAVEFORMATEX fmt, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);
  public static int Run(int maxSeconds) {
    var fmt = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = 16000, wBitsPerSample = 16, nBlockAlign = 2, nAvgBytesPerSec = 32000, cbSize = 0 };
    IntPtr h;
    var stdout = Console.Out;
    int r = waveInOpen(out h, 0xFFFFFFFF, ref fmt, IntPtr.Zero, IntPtr.Zero, 0);
    if (r != 0) { stdout.WriteLine("ERR open " + r); stdout.Flush(); return 2; }
    const int N = 8; const int SZ = 3200;
    int hsz = Marshal.SizeOf(typeof(WAVEHDR));
    int offFlags = (int)Marshal.OffsetOf(typeof(WAVEHDR), "dwFlags");
    int offBytes = (int)Marshal.OffsetOf(typeof(WAVEHDR), "dwBytesRecorded");
    var hdrs = new IntPtr[N]; var bufs = new IntPtr[N];
    for (int i = 0; i < N; i++) {
      bufs[i] = Marshal.AllocHGlobal(SZ); hdrs[i] = Marshal.AllocHGlobal(hsz);
      var w = new WAVEHDR { lpData = bufs[i], dwBufferLength = SZ };
      Marshal.StructureToPtr(w, hdrs[i], false);
      waveInPrepareHeader(h, hdrs[i], (uint)hsz); waveInAddBuffer(h, hdrs[i], (uint)hsz);
    }
    r = waveInStart(h);
    if (r != 0) { stdout.WriteLine("ERR start " + r); stdout.Flush(); return 3; }
    stdout.WriteLine("READY"); stdout.Flush();
    bool stop = false;
    var t = new Thread(() => { try { Console.In.ReadLine(); } catch { } stop = true; });
    t.IsBackground = true; t.Start();
    var started = DateTime.UtcNow;
    int next = 0;
    Action<bool> drain = (requeue) => {
      for (int guard = 0; guard < N; guard++) {
        int i = next;
        int flags = Marshal.ReadInt32(hdrs[i], offFlags);
        if ((flags & 1) == 0) break;
        int n = Marshal.ReadInt32(hdrs[i], offBytes);
        if (n > 0) { var b = new byte[n]; Marshal.Copy(bufs[i], b, 0, n); stdout.WriteLine("A " + Convert.ToBase64String(b)); }
        Marshal.WriteInt32(hdrs[i], offFlags, flags & ~1); Marshal.WriteInt32(hdrs[i], offBytes, 0);
        if (requeue) waveInAddBuffer(h, hdrs[i], (uint)hsz);
        next = (next + 1) % N;
      }
      stdout.Flush();
    };
    while (!stop && (DateTime.UtcNow - started).TotalSeconds < maxSeconds) { drain(true); Thread.Sleep(25); }
    waveInReset(h);
    drain(false);
    for (int i = 0; i < N; i++) { waveInUnprepareHeader(h, hdrs[i], (uint)hsz); Marshal.FreeHGlobal(hdrs[i]); Marshal.FreeHGlobal(bufs[i]); }
    waveInClose(h);
    stdout.WriteLine("END"); stdout.Flush();
    return 0;
  }
}
'@
Add-Type -TypeDefinition $src -Language CSharp
exit [LocaithMic]::Run([int]$args[0])
`;

export interface MicRecorder {
  /** Bắt đầu thu; xong khi micro đã chạy (hoặc ném lỗi). */
  start(): Promise<void>;
  /** Dừng thu; các khúc còn lại vẫn được đẩy ra trước khi xong. */
  stop(): Promise<void>;
  /** Huỷ ngay. */
  kill(): void;
}

export interface MicOptions {
  onChunk(pcm: Uint8Array): void;
  /** Lỗi sau khi đã chạy (tiến trình thu âm thoát ngang…). */
  onError?(err: Error): void;
  /** Giới hạn cứng của một lần nói (giây). */
  maxSeconds?: number;
}

/** Máy này thu âm được bằng công cụ có sẵn không (Windows luôn có PowerShell; Linux cần arecord/parecord). */
export function nativeMicAvailable(platform: NodeJS.Platform = process.platform, which: (cmd: string) => boolean = onPath): boolean {
  if (platform === 'win32') return true;
  if (platform === 'linux') return which('arecord') || which('parecord');
  return false;
}

function onPath(cmd: string): boolean {
  const dirs = String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  return dirs.some((d) => existsSync(path.join(d, cmd)));
}

/** Ghi (hoặc cập nhật) tệp .ps1 thu âm vào `dir`; trả đường dẫn. */
export function ensureWindowsMicScript(dir: string): string {
  const file = path.join(dir, 'locaith-mic.ps1');
  mkdirSync(dir, { recursive: true });
  let same = false;
  try {
    same = readFileSync(file, 'utf8') === BOM + WINDOWS_MIC_PS1;
  } catch {
    same = false;
  }
  // BOM UTF-8: PowerShell 5.1 đọc tệp không BOM theo mã trang ANSI — chú thích tiếng Việt sẽ vỡ (mã vẫn chạy, nhưng giữ cho sạch).
  if (!same) writeFileSync(file, BOM + WINDOWS_MIC_PS1, 'utf8');
  return file;
}

/** Tách luồng dòng của tiến trình thu âm Windows: «A <base64>» → PCM; «READY» / «ERR …» / «END». */
export function parseMicLine(line: string): { kind: 'audio'; pcm: Uint8Array } | { kind: 'ready' } | { kind: 'end' } | { kind: 'error'; message: string } | null {
  const s = line.trim();
  if (!s) return null;
  if (s === 'READY') return { kind: 'ready' };
  if (s === 'END') return { kind: 'end' };
  if (s.startsWith('ERR')) return { kind: 'error', message: s.slice(3).trim() || 'lỗi micro' };
  if (s.startsWith('A ')) {
    const b = Buffer.from(s.slice(2), 'base64');
    return b.length ? { kind: 'audio', pcm: new Uint8Array(b.buffer, b.byteOffset, b.byteLength) } : null;
  }
  return null;
}

/** Lỗi waveInOpen thường gặp → câu dễ hiểu. 2 = không có thiết bị; 4 = micro đang bị chương trình khác giữ; 32 = định dạng không hỗ trợ. */
export function micErrorText(detail: string, lang: 'vi' | 'en' = 'vi'): string {
  const code = Number(/(\d+)\s*$/.exec(detail)?.[1] ?? NaN);
  if (lang === 'en') {
    if (code === 2 || code === 6) return 'No microphone found. Plug one in or check Settings → System → Sound → Input.';
    if (code === 4) return 'The microphone is in use by another app.';
    return `Could not open the microphone (${detail}). Check Windows Settings → Privacy & security → Microphone → "Let desktop apps access your microphone".`;
  }
  if (code === 2 || code === 6) return 'Không thấy micro. Cắm micro hoặc kiểm tra Cài đặt → Hệ thống → Âm thanh → Đầu vào.';
  if (code === 4) return 'Micro đang bị chương trình khác dùng.';
  return `Không mở được micro (${detail}). Kiểm tra Cài đặt Windows → Quyền riêng tư & bảo mật → Micro → «Cho phép ứng dụng máy tính truy cập micro».`;
}

/** Bộ thu âm theo hệ điều hành. `scriptDir` = nơi ghi tệp .ps1 (Windows). Không thu được → ném lỗi. */
export function createMicRecorder(o: MicOptions & { scriptDir: string; platform?: NodeJS.Platform; lang?: 'vi' | 'en' }): MicRecorder {
  const platform = o.platform ?? process.platform;
  if (platform === 'win32') return windowsRecorder(o);
  if (platform === 'linux') return linuxRecorder(o);
  throw new Error(o.lang === 'en' ? 'Recording from this extension is not available on this system.' : 'Hệ điều hành này chưa thu âm trực tiếp được từ extension.');
}

function windowsRecorder(o: MicOptions & { scriptDir: string; lang?: 'vi' | 'en' }): MicRecorder {
  let child: ChildProcess | null = null;
  let ended: Promise<void> = Promise.resolve();
  let stopping = false;
  return {
    start() {
      const script = ensureWindowsMicScript(o.scriptDir);
      return new Promise<void>((resolve, reject) => {
        let ready = false;
        const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, String(o.maxSeconds ?? 300)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        child = p;
        let buf = '';
        let errText = '';
        ended = new Promise<void>((done) => p.once('close', () => done()));
        p.stdout?.setEncoding('utf8');
        p.stdout?.on('data', (d: string) => {
          buf += d;
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            const ev = parseMicLine(buf.slice(0, i));
            buf = buf.slice(i + 1);
            if (!ev) continue;
            if (ev.kind === 'audio') o.onChunk(ev.pcm);
            else if (ev.kind === 'ready') {
              ready = true;
              resolve();
            } else if (ev.kind === 'error') {
              const err = new Error(micErrorText(ev.message, o.lang));
              if (!ready) reject(err);
              else o.onError?.(err);
            }
          }
        });
        p.stderr?.setEncoding('utf8');
        p.stderr?.on('data', (d: string) => {
          if (errText.length < 2000) errText += d;
        });
        p.once('error', (err) => {
          if (!ready) reject(new Error(`Không chạy được PowerShell để thu âm: ${err.message}`));
          else o.onError?.(err);
        });
        p.once('close', (code) => {
          if (!ready) reject(new Error(`Thu âm không khởi động được (mã ${code ?? '?'})${errText ? `: ${errText.replace(/\s+/g, ' ').trim().slice(0, 300)}` : ''}`));
          else if (!stopping && code !== 0) o.onError?.(new Error(`Thu âm dừng ngang (mã ${code ?? '?'})`));
        });
      });
    },
    async stop() {
      stopping = true;
      const p = child;
      if (!p) return;
      try {
        p.stdin?.write('stop\n');
        p.stdin?.end();
      } catch {
        /* đã đóng */
      }
      const timer = setTimeout(() => p.kill(), 3000);
      await ended;
      clearTimeout(timer);
      child = null;
    },
    kill() {
      stopping = true;
      child?.kill();
      child = null;
    },
  };
}

function linuxRecorder(o: MicOptions): MicRecorder {
  let child: ChildProcess | null = null;
  let stopping = false;
  return {
    start() {
      const useArecord = onPath('arecord');
      const [cmd, args] = useArecord
        ? ['arecord', ['-q', '-f', 'S16_LE', '-r', String(SAMPLE_RATE), '-c', '1', '-t', 'raw', '-d', String(o.maxSeconds ?? 300)]]
        : ['parecord', ['--raw', `--rate=${SAMPLE_RATE}`, '--channels=1', '--format=s16le']];
      return new Promise<void>((resolve, reject) => {
        const p = spawn(cmd, args as string[], { stdio: ['ignore', 'pipe', 'pipe'] });
        child = p;
        let started = false;
        let rest: Buffer = Buffer.alloc(0);
        p.stdout?.on('data', (d: Buffer) => {
          if (!started) {
            started = true;
            resolve();
          }
          // giữ số byte chẵn (mẫu 16 bit)
          const all: Buffer = rest.length ? Buffer.concat([rest, d]) : d;
          const even = all.length - (all.length % 2);
          rest = all.subarray(even);
          if (even) o.onChunk(new Uint8Array(all.buffer, all.byteOffset, even));
        });
        // arecord không in gì khi bắt đầu: coi như đã chạy sau 300 ms nếu chưa thoát.
        setTimeout(() => {
          if (!started && child === p) {
            started = true;
            resolve();
          }
        }, 300);
        p.once('error', (err) => (started ? o.onError?.(err) : reject(new Error(`Không chạy được ${cmd}: ${err.message}`))));
        p.once('close', (code) => {
          if (!started) reject(new Error(`${cmd} thoát ngay (mã ${code ?? '?'})`));
          else if (!stopping && code) o.onError?.(new Error(`${cmd} dừng ngang (mã ${code})`));
        });
      });
    },
    async stop() {
      stopping = true;
      const p = child;
      if (!p) return;
      await new Promise<void>((done) => {
        p.once('close', () => done());
        p.kill('SIGINT');
        setTimeout(() => {
          p.kill('SIGKILL');
          done();
        }, 2000);
      });
      child = null;
    },
    kill() {
      stopping = true;
      child?.kill('SIGKILL');
      child = null;
    },
  };
}

/** Đọc tệp WAV PCM 16 bit mono 16 kHz → dữ liệu mẫu (dùng cho `locaith dictate --file` và kiểm thử). Sai định dạng → ném lỗi. */
export function readWavPcm16k(bytes: Uint8Array): Uint8Array {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Không phải tệp WAV.');
  let off = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    else if (id === 'data') {
      if (!fmt) throw new Error('Tệp WAV thiếu phần định dạng.');
      if (fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== SAMPLE_RATE || fmt.bits !== 16) {
        throw new Error(`Tệp WAV phải là PCM 16 bit, mono, 16 kHz (tệp này: ${fmt.bits} bit, ${fmt.channels} kênh, ${fmt.rate} Hz).`);
      }
      const end = Math.min(b.length, body + size);
      return new Uint8Array(b.buffer, b.byteOffset + body, end - body);
    }
    off = body + size + (size % 2);
  }
  throw new Error('Tệp WAV không có dữ liệu âm thanh.');
}

/** Mức to (RMS, 0–1) của một khúc PCM 16 bit — để biết micro có thu được tiếng không. */
export function pcmLevel(pcm: Uint8Array): number {
  const n = Math.floor(pcm.byteLength / 2);
  if (!n) return 0;
  const v = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = v.getInt16(i * 2, true) / 32768;
    sum += s * s;
  }
  return Math.sqrt(sum / n);
}
